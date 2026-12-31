"""SSRF-resistant fetching of untrusted URLs.

The host is resolved once, every returned address must be public, and the
socket is opened to that exact address, so a second DNS answer cannot redirect
the connection (DNS rebinding). Each redirect goes through the same checks.
Nothing fetched is executed, rendered or written to disk.
"""
from __future__ import annotations

import http.client
import ipaddress
import socket
import ssl
import time
from dataclasses import dataclass, field
from urllib.parse import urljoin, urlsplit

import dns.exception
import dns.resolver

MAX_BYTES = 512 * 1024
MAX_REDIRECTS = 5
TIMEOUT = 5.0
DEADLINE = 12.0
USER_AGENT = "Mozilla/5.0 (compatible; VouchlineCheck/0.1)"
_NAT64 = ipaddress.ip_network("64:ff9b::/96")


class UnsafeURL(Exception):
    """The URL must not be contacted."""


class FetchFailed(Exception):
    """The URL was allowed but could not be read."""


@dataclass
class FetchResult:
    chain: list[str]
    final_url: str
    status: int
    content_type: str
    body: str
    truncated: bool = False
    tls: bool = False
    notes: list[str] = field(default_factory=list)


def is_public_ip(raw: str) -> bool:
    try:
        ip = ipaddress.ip_address(raw.split("%")[0])
    except ValueError:
        return False
    if isinstance(ip, ipaddress.IPv6Address):
        if ip.ipv4_mapped:
            return is_public_ip(str(ip.ipv4_mapped))
        if ip.sixtofour:
            return is_public_ip(str(ip.sixtofour))
        if ip.teredo:
            return False
        if ip in _NAT64:
            return is_public_ip(str(ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)))
    return ip.is_global and not (ip.is_multicast or ip.is_reserved or ip.is_unspecified or ip.is_loopback or ip.is_link_local)


def resolve_public(host: str) -> str:
    """Return one vetted address for host, or raise."""
    host = host.strip("[]")
    try:
        ipaddress.ip_address(host)
        addrs = [host]
    except ValueError:
        if "." not in host or host.endswith((".local", ".internal", ".localhost", ".home.arpa", ".lan")):
            raise UnsafeURL("Host name is not public")
        addrs = []
        r = dns.resolver.Resolver()
        r.lifetime = 4.0
        for kind in ("A", "AAAA"):
            try:
                addrs += [a.to_text() for a in r.resolve(host, kind)]
            except dns.resolver.NXDOMAIN:
                raise FetchFailed("The domain does not exist")
            except dns.exception.DNSException:
                continue
    if not addrs:
        raise FetchFailed("The host name did not resolve")
    if not all(is_public_ip(a) for a in addrs):
        raise UnsafeURL("Host resolves to a private or reserved address")
    return addrs[0]


def check_url(url: str) -> tuple[str, str, int, str]:
    try:
        p = urlsplit(url)
        port = p.port
    except ValueError:
        raise UnsafeURL("Malformed URL")
    if p.scheme not in ("http", "https"):
        raise UnsafeURL("Only http and https links are checked")
    if p.username or p.password:
        raise UnsafeURL("Links with embedded credentials are not opened")
    if not p.hostname:
        raise UnsafeURL("Link has no host")
    port = port or (443 if p.scheme == "https" else 80)
    if port not in (80, 443):
        raise UnsafeURL("Only ports 80 and 443 are checked")
    try:
        host = p.hostname.encode("idna").decode() if not p.hostname.isascii() else p.hostname
    except UnicodeError:
        raise UnsafeURL("Malformed host name")
    path = (p.path or "/") + (f"?{p.query}" if p.query else "")
    return p.scheme, host, port, path


class _PinnedHTTP(http.client.HTTPConnection):
    def __init__(self, host: str, port: int, address: str, tls: bool):
        super().__init__(host, port, timeout=TIMEOUT)
        self._address, self._tls = address, tls

    def connect(self) -> None:
        sock = socket.create_connection((self._address, self.port), self.timeout)
        if self._tls:
            sock = ssl.create_default_context().wrap_socket(sock, server_hostname=self.host)
        self.sock = sock


def fetch_json(url: str) -> str:
    """Read a JSON document from a fixed, trusted lookup service."""
    res = fetch(url, accept="application/rdap+json,application/json")
    if res.status != 200 or res.truncated:
        raise FetchFailed(f"The lookup service answered with status {res.status}")
    return res.body


def fetch(url: str, accept: str = "text/html,text/plain;q=0.8") -> FetchResult:
    chain: list[str] = []
    end = time.monotonic() + DEADLINE
    for _ in range(MAX_REDIRECTS + 1):
        scheme, host, port, path = check_url(url)
        address = resolve_public(host)
        chain.append(url)
        conn = _PinnedHTTP(host, port, address, scheme == "https")
        try:
            safe_path = "".join(c if 32 < ord(c) < 127 else "".join(f"%{b:02X}" for b in c.encode()) for c in path)
            conn.request("GET", safe_path, headers={"User-Agent": USER_AGENT, "Accept": accept,
                                                    "Accept-Encoding": "identity", "Connection": "close"})
            resp = conn.getresponse()
            if resp.status in (301, 302, 303, 307, 308) and (loc := resp.getheader("Location")):
                url = urljoin(url, loc)
                continue
            ctype = (resp.getheader("Content-Type") or "").split(";")[0].strip().lower()
            data = b""
            if ctype.startswith("text/") or "html" in ctype or "json" in ctype or not ctype:
                while len(data) <= MAX_BYTES:
                    if time.monotonic() > end:
                        raise FetchFailed("The site took too long to respond")
                    chunk = resp.read1(16384)
                    if not chunk:
                        break
                    data += chunk
            return FetchResult(chain, url, resp.status, ctype, data[:MAX_BYTES].decode("utf-8", "replace"),
                               truncated=len(data) > MAX_BYTES, tls=scheme == "https")
        except ssl.SSLCertVerificationError as e:
            raise FetchFailed(f"The site's security certificate is not valid ({e.verify_message})")
        except (OSError, http.client.HTTPException, ValueError) as e:
            raise FetchFailed(f"The site could not be read ({type(e).__name__})")
        finally:
            conn.close()
        if time.monotonic() > end:
            raise FetchFailed("The site took too long to respond")
    raise FetchFailed("Too many redirects")
