// Refreshes the list of domain registries from IANA:  node scripts/rdap.mjs
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

const { services } = await (await fetch('https://data.iana.org/rdap/dns.json')).json()
const map = Object.fromEntries(services.flatMap(([tlds, urls]) => { const u = urls.find(x => x.startsWith('https:')); return u ? tlds.map(t => [t, u.endsWith('/') ? u : `${u}/`]) : [] }).sort())
writeFileSync(join(import.meta.dirname, '../server/data/rdap.json'), JSON.stringify(map))
console.log(Object.keys(map).length, 'endings')
