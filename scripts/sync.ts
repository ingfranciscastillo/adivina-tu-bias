// Trae desde Wikidata todos los grupos de K-pop y sus integrantes actuales, y los suma a idols.json.
//
//   pnpm sync          agrega grupos e idols nuevos y completa los datos que falten
//   pnpm sync --dry    muestra qué cambiaría, sin escribir
//
// Nunca pisa un dato que ya está: lo escrito a mano (alturas, colores, subunidades, fotos) se respeta.
// Solo actualiza `links`, que mide qué tan conocido es cada grupo e idol y cambia con el tiempo.
// Las posiciones viven en positions.json y este script no las toca. Las fotos se traen después con pnpm photos.

import type { Group, IdolRecord } from '../src/types.ts';
import { qid, readData, sparql, writeData, type Row } from './wikidata.ts';

const dry = process.argv.includes('--dry');

const GIRL_GROUP = 'Q641066';
const VIRTUAL_BAND = 'Q3736859'; // K/DA y parecidos: integrantes ficticios o cantantes de fuera
const BOY_BAND = 'Q216337';
const FEMALE = 'Q6581072';
const MALE = 'Q6581097';
// ocupaciones que cuentan como idol; filtra a gente que Wikidata vincula al grupo por error
const MUSIC = new Set([
  'Q177220', // cantante
  'Q2252262', // rapero
  'Q5716684', // bailarín
  'Q488205', // cantautor
  'Q753110', // compositor de canciones
  'Q639669', // músico
  'Q36834', // compositor
  'Q55960555', // artista discográfico
  'Q60723829', // cantante pop
  'Q183945', // productor discográfico
  'Q822146', // letrista
]);

const v = (r: Row, k: string) => r[k]?.value ?? '';
const list = (r: Row, k: string) => v(r, k).split(' ').filter(Boolean);
// "아이엔 (가수)" → "아이엔"
const clean = (s: string) => s.replace(/\s*\([^)]*\)\s*$/, '').trim();
const slug = (s: string) =>
  s.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// solo fechas con día; una fecha con solo el año confundiría la pregunta del cumpleaños
const day = (r: Row, k: string, minPrecision = 11) =>
  r[k] && Number(v(r, `${k}Prec`)) >= minPrecision ? v(r, k).slice(0, 10) : null;
// para el debut basta el año: "2017" o "2017-03-25"
const yearOrDay = (r: Row, k: string) =>
  !r[k] || Number(v(r, `${k}Prec`)) < 9 ? null : Number(v(r, `${k}Prec`)) >= 11 ? v(r, k).slice(0, 10) : v(r, k).slice(0, 4);

// Wikidata suele nombrar a los idols por su nombre completo ("Kang Seul-gi"). Los fans los conocen por el
// artístico, que casi siempre es el nombre de pila junto ("Seulgi") y suele estar entre los alias.
const FULL_KOREAN = /^[A-Z][a-z]+ ([A-Z][a-z]+-[a-z]+)$/;
function stageName(label: string, aliases: string[]): { stage: string; fromGiven: boolean } {
  const m = FULL_KOREAN.exec(label);
  if (!m) return { stage: label, fromGiven: false };
  const given = m[1].replace('-', '').toLowerCase();
  const alias = aliases.find((a) => a.toLowerCase() === given);
  return { stage: alias ?? given[0].toUpperCase() + given.slice(1), fromGiven: true };
}

/* 1. Grupos: género musical K-pop, o girl group / boy band de Corea del Sur (MAMAMOO y MEOVV no tienen la
   etiqueta K-pop en Wikidata) */
const KPOP_GROUP = `{ ?g wdt:P136 wd:Q213665 ; wdt:P31/wdt:P279* wd:Q215380 }
    UNION { VALUES ?gtype { wd:${GIRL_GROUP} wd:${BOY_BAND} } ?g wdt:P31 ?gtype ; wdt:P495 wd:Q884 }`;
