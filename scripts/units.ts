// Subunidades desde MusicBrainz (datos CC0, al día: tiene las 16 de tripleS, que Wikidata no tiene).
// Enlaza por ID: Wikidata guarda el ID de MusicBrainz de cada grupo e idol (P434), así no dependemos
// de cómo esté escrito el nombre (MusicBrainz nombra a Kotone "コトネ").
// Se guarda aparte (public/data/units.json, por QID) para no pisar idols.json.
//
// Uso: pnpm units

import { writeFile } from 'node:fs/promises';
import { ROOT, politeFetch, qid, readData, sleep, sparql } from './wikidata.ts';
import type { UnitsFile } from '../src/types.ts';

const OUT = new URL('public/data/units.json', ROOT);
const API = 'https://musicbrainz.org/ws/2/artist/';
// MusicBrainz pide un contacto en el User-Agent; sin él responde "ocupado" más seguido
const HEADERS = { 'User-Agent': 'adivina-tu-bias/0.1 (https://github.com/ingfranciscastillo)' };

interface Rel { type: string; direction: string; ended?: boolean; artist: { id: string; name: string; 'sort-name'?: string } }
interface Artist { id: string; name: string; relations?: Rel[] }

// MusicBrainz pide como máximo un pedido por segundo
let last = 0;
async function artist(mbid: string): Promise<Artist> {
  await sleep(Math.max(0, last + 1100 - Date.now()));
  last = Date.now();
  const res = await politeFetch(`${API}${mbid}?inc=artist-rels&fmt=json`, 'application/json', { headers: HEADERS });
  return res.json() as Promise<Artist>;
}

const data = await readData();
const groupQids = data.groups.map((g) => g.wikidata).filter((q): q is string => Boolean(q));
const idolQids = data.idols.map((i) => i.wikidata).filter((q): q is string => Boolean(q));

console.log('1/3 IDs de MusicBrainz en Wikidata');
const mbOf = new Map<string, string>();
const qidOf = new Map<string, string>();
const all = [...groupQids, ...idolQids];
for (let n = 0; n < all.length; n += 400) {
  const values = all.slice(n, n + 400).map((q) => `wd:${q}`).join(' ');
  for (const r of await sparql(`SELECT ?x ?mb WHERE { VALUES ?x { ${values} } ?x wdt:P434 ?mb }`)) {
    const q = qid(r.x!.value);
    mbOf.set(q, r.mb!.value);
    qidOf.set(r.mb!.value, q);
  }
}
const withMb = groupQids.filter((q) => mbOf.has(q));
console.log(`  ${withMb.length}/${groupQids.length} grupos y ${idolQids.filter((q) => mbOf.has(q)).length}/${idolQids.length} idols tienen ID`);

// Respaldo para idols sin ID de MusicBrainz en Wikidata: buscar por nombre entre los integrantes de su grupo.
// MusicBrainz da el nombre original ("コトネ", "윤서연") y uno romanizado ("Kotone", "Yoon, SeoYeon").
const norm = (x: string) => x.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
function keysOfMb(r: Rel): string[] {
  const sort = r.artist['sort-name'] ?? '';
  const [family, given] = sort.includes(', ') ? sort.split(', ') : ['', sort];
  const name = r.artist.name;
  // en hangul, sin el apellido: 윤서연 → 서연
  const hangulGiven = /^[\uac00-\ud7a3]{3}$/.test(name) ? name.slice(1) : '';
  return [name, given, family + given, given + family, hangulGiven].map(norm).filter((k) => k.length >= 2);
}
const groupIdOf = new Map(data.groups.filter((g) => g.wikidata).map((g) => [g.wikidata!, g.id]));
function matchByName(groupQ: string, members: Rel[]): void {
  const gid = groupIdOf.get(groupQ);
  const ours = data.idols.filter((i) => i.wikidata && !mbOf.has(i.wikidata) && (i.group === gid || i.otherGroups?.includes(gid!)));
  for (const r of members) {
    if (qidOf.has(r.artist.id)) continue;
    const keys = new Set(keysOfMb(r));
    const hits = ours.filter((i) => [i.stage, i.hangul ?? '', i.birthName ?? ''].map(norm).some((k) => keys.has(k)));
    if (hits.length === 1) { qidOf.set(r.artist.id, hits[0].wikidata!); byName++; }
  }
}
let byName = 0;

console.log(`2/3 Grupos y subunidades (${withMb.length} grupos, ~1 por segundo)`);
const out: UnitsFile = { source: 'MusicBrainz (CC0)', generated: new Date().toISOString().slice(0, 10), groups: {}, idols: {} };
let done = 0;
for (const g of withMb) {
  let a: Artist;
  try { a = await artist(mbOf.get(g)!); } catch (e) { console.warn(`  ${g}: ${(e as Error).message}`); continue; }
  // en la ficha del grupo, las subunidades aparecen como "subgroup" en dirección inversa
  const subs = (a.relations ?? []).filter((r) => r.type === 'subgroup' && r.direction === 'backward');
  if (subs.length) matchByName(g, (a.relations ?? []).filter((r) => r.type === 'member of band' && r.direction === 'backward'));
  const units: string[] = [];
  for (const s of subs) {
    let sa: Artist;
    try { sa = await artist(s.artist.id); } catch { continue; }
    units.push(s.artist.name);
    for (const r of sa.relations ?? []) {
      if (r.type !== 'member of band' || r.direction !== 'backward') continue;
      const q = qidOf.get(r.artist.id);
      if (!q) continue;
      out.idols[q] = [...new Set([...(out.idols[q] ?? []), s.artist.name])];
    }
  }
  out.groups[g] = units;
  if (++done % 25 === 0) console.log(`  ${done}/${withMb.length}`);
}

console.log('3/3 Guardando');
await writeFile(OUT, JSON.stringify(out, null, 0).replace(/("Q\d+":)/g, '\n$1') + '\n');
const withUnits = Object.values(out.groups).filter((u) => u.length).length;
console.log(`\nunits.json: ${withUnits} grupos con subunidades, ${Object.keys(out.idols).length} idols en alguna`
  + ` (${byName} enlazados por nombre dentro de su grupo).`);
