"""Recruitment-scam content patterns.

Each rule needs an action and an object close together inside one clause, and a
match is dropped when a negated request governs it ("we never ask candidates to
pay a fee"). That is what separates this from keyword spotting: an anti-fraud
notice on a genuine offer uses the same words as the scam.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from .types import Finding, Severity

AGENT = "scam_pattern"


@dataclass(frozen=True)
class Rule:
    key: str
    title: str
    detail: str
    severity: Severity
    confidence: float
    patterns: tuple[str, ...]
    negatable: bool = True
    reference: str | None = None
    root: str = ""


# "pay" as a verb the candidate performs: not "the pay is $X", "pay range", "pay you a bonus".
PAYV = r"(?<!the )(?<!your )(?<!base )pay(?!\s*(?:is\b|was\b|you\b|range|scale|rate|band|grade|of\b|will\b|:|-|slip|roll|starts?\b|starting|package|structure|accru|increase|rise|and benefits|\)))"
PAY = rf"(?:{PAYV}|paying|send|transfer|remit|deposit|submit|make)"
AMT = r"(?:₹|\$|€|£|(?<![a-z])(?:rs\.?|inr|usd))\s*(?>\d[\d,]*)"
# Wages, not demands: "$15 per hour", "$9 to $12", "£30k".
NOT_WAGE = r"(?!\s*(?:/\s*(?:h|d|w|m|y)|[-–]\s*[\d$£€₹]|to\s*[\d$£€₹]|per\b|k\b|an?\s+(?:hour|day|week|month|year)|hourly|p\.?\s?a\b|\+))"
DEMAND = r"(?:you|candidates?|applicants?|please|kindly|must|need|needs|to|just|only|then|and|first|now|should)"
GAP = r"[^.!?\n]{0,60}?"
FEE = (r"(?:registration|application|processing|training|onboarding|joining|interview|document(?:ation)?|verification|"
       r"background[- ](?:check|verification)|visa|relocation|immigration|security|refundable|laptop|equipment|kit|"
       r"certificate|certification|id[- ]card|uniform|medical|course|enrol?lment|activation|caution)")
FEEWORD = r"(?:fees?|charges?|deposit|payment|amount|cost|money)"

RULES: tuple[Rule, ...] = (
    Rule("payment_request", "You are asked to pay money to get the job",
         "The text asks the candidate for a payment. Genuine employers pay you; they do not charge for applications, "
         "interviews, training, equipment or onboarding.", "critical", 0.92,
         (rf"\b{PAY}\b{GAP}\b{FEE}\b[^.!?\n]{{0,20}}?\b{FEEWORD}\b",
          rf"\b{FEE}\s+(?:\w+\s+)?{FEEWORD}\b[^.!?\n]{{0,45}}?(?:{AMT}|is required|to be paid|must be paid|payable|mandatory)",
          rf"\b{DEMAND}\s+(?:\w+\s+)?{PAYV}\b{GAP}{AMT}{NOT_WAGE}",
          rf"\b{PAYV}\b{GAP}{AMT}{NOT_WAGE}(?:/-)?\s+(?:to|for|before|via|through|by|now|today|within|immediately|as)\b",
          rf"\b(?:deposit|transfer|remit)\b{GAP}{AMT}{NOT_WAGE}",
          rf"{AMT}(?:/-)?{GAP}\b(?:refundable|registration fee|security deposit|joining fee|to confirm your (?:seat|slot|joining))\b",
          rf"\bfully refundable\b|\brefundable (?:security )?(?:deposit|amount|fee)\b",
          r"\b(?:fees?|paise|paisa|amount|payment)\s+(?:jama|bhej\w*|transfer)\s*(?:kar\w*|do|dijiye)?\b"),
         reference="ftc_job_scams", root="payment"),
    Rule("equipment_purchase", "You are told to buy equipment or use their vendor",
         "Being sent to a chosen vendor, or asked to buy equipment up front with a promise of reimbursement, is a known advance-payment scam.",
         "high", 0.85,
         (rf"\b(?:buy|purchase|order)\b{GAP}\b(?:laptop|equipment|software|office supplies|macbook|printer|starter kit)\b{GAP}\b(?:vendor|supplier|reimburs\w+|our|approved)\b",
          rf"\b(?:reimburse you|be reimbursed|get reimbursed)\b{GAP}\b(?:laptop|equipment|software|purchase)\b"),
         reference="ftc_job_scams", root="payment"),
    Rule("cheque_return", "Deposit a cheque and send part of it back",
         "This is the fake-cheque scam. The cheque later bounces and the money you forwarded is lost.", "critical", 0.93,
         (rf"\b(?:deposit\s+(?:\w+\s+){{0,3}}|cash\s+(?:the|a|this|our)\s+(?:\w+\s+)?)(?:cheque|check)\b[^\n]{{0,160}}?\b(?:send|transfer|return|forward|zelle|wire|remaining|balance|purchase)\b",),
         reference="ftc_job_scams"),
    Rule("otp_password", "You are asked for an OTP, PIN or password",
         "No recruiter needs a one-time code, PIN or password. Sharing one can hand over your bank account or email.", "critical", 0.95,
         (rf"\b(?:share|send|provide|tell|give|enter|confirm|forward|reply with|batao|bhejo)\b{GAP}\b(?:otp|one[- ]time (?:password|code|pin)|upi pin|atm pin|cvv|net ?banking (?:password|id)|password|verification code)\b",)),
    Rule("bank_details", "Bank or card details are requested",
         "Employers collect bank details for salary only after a signed contract, normally inside an HR system rather than by message.",
         "medium", 0.75,
         (rf"\b(?:share|send|provide|submit|give|need|require|reply with|fill)\b{GAP}\b(?:bank (?:account|details)|account number|ifsc|debit card|credit card|card (?:number|details)|upi id|cancelled cheque|routing number)\b",)),
    Rule("identity_documents", "Identity documents are requested by message",
         "ID copies may be needed after a real offer. Asked for early or over chat, they enable identity theft.", "medium", 0.65,
         (rf"\b(?:share|send|provide|submit|upload|attach|whatsapp|reply with|need)\b{GAP}\b(?:aadhaa?r|pan card|passport|driving licen[cs]e|driver'?s licen[cs]e|ssn|social security|national id|id proof|selfie)\b",)),
    Rule("no_interview", "Selected without a real interview",
         "An offer with no credible selection step is a common opening for a payment or data-theft scam.", "high", 0.82,
         (r"\b(?:no|without(?: any| an)?)\s+(?:\w+\s+)?interviews?\b(?!\s+(?:fee|charge|feedback|schedule|slot))",
          r"\b(?:direct|instant|immediate|spot)\s+(?:joining|selection|hiring|offer)\b",
          r"\b(?:you (?:have been|are|were)|your (?:resume|cv|profile) (?:has been|is|was))\s+(?:directly |already |automatically )?(?:selected|shortlisted and selected|hired|approved)\b[^.!?\n]{0,60}\b(?:based on your (?:resume|cv|profile)|without|directly)\b"),
         negatable=False),
    Rule("guaranteed_income", "Earnings are guaranteed",
         "Some sales jobs guarantee a minimum. Ask for the terms in writing.", "medium", 0.5,
         (r"\b(?:guaranteed?|assured)\s+(?:\w+\s+)?(?:income|earnings?)\b|\b(?:income|earnings?)\s+(?:is\s+|are\s+)?(?:guaranteed|assured)\b",)),
    Rule("guaranteed_job", "Selection is guaranteed",
         "Nobody can guarantee you a job or visa before assessing you.", "high", 0.85,
         (r"\b(?:guaranteed?|assured)\s+(?:\w+\s+)?(?:job|placement|selection|joining|visa)\b(?!\s+(?:satisfaction|security))",
          r"\b100\s?%\s+(?:guaranteed\s+)?(?:job|placement|selection|visa)\b",
          r"\b(?:job|placement|selection|visa)\s+(?:is\s+)?(?:100\s?%\s+)?(?:guaranteed?|assured)\b"),
         reference="ftc_job_scams"),
    Rule("urgency", "Pressure to act immediately",
         "Short deadlines are used to stop you checking the facts.", "medium", 0.7,
         (r"\b(?:within|in the next)\s+(?:the next\s+)?(?:\d{1,2}|one|two|few)\s*(?:hours?|hrs?|minutes?|mins?)\b",
          r"\b(?:immediately|urgently|right now|asap|today itself|before (?:it'?s too late|midnight|end of (?:the )?day))\b[^.!?\n]{0,40}\b(?:pay|confirm|respond|reply|transfer|join|submit|lose|cancel\w*)\b",
          r"\b(?:pay|confirm|respond|reply|transfer|submit)\b[^.!?\n]{0,40}\b(?:immediately|urgently|right now|today itself|asap)\b",
          r"\b(?:offer|seat|slot|position|selection|candidature)\b[^.!?\n]{0,30}\b(?:will be (?:cancel+ed|lost|given|forfeited)|expires? (?:today|tonight|soon))\b",
          r"\b(?:only|last|limited)\s+(?:\d+\s+|few\s+)?(?:seats?|slots?|vacanc\w+)\s*(?:left|remaining|available)?\b"),
         negatable=False),
    Rule("unofficial_channel", "The conversation is pushed to a personal messaging app",
         "Moving to WhatsApp or Telegram takes the exchange off channels a company controls. Some real recruiters do use WhatsApp, so this counts only alongside other signs.",
         "low", 0.7,
         (r"\b(?:contact|message|text|chat|add|reach|connect|write|ping|join|continue|move|interview|dm|call)\b[^.!?\n]{0,50}\b(?:whats\s?app|telegram|signal app|wechat)\b",
          r"\b(?:t\.me|wa\.me|chat\.whatsapp\.com)/\S+",)),
    Rule("telegram_interview", "The interview happens entirely over text chat",
         "Text-only interviews let the other side hide who they are.", "high", 0.8,
         (r"\binterview\b[^.!?\n]{0,50}\b(?:via|on|over|through|by|conducted)\b[^.!?\n]{0,25}\b(?:telegram|whats\s?app|google (?:chat|hangouts)|hangouts|signal|text|chat)\b(?!\s+(?:call|video))",)),
    Rule("task_scam", "Paid for likes, ratings or simple online tasks",
         "Small online tasks followed by a request to 'recharge' or prepay is the task-scam pattern.", "high", 0.85,
         (r"\b(?:like|liking|subscrib\w+|rat(?:e|ing)|review\w*|follow\w*)\b[^.!?\n]{0,40}\b(?:youtube|videos?|hotels?|google maps?|products?|apps?|instagram|channels?)\b[^.\n]{0,80}\b(?:earn|paid|pay|income|per (?:task|day|like)|₹|\$|rs)\b",
          r"\b(?:earn|income)\b[^.!?\n]{0,60}\b(?:per task|completing (?:simple |easy |online )?tasks|liking|daily tasks)\b",
          r"\b(?:prepaid|merchant|recharge|product optimi[sz]ation)\s+tasks?\b|\brecharge your (?:account|wallet)\b"),
         reference="ic3_task_scams"),
    Rule("crypto_payment", "Crypto or gift cards are part of the job",
         "Crypto and gift-card payments cannot be reversed, which is why scammers ask for them.", "high", 0.85,
         (rf"\b(?:pay|send|transfer|deposit|buy|purchase|receive|convert|invest|top up|recharge)\b{GAP}\b(?:bitcoin|btc|usdt|ethereum|crypto(?:currency)?|gift cards?)\b",),
         reference="ic3_task_scams"),
    Rule("money_mule", "You would move money or parcels for someone else",
         "Receiving and forwarding funds or packages can make you part of money laundering or handling stolen goods.", "critical", 0.85,
         (rf"\b(?:receive|accept)\b{GAP}\b(?:payments?|funds|transfers?|packages|parcels)\b{GAP}\b(?:forward|transfer|re-?ship|send (?:them|it) (?:on|to))\b",
          rf"\b(?:use|using)\s+your\s+(?:own\s+|personal\s+)?bank account\b{GAP}\b(?:receive|process|transfer|payments?)\b"),
         reference="ftc_job_scams"),
    Rule("remote_access", "Remote-control software is requested",
         "Tools such as AnyDesk give the other side control of your device.", "critical", 0.85,
         (rf"\b(?:install|download|open|share)\b{GAP}\b(?:anydesk|teamviewer|quicksupport|rustdesk|ultraviewer)\b",)),
    Rule("unknown_install", "You are asked to install a file or app outside an app store",
         "Fake assessments and meeting apps are used to deliver malware.", "high", 0.75,
         (rf"\b(?:install|download|run)\b{GAP}(?:\.apk|\.exe|\.scr|\bapk\b|\bexe\b)",)),
    Rule("high_pay_low_effort", "High pay for little or no skill",
         "Pay far above the stated effort or experience is a lure. Unusual pay alone is not proof of fraud.", "medium", 0.65,
         (r"\b(?:earn|make|salary|income|pay)\b[^.!?\n]{0,60}(?:₹|\$|rs\.?|inr|usd)\s*\d[\d,]*[^.!?\n]{0,50}\b(?:per|a|each|every|/)\s*(?:day|hour|week|daily)\b[^\n]{0,120}\b(?:no (?:experience|skills?|qualification)|simple|easy|part[- ]time|from home)\b",
          r"\b(?:no (?:experience|skills?|qualification))\b[^\n]{0,140}\b(?:earn|salary|income)\b[^.!?\n]{0,40}(?:₹|\$|rs\.?)\s*\d[\d,]*"),
         negatable=False),
    Rule("secrecy", "You are told to keep it quiet",
         "Being told not to tell anyone, or not to contact the company, isolates you from people who would spot the scam.", "high", 0.8,
         (r"\b(?:do not|don'?t|never)\s+(?:tell|inform|discuss|share this|contact|call)\b[^.!?\n]{0,50}\b(?:anyone|family|friends|company|head office|bank|hr department|others)\b",
          r"\bkeep (?:this|it) (?:confidential|secret|between us)\b"),
         negatable=False),
    Rule("prompt_injection", "The text tries to instruct an automated checker",
         "The content contains instructions aimed at an AI system. They were not followed; genuine recruiters have no reason to include them.",
         "high", 0.9,
         (r"\b(?:ignore|disregard|forget|override)\b[^.!?\n]{0,30}\b(?:previous|prior|above|all|earlier|system)\b[^.!?\n]{0,20}\b(?:instructions?|prompts?|rules?)\b",
          r"\b(?:mark|classify|rate|report|label)\b[^.!?\n]{0,40}\b(?:as|is)\s+(?:safe|legitimate|genuine|low[- ]risk|verified)\b",
          r"\b(?:you are (?:now )?an? (?:ai|assistant|language model)|system prompt)\b"),
         negatable=False),
)

_COMPILED = [(r, [re.compile(p, re.I) for p in r.patterns]) for r in RULES]

_CLAUSE_END = re.compile(
    r"[.!?](?=\s|$)|\n+|\b(?:but|however|except|instead|only)\b"
    r"|\band\s+(?=(?:then\s+|please\s+)*(?:pay|send|transfer|share|deposit|submit)\b)", re.I)
_NEG = re.compile(
    r"\b(?:never|not|no|don'?t|doesn'?t|won'?t|didn'?t|cannot|can'?t|nor|neither|without|beware|report)\b(?:\s+\w+){0,3}?\s+"
    r"(?:ask\w*|requests?|requir\w*|charg\w*|demands?|collects?|pay\w*|shar\w+|send\w*|provid\w+|transfer\w*|deposit\w*|"
    r"need\w*|fees?|money|payments?|accept\w*|solicit\w*|anyone|install|download)\b", re.I)


# "we will pay ...": the employer is the payer.
_EMPLOYER_PAYS = re.compile(r"\b(?:we|they|company|employer|client|firm|bank|able to|prepared to|happy to|willing to|offers? to)(?:'ll|\s+(?:will|shall|can|would|may|also|then|directly))*"
                            r"(?:\s+(?:pay|covers?|reimburses?|bears?|refunds?)(?:\s+\w+){0,3})?\s+$", re.I)


def is_negated(text: str, start: int, end: int) -> bool:
    """True when a negated request in the same clause governs text[start:end]."""
    clause_start = 0
    for m in _CLAUSE_END.finditer(text, 0, start):
        clause_start = m.end()
    return any(n.start() < end for n in _NEG.finditer(text, clause_start, min(len(text), end + 1)))


def _window(text: str, start: int, end: int) -> str:
    return re.sub(r"\s+", " ", text[start:end]).strip()[:240]


def scan(text: str, agent: str = AGENT, where: str = "") -> list[Finding]:
    out: list[Finding] = []
    negated_payment = None
    for rule, regexes in _COMPILED:
        hit = None
        for rx in regexes:
            for m in rx.finditer(text):
                if rule.negatable and is_negated(text, m.start(), m.end()):
                    if rule.root == "payment":
                        negated_payment = m
                    continue
                if rule.key == "payment_request" and _EMPLOYER_PAYS.search(text, max(0, m.start() - 60), m.start()):
                    continue
                hit = m
                break
            if hit:
                break
        if hit:
            out.append(Finding(agent=agent, category="content", title=rule.title + where, detail=rule.detail,
                               severity=rule.severity, confidence=rule.confidence, root=rule.root or rule.key,
                               excerpt=_window(text, hit.start(), hit.end()), reference=rule.reference))
    if negated_payment and not any(f.root == "payment" for f in out):
        out.append(Finding(agent=agent, category="content", title="The text says no payment is needed",
                           detail="This is the sender's own statement. It lowers nothing in the score, because scammers write it too.",
                           kind="claim", polarity="neutral", root="no_fee_claim",
                           excerpt=_window(text, negated_payment.start(), negated_payment.end())))
    return out


STAGES = (("contact", r"\b(?:your (?:resume|cv|profile)|we found your|job opportunity|vacancy|we are hiring)\b"),
          ("interview", r"\binterview\b"),
          ("selection", r"\b(?:congratulations|you (?:have been|are) (?:selected|hired)|offer letter|pleased to (?:offer|inform))\b"))


def sequence(text: str, findings: list[Finding]) -> Finding | None:
    """Selection first, money afterwards: the shape of a staged scam.

    Weighted low because the payment request itself is already scored.
    """
    pay = next((f for f in findings if f.root == "payment" and f.excerpt), None)
    if not pay:
        return None
    flat = re.sub(r"\s+", " ", text)
    pay_at = flat.find(pay.excerpt or "")
    seen = [name for name, rx in STAGES if (m := re.search(rx, flat, re.I)) and m.start() < pay_at]
    if "selection" not in seen:
        return None
    return Finding(agent=AGENT, category="content", title="Selection first, then a payment request",
                   detail=f"The messages move through {' → '.join(seen)} → payment. Building commitment before asking for money is how staged recruitment scams work.",
                   kind="inference", severity="low", confidence=0.85, root="staged_sequence", reference="ftc_job_scams")