console.log('1/3 Grupos');
const groupRows = await sparql(`
  SELECT ?g ?en ?mul ?ko ?links ?start ?startPrec ?inception ?inceptionPrec ?disbanded ?disbandedPrec (GROUP_CONCAT(DISTINCT ?type) AS ?types) WHERE {
    ${KPOP_GROUP}
    ?g wikibase:sitelinks ?links .
    OPTIONAL { ?g rdfs:label ?en FILTER(LANG(?en) = "en") }
    OPTIONAL { ?g rdfs:label ?mul FILTER(LANG(?mul) = "mul") }
    OPTIONAL { ?g rdfs:label ?ko FILTER(LANG(?ko) = "ko") }
    OPTIONAL { ?g p:P2031/psv:P2031 [ wikibase:timeValue ?start ; wikibase:timePrecision ?startPrec ] }
    OPTIONAL { ?g p:P571/psv:P571 [ wikibase:timeValue ?inception ; wikibase:timePrecision ?inceptionPrec ] }
    OPTIONAL { ?g p:P576/psv:P576 [ wikibase:timeValue ?disbanded ; wikibase:timePrecision ?disbandedPrec ] }
    OPTIONAL { ?g wdt:P31 ?t . BIND(STRAFTER(STR(?t), "entity/") AS ?type) }
  } GROUP BY ?g ?en ?mul ?ko ?links ?start ?startPrec ?inception ?inceptionPrec ?disbanded ?disbandedPrec`);

interface WGroup { q: string; name: string; links: number; debut: string | null; disbanded: string | null; types: string[] }
const wgroups = new Map<string, WGroup>();
for (const r of groupRows) {
  const q = qid(v(r, 'g'));
  if (wgroups.has(q)) continue; // varias fechas: nos quedamos con la primera
  const name = clean(v(r, 'en') || v(r, 'mul') || v(r, 'ko'));
  if (!name) continue;
  wgroups.set(q, {
    q, name, links: Number(v(r, 'links')), types: list(r, 'types'),
    debut: yearOrDay(r, 'start') ?? yearOrDay(r, 'inception'), disbanded: day(r, 'disbanded', 9),
  });
}

// agencia: el sello coreano vigente
const labelRows = await sparql(`
  SELECT ?g ?en ?ko WHERE {
    ${KPOP_GROUP}
    ?g p:P264 ?st .
    ?st ps:P264 ?label . FILTER NOT EXISTS { ?st pq:P582 [] }
    ?label wdt:P17 wd:Q884 .
    OPTIONAL { ?label rdfs:label ?en FILTER(LANG(?en) = "en") }
    OPTIONAL { ?label rdfs:label ?ko FILTER(LANG(?ko) = "ko") }
  }`);
const company = new Map<string, string>();
for (const r of labelRows) {
  const q = qid(v(r, 'g'));
  const name = v(r, 'en') || v(r, 'ko');
  if (name && !company.has(q)) company.set(q, name);
}

/* 2. Integrantes actuales: sin fecha de salida en la membresía */
console.log('2/3 Integrantes');
// por tandas de grupos ya conocidos: con la unión de las dos reglas de grupo, una sola consulta no termina
const groupIds = [...wgroups.keys()];
const memberRows: Row[] = [];
for (let i = 0; i < groupIds.length; i += 200) memberRows.push(...await sparql(`
  SELECT DISTINCT ?g ?m WHERE {
    VALUES ?g { ${groupIds.slice(i, i + 200).map((q) => `wd:${q}`).join(' ')} }
    # desde el grupo hacia la persona: al revés, Wikidata recorre todas las membresías y no termina
    { ?g p:P527 ?st . ?st ps:P527 ?m . } UNION { ?st ps:P463 ?g . ?m p:P463 ?st . }
    FILTER NOT EXISTS { ?st pq:P582 [] }
    ?m wdt:P31 wd:Q5 .
  }`));
const groupsOf = new Map<string, string[]>();
for (const r of memberRows) {
  const g = qid(v(r, 'g'));
  const m = qid(v(r, 'm'));
  if (!wgroups.has(g) || wgroups.get(g)!.types.includes(VIRTUAL_BAND)) continue;
  groupsOf.set(m, [...(groupsOf.get(m) ?? []), g]);
}

/* 2b. Solistas: gente de K-pop con artículos en varias Wikipedias que hoy no está en ningún grupo (IU, o
   Chuu después de LOONA). Sin quien ya falleció. Entran muchos que
   no son idols (productores, actores): el juego deja solo a los que tienen fans en Kpopping. */
const SOLO_MIN_LINKS = 12;
const soloRows = await sparql(`
  SELECT DISTINCT ?m WHERE {
    ?m wdt:P31 wd:Q5 ; wdt:P136 wd:Q213665 ; wikibase:sitelinks ?links .
    FILTER(?links >= ${SOLO_MIN_LINKS})
    FILTER NOT EXISTS { ?m wdt:P570 [] }
  }`);
