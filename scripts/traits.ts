// Rasgos de fan desde Wikidata, para preguntas que se sientan como adivinar a alguien y no como leer su ficha:
// si actúa, si compone, dónde nació, a qué escuela fue, su tipo de sangre…
// Se guarda aparte (public/data/traits.json, por QID) para no pisar idols.json.
//
// Uso: pnpm traits

import { writeFile } from 'node:fs/promises';
import { ROOT, qid, readData, sparql, type Row } from './wikidata.ts';
import type { Traits, TraitsFile } from '../src/types.ts';

const OUT = new URL('public/data/traits.json', ROOT);
// Wikidata no dice "no actúa": solo lo sabemos si el idol está bien documentado (muchos artículos de Wikipedia).
// Por debajo de esto, que no figure no significa nada.
const WELL_DOCUMENTED = 10;

const ACTOR = new Set(['Q33999', 'Q10800557', 'Q10798782', 'Q2259451', 'Q2405480']);
const WRITER = new Set(['Q753110', 'Q36834', 'Q183945', 'Q822146', 'Q639669', 'Q1415090']);
const PRESENTER = new Set(['Q947873', 'Q13590141', 'Q2722764']);
const MODEL = new Set(['Q4610556', 'Q3357567']);
const VOICE = /^(voice|vocals|singing|human voice)$/i;

const v = (r: Row, k: string) => r[k]?.value ?? '';

async function batched(ids: string[], pattern: string, select: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (let n = 0; n < ids.length; n += 400) {
    const values = ids.slice(n, n + 400).map((q) => `wd:${q}`).join(' ');
    rows.push(...(await sparql(`SELECT ${select} WHERE { VALUES ?m { ${values} } ${pattern}
      SERVICE wikibase:label { bd:serviceParam wikibase:language "es,en,mul,ko". } }`)));
  }
  return rows;
}

const data = await readData();
const idols = data.idols.filter((i) => i.wikidata);
const ids = idols.map((i) => i.wikidata!);
const t = new Map<string, Traits>(ids.map((q) => [q, {}]));
const at = (r: Row) => t.get(qid(v(r, 'm')))!;

console.log(`1/6 Ocupaciones (${ids.length} idols)`);
const jobs = new Map<string, Set<string>>();
for (const r of await batched(ids, '?m wdt:P106 ?o .', '?m ?o')) {
  const q = qid(v(r, 'm'));
  jobs.set(q, (jobs.get(q) ?? new Set()).add(qid(v(r, 'o'))));
}
// salir en el reparto de una película de concierto, un documental, un reality o un programa de variedades
// no es actuar: Kim Chaewon figura en "Eyes on Me: The Movie", el concierto de IZ*ONE
const NOT_ACTING = ['Q430525', 'Q93204', 'Q4164344', 'Q182415', 'Q3421644', 'Q336181', 'Q121747822', 'Q622812', 'Q193977']
  .map((q) => `wd:${q}`).join(', ');
const filmed = new Set((await batched(ids, `?f wdt:P161 ?m .
  FILTER NOT EXISTS { ?f wdt:P31|wdt:P136 ?k . FILTER(?k IN (${NOT_ACTING})) }`, 'DISTINCT ?m')).map((r) => qid(v(r, 'm'))));

console.log('2/6 Lugar de nacimiento');
for (const r of await batched(ids, `?m wdt:P19 ?p . FILTER NOT EXISTS { ?p wdt:P31 wd:Q6256 }
  FILTER NOT EXISTS { ?p wdt:P31 wd:Q3624078 }`, '?m ?pLabel')) {
  at(r).birthCity ??= v(r, 'pLabel');
}
// región de Corea (Seúl, Busan, Gyeonggi…): Wikidata a veces da el distrito ("Yeongdeungpo") y no la ciudad
for (const r of await batched(ids, '?m wdt:P19/wdt:P131* ?r . ?r wdt:P131 wd:Q884 .', 'DISTINCT ?m ?rLabel')) {
  at(r).region ??= v(r, 'rLabel').replace(/^Provincia de /, '');
}

console.log('3/6 Escuelas');
for (const r of await batched(ids, `?m wdt:P69 ?s .
  OPTIONAL { ?s wdt:P31/wdt:P279* wd:Q3918 . BIND(true AS ?uni) }`, 'DISTINCT ?m ?sLabel ?uni')) {
  const x = at(r);
  x.schools = [...new Set([...(x.schools ?? []), v(r, 'sLabel')])];
  x.university = x.university || v(r, 'uni') === 'true';
}

console.log('4/6 Instrumentos');
for (const r of await batched(ids, '?m wdt:P1303 ?i . ?i rdfs:label ?en FILTER(LANG(?en) = "en")', 'DISTINCT ?m ?en')) {
  const x = at(r);
  x.instrument = x.instrument || !VOICE.test(v(r, 'en'));
}

console.log('5/6 Tipo de sangre');
for (const r of await batched(ids, '?m wdt:P1853 ?b .', '?m ?bLabel')) {
  const b = v(r, 'bLabel').replace(/[+-]$/, '').replace(/^.*\b(AB|A|B|O)\b.*$/, '$1');
  if (/^(AB|A|B|O)$/.test(b)) at(r).blood ??= b as Traits['blood'];
}

console.log('6/6 Familia famosa y matrimonio');
const sibling = new Set((await batched(ids, '?m wdt:P3373 ?x .', 'DISTINCT ?m')).map((r) => qid(v(r, 'm'))));
const married = new Set((await batched(ids, '?m wdt:P26 ?x .', 'DISTINCT ?m')).map((r) => qid(v(r, 'm'))));

for (const idol of idols) {
  const q = idol.wikidata!;
  const x = t.get(q)!;
  const has = (set: Set<string>) => [...(jobs.get(q) ?? [])].some((o) => set.has(o));
  // verdadero si figura; falso solo si el idol está bien documentado y aun así no figura
  const known = (yes: boolean) => (yes ? true : (idol.links ?? 0) >= WELL_DOCUMENTED ? false : null);
  x.actor = known(has(ACTOR) || filmed.has(q));
  x.writer = known(has(WRITER));
  x.presenter = known(has(PRESENTER));
  x.model = known(has(MODEL));
  x.sibling = known(sibling.has(q));
  x.married = known(married.has(q));
  if (x.instrument === undefined) x.instrument = known(false);
  if (x.schools && x.university === undefined) x.university = false;
}

const out: TraitsFile = {
  source: 'Wikidata (CC0)',
  generated: new Date().toISOString().slice(0, 10),
  idols: Object.fromEntries(t),
};
await writeFile(OUT, JSON.stringify(out, null, 0).replace(/("Q\d+":)/g, '\n$1') + '\n');

const count = (f: (x: Traits) => unknown) => [...t.values()].filter(f).length;
console.log(`\ntraits.json: actúa ${count((x) => x.actor)}, compone ${count((x) => x.writer)}, ciudad ${count((x) => x.birthCity)},`
  + ` región ${count((x) => x.region)}, escuela ${count((x) => x.schools)}, sangre ${count((x) => x.blood)}, instrumento ${count((x) => x.instrument)}`);