const soloCands = soloRows.map((r) => qid(v(r, 'm'))).filter((q) => !groupsOf.has(q));
// hoy en un grupo de 4 o más que no es del juego (KATSEYE): no es solista. Los dúos y tríos de proyecto
// (SSAK3 de Rain, Hi Suhyun de Lee Hi) no cuentan
const bandRows = soloCands.length ? await sparql(`
  SELECT ?m ?g (COUNT(DISTINCT ?x) AS ?n) WHERE {
    VALUES ?m { ${soloCands.map((q) => `wd:${q}`).join(' ')} }
    { ?m p:P463 ?st . ?st ps:P463 ?g } UNION { ?g p:P527 ?st . ?st ps:P527 ?m }
    FILTER NOT EXISTS { ?st pq:P582 [] }
    ?g wdt:P31/wdt:P279* wd:Q215380 ; wdt:P527 ?x .
  } GROUP BY ?m ?g`) : [];
const inBand = new Set(bandRows.filter((r) => Number(v(r, 'n')) >= 4).map((r) => qid(v(r, 'm'))));
const soloists = new Set(soloCands.filter((q) => !inBand.has(q)));
// los grupos de los que salieron
const pastRows = soloists.size ? await sparql(`
  SELECT DISTINCT ?g ?m WHERE {
    VALUES ?m { ${[...soloists].map((q) => `wd:${q}`).join(' ')} }
    { ?g p:P527 ?st . ?st ps:P527 ?m ; pq:P582 [] . } UNION { ?m p:P463 ?st . ?st ps:P463 ?g ; pq:P582 [] . }
  }`) : [];
const pastOf = new Map<string, string[]>();
for (const r of pastRows) {
  const m = qid(v(r, 'm'));
  pastOf.set(m, [...new Set([...(pastOf.get(m) ?? []), qid(v(r, 'g'))])]);
}

interface WIdol {
  q: string; stage: string; hangul: string | null; birthName: string | null; birth: string | null;
  gender: string | null; nationality: string[]; birthCountry: string | null; occupations: string[]; links: number;
}
const widols = new Map<string, WIdol>();
const memberIds = [...groupsOf.keys(), ...soloists];
for (let i = 0; i < memberIds.length; i += 400) {
  const rows = await sparql(`
    SELECT ?m ?en ?mul ?ko ?links ?birth ?birthPrec (SAMPLE(?bn) AS ?birthName) (SAMPLE(?sex) AS ?gender)
           (SAMPLE(?pobc) AS ?birthCountry) (GROUP_CONCAT(DISTINCT ?nat) AS ?nats) (GROUP_CONCAT(DISTINCT ?occ) AS ?occs)
           (GROUP_CONCAT(DISTINCT ?alias; separator="|") AS ?aliases) WHERE {
      VALUES ?m { ${memberIds.slice(i, i + 400).map((q) => `wd:${q}`).join(' ')} }
      ?m wikibase:sitelinks ?links .
      OPTIONAL { ?m rdfs:label ?en FILTER(LANG(?en) = "en") }
      OPTIONAL { ?m rdfs:label ?mul FILTER(LANG(?mul) = "mul") }
      OPTIONAL { ?m rdfs:label ?ko FILTER(LANG(?ko) = "ko") }
      OPTIONAL { ?m p:P569/psv:P569 [ wikibase:timeValue ?birth ; wikibase:timePrecision ?birthPrec ] }
      OPTIONAL { ?m wdt:P1477 ?bn }
      OPTIONAL { ?m wdt:P21 ?s . BIND(STRAFTER(STR(?s), "entity/") AS ?sex) }
      OPTIONAL { ?m wdt:P19/wdt:P17/wdt:P297 ?pobc }
      OPTIONAL { ?m wdt:P27/wdt:P297 ?nat }
      OPTIONAL { ?m wdt:P106 ?o . BIND(STRAFTER(STR(?o), "entity/") AS ?occ) }
      OPTIONAL { ?m skos:altLabel ?alias FILTER(LANG(?alias) = "en") }
    } GROUP BY ?m ?en ?mul ?ko ?links ?birth ?birthPrec`);
  for (const r of rows) {
    const q = qid(v(r, 'm'));
    if (widols.has(q)) continue;
    const label = clean(v(r, 'en') || v(r, 'mul') || v(r, 'ko'));
    if (!label) continue;
    const { stage, fromGiven } = stageName(label, v(r, 'aliases').split('|'));
    // si el artístico es el nombre de pila, el hangul también: 강슬기 → 슬기
    const ko = clean(v(r, 'ko'));
    const hangul = fromGiven && /^[\uac00-\ud7a3]{3}$/.test(ko) ? ko.slice(1) : ko;
    widols.set(q, {
      q, stage, links: Number(v(r, 'links')),
      hangul: hangul || null,
      birthName: v(r, 'birthName') || null,
      birth: day(r, 'birth'),
      gender: v(r, 'gender') || null,
      nationality: list(r, 'nats'),
      birthCountry: v(r, 'birthCountry') || null,
      occupations: list(r, 'occs'),
    });
  }
}

/* 3. Mezcla con idols.json */
console.log('3/3 Mezcla');
const data = await readData();
const groupByQ = new Map(data.groups.filter((g) => g.wikidata).map((g) => [g.wikidata!, g]));
const idolByQ = new Map(data.idols.filter((i) => i.wikidata).map((i) => [i.wikidata!, i]));
const usedGroupIds = new Set(data.groups.map((g) => g.id));
const usedIdolIds = new Set(data.idols.map((i) => i.id));
const unique = (base: string, used: Set<string>, extra: string) => {
  let id = base || extra.toLowerCase();
  if (used.has(id)) id = `${base}-${extra}`;
  used.add(id);
  return id;
};

// Cuenta si tiene una ocupación musical, si no tiene ninguna cargada (pasa en grupos chicos) o si es de un país
// con escena idol: a Solar, por ejemplo, Wikidata solo la tiene como presentadora. Lo que queda afuera son
// youtubers y otra gente vinculada al grupo por error.
const IDOL_COUNTRIES = new Set(['KR', 'JP', 'CN', 'TW', 'HK', 'TH']);
const isIdol = (w: WIdol) => !w.occupations.length || w.occupations.some((o) => MUSIC.has(o))
  || w.nationality.some((c) => IDOL_COUNTRIES.has(c));
const dropped = [...widols.values()].filter((w) => !isIdol(w));
const kept = [...widols.values()].filter(isIdol);
// grupos con al menos un integrante, del más conocido al menos conocido
const liveGroups = [...new Set(kept.flatMap((w) => groupsOf.get(w.q) ?? []))]
  .map((q) => wgroups.get(q)!)
  .sort((a, b) => b.links - a.links);

let newGroups = 0;
const addedGroups = new Set<string>();
for (const w of liveGroups) {
  const members = kept.filter((m) => groupsOf.get(m.q)?.includes(w.q));
  const sexes = new Set(members.map((m) => m.gender));
  const gender = w.types.includes(GIRL_GROUP) ? 'f' : w.types.includes(BOY_BAND) ? 'm'
    : sexes.size === 1 && sexes.has(FEMALE) ? 'f' : sexes.size === 1 && sexes.has(MALE) ? 'm' : null;
  const existing = groupByQ.get(w.q);
  if (existing) {
    existing.links = w.links;
    existing.debut ??= w.debut;
    existing.company ??= company.get(w.q) ?? null;
    existing.gender ??= gender;
    if (existing.disbanded === undefined) existing.disbanded = w.disbanded;
    continue;
  }
  const g: Group = {
    id: unique(slug(w.name) || w.q.toLowerCase(), usedGroupIds, w.q.toLowerCase()), wikidata: w.q, name: w.name, gender,
    debut: w.debut, disbanded: w.disbanded, company: company.get(w.q) ?? null, links: w.links,
  };
  data.groups.push(g);
  groupByQ.set(w.q, g);
  addedGroups.add(g.id);
  newGroups++;
}

let newIdols = 0;
for (const w of kept.sort((a, b) => b.links - a.links)) {
  // grupo principal: el más conocido de los suyos
  const gs = (groupsOf.get(w.q) ?? []).map((q) => groupByQ.get(q)!).filter(Boolean)
    .sort((a, b) => (b.links ?? 0) - (a.links ?? 0));
  if (!gs.length) continue;
  const existing = idolByQ.get(w.q);
  if (existing) {
    existing.links = w.links;
    // era solista y entró a un grupo (o su grupo recién entró al juego)
    if (!existing.group) {
      existing.group = gs[0].id;
      existing.pastGroups = existing.pastGroups?.filter((id) => !gs.some((g) => g.id === id));
      if (!existing.pastGroups?.length) delete existing.pastGroups;
      existing.solo = null;
      existing.subunit = null;
    }
    // su grupo más conocido recién entró al juego (MAMAMOO, que estaba solo como MAMAMOO+): pasa a ser el principal
    if (addedGroups.has(gs[0].id) && existing.group !== gs[0].id && gs.some((g) => g.id === existing.group)) {
      existing.otherGroups = [...new Set([existing.group!, ...(existing.otherGroups ?? [])])].filter((id) => id !== gs[0].id);
      existing.group = gs[0].id;
    }
    const others = gs.map((g) => g.id).filter((id) => id !== existing.group);
    if (others.length && !existing.otherGroups) existing.otherGroups = others;
    existing.hangul ??= w.hangul ?? undefined;
    existing.birthName ??= w.birthName ?? undefined;
    existing.birth ??= w.birth;
    existing.nationality ??= w.nationality.length ? w.nationality : null;
    existing.birthCountry ??= w.birthCountry;
    continue;
  }
  const idol: IdolRecord = {
    // un nombre solo en hangul no deja nada para el slug: entonces el ID es grupo + QID
    id: unique(slug(w.stage) || `${gs[0].id}-${w.q.toLowerCase()}`, usedIdolIds, gs[0].id),
    wikidata: w.q, stage: w.stage, hangul: w.hangul ?? undefined, birthName: w.birthName ?? undefined,
    group: gs[0].id, otherGroups: gs.length > 1 ? gs.slice(1).map((g) => g.id) : undefined,
    birth: w.birth, nationality: w.nationality.length ? w.nationality : null, birthCountry: w.birthCountry,
    heightCm: null, color: null, subunit: null, solo: null, links: w.links, photo: null,
  };
  data.idols.push(idol);
  idolByQ.set(w.q, idol);
  newIdols++;
}

// solistas que ya no cumplen (entraron a un grupo de otro género, o fallecieron): fuera, si los agregó este script
const notSolo = data.idols.filter((i) => !i.group && i.wikidata && !soloists.has(i.wikidata) && !i.photoPick && i.color === null);
for (const i of notSolo) data.idols.splice(data.idols.indexOf(i), 1);
let newSolo = 0;
for (const w of kept.filter((k) => soloists.has(k.q)).sort((a, b) => b.links - a.links)) {
  const past = (pastOf.get(w.q) ?? []).map((q) => groupByQ.get(q)?.id).filter((id): id is string => Boolean(id));
  const existing = idolByQ.get(w.q);
  if (existing) {
    // dejó su grupo: pasa a solista
    if (existing.group && !existing.pastGroups) {
      existing.pastGroups = [...new Set([existing.group, ...past])];
      existing.group = null;
      existing.otherGroups = undefined;
    }
    existing.links = w.links;
    continue;
  }
  const idol: IdolRecord = {
    id: unique(slug(w.stage) || w.q.toLowerCase(), usedIdolIds, w.q.toLowerCase()),
    wikidata: w.q, stage: w.stage, hangul: w.hangul ?? undefined, birthName: w.birthName ?? undefined,
    group: null, pastGroups: past.length ? past : undefined,
    birth: w.birth, nationality: w.nationality.length ? w.nationality : null, birthCountry: w.birthCountry,
    heightCm: null, color: null, subunit: false, solo: true, links: w.links, photo: null,
  };
  data.idols.push(idol);
  idolByQ.set(w.q, idol);
  newSolo++;
}

// los que ya no figuran como integrantes actuales: se avisan, no se borran
const current = new Set(kept.map((w) => w.q));
const gone = data.idols.filter((i) => i.wikidata && i.group && !current.has(i.wikidata));

console.log(`\n${liveGroups.length} grupos y ${kept.length} idols en Wikidata.`);
console.log(`Nuevos: ${newGroups} grupos, ${newIdols} idols, ${newSolo} solistas (el juego usa los que tienen perfil en Kpopping).`);
console.log(`Descartados (ni ocupación musical ni país con escena idol): ${dropped.length}${dropped.length ? ` (${dropped.slice(0, 40).map((w) => w.stage).join(', ')}${dropped.length > 40 ? '…' : ''})` : ''}`);
if (gone.length) console.log(`Ya no figuran como integrantes actuales (revisar a mano): ${gone.map((i) => i.id).join(', ')}`);
if (dry) console.log('\n--dry: no se escribió nada.');
else {
  await writeData(data);
  console.log('\nidols.json actualizado. Fotos: pnpm photos');
}
