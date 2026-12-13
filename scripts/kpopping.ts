// Perfiles de fan desde el export público de Kpopping: posiciones, altura, tipo de sangre, MBTI, ciudad
// natal y cuántos fans lo tienen de bias. Es la base pública que Kpopping publica cada mes en
// https://kpopping.com/devs/downloads ("Public database export"), no el Developer Pack de Kpopping+.
// Se guarda aparte (public/data/kpopping.json, por QID) y solo con los campos que usa el juego.
//
// El archivo está detrás de una verificación de Cloudflare: hay que bajarlo desde el navegador.
// Uso: pnpm kpopping [ruta/al/kpopping-data-AAAA-MM.sqlite.gz]
//      sin ruta, busca el más reciente en ~/Descargas y ~/Downloads

import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { ROOT, readData } from './wikidata.ts';
import type { IdolRecord, KpoppingFile, KpoppingIdol } from '../src/types.ts';

const OUT = new URL('public/data/kpopping.json', ROOT);
const CACHE = new URL('.cache/kpopping/', ROOT);
const FILE = /^kpopping-data-(\d{4}-\d{2})\.sqlite\.gz$/;

async function findExport(): Promise<string | null> {
  if (process.argv[2]) return process.argv[2];
  const found: { path: string; mtime: number }[] = [];
  for (const dir of ['Descargas', 'Downloads'].map((d) => join(homedir(), d))) {
    if (!existsSync(dir)) continue;
    for (const f of await readdir(dir)) {
      if (FILE.test(f)) found.push({ path: join(dir, f), mtime: (await stat(join(dir, f))).mtimeMs });
    }
  }
  return found.sort((a, b) => b.mtime - a.mtime)[0]?.path ?? null;
}

const gz = await findExport();
if (!gz) {
  console.log('No encontré kpopping-data-AAAA-MM.sqlite.gz en Descargas. Bájalo desde https://kpopping.com/devs/downloads ' +
    '("Download the SQLite clone") y vuelve a correr pnpm kpopping. Se mantiene el kpopping.json anterior.');
  process.exit(0);
}
const release = FILE.exec(basename(gz))?.[1] ?? 'desconocida';
await mkdir(CACHE, { recursive: true });
const sqlitePath = new URL(basename(gz).replace(/\.gz$/, ''), CACHE);
if (!existsSync(sqlitePath)) await pipeline(createReadStream(gz), createGunzip(), createWriteStream(sqlitePath));
console.log(`Export ${release}: ${gz}`);

interface Row { id: string; slug: string; stage_name: string; native_name: string | null; full_name: string | null;
  other_names: string | null; birthdate: string | null; gender: string | null; height: string | null;
  blood_type: string | null; mbti: string | null; hometown: string | null; education: string | null; bias_count: string | null;
  enlistment_date: string | null; discharge_date: string | null; debut_date: string | null }
interface Member { group_id: string; idol_id: string; position: string | null; priority: string | null; leave_date: string | null }

const db = new DatabaseSync(sqlitePath.pathname, { readOnly: true });
const kp = db.prepare(`SELECT id, slug, stage_name, native_name, full_name, other_names, birthdate, gender, height,
  blood_type, mbti, hometown, education, bias_count, enlistment_date, discharge_date, debut_date FROM idols`).all() as unknown as Row[];
interface GroupRow { id: string; slug: string; name: string; native_name: string | null; debut_date: string | null; first_win_date: string | null }
const kpGroups = db.prepare('SELECT id, slug, name, native_name, debut_date, first_win_date FROM groups').all() as unknown as GroupRow[];
const groupNames = new Map(kpGroups.map((g) => [g.id, [g.name, g.native_name]]));
// victorias en programas musicales (Inkigayo, Music Bank, M Countdown…) por grupo
const wins = new Map((db.prepare(`SELECT winner_group_id AS id, COUNT(*) AS n FROM music_show_episodes
  WHERE winner_group_id IS NOT NULL AND winner_group_id != '' GROUP BY 1`).all() as unknown as { id: string; n: number }[])
  .map((r) => [r.id, Number(r.n)]));
// agencia actual de cada idol: de sus contratos vigentes, el coreano más antiguo. Los que vienen después son el
// paraguas ("HYBE Labels" sobre Pledis), y los extranjeros son sellos para otro mercado (IU con Universal Music Japan).
// El Map se queda con el último: el orden pone al elegido al final
const agency = new Map((db.prepare(`SELECT cc.idol_id AS id, c.name FROM company_contracts cc JOIN companies c ON c.id = cc.company_id
  WHERE cc.idol_id IS NOT NULL AND cc.is_active = 't' AND cc.contract_type = 'artist'
  ORDER BY COALESCE(c.country, '') IN ('KR', 'South Korea'), cc.start_date DESC`).all() as unknown as { id: string; name: string }[])
  .map((r) => [r.id, r.name.trim()]));
const members = db.prepare('SELECT group_id, idol_id, position, priority, leave_date FROM group_members').all() as unknown as Member[];

// "Cha Eunwoo", "D.O.", "허윤진" → comparables: minúsculas, sin acentos, espacios ni signos
const norm = (s: string | null | undefined) =>
  (s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const namesOf = (r: Row) => new Set([r.stage_name, r.native_name, r.full_name, ...(r.other_names ?? '').split(/[,/;]/)]
  .map(norm).filter(Boolean));
const membershipsOf = new Map<string, Member[]>();
for (const m of members) membershipsOf.set(m.idol_id, [...(membershipsOf.get(m.idol_id) ?? []), m]);
const groupsOf = (r: Row) => new Set((membershipsOf.get(r.id) ?? []).flatMap((m) => groupNames.get(m.group_id) ?? []).map(norm));

const byBirth = new Map<string, Row[]>();
const byName = new Map<string, Row[]>();
for (const r of kp) {
  if (r.birthdate) byBirth.set(r.birthdate.slice(0, 10), [...(byBirth.get(r.birthdate.slice(0, 10)) ?? []), r]);
  for (const n of namesOf(r)) byName.set(n, [...(byName.get(n) ?? []), r]);
}
// el nombre artístico suele ser el de pila: "Eunwoo" coincide con "Cha Eunwoo" y "윤진" con "허윤진"
const fits = (ours: Set<string>, theirs: Set<string>) =>
  [...ours].some((o) => [...theirs].some((t) => o === t || (o.length >= 2 && t.endsWith(o) && t.length - o.length <= 4)));

const data = await readData();
const groupName = new Map(data.groups.map((g) => [g.id, norm(g.name)]));

// Kpopping no guarda IDs de Wikidata: se cruza por cumpleaños + nombre, o por nombre dentro del grupo
function match(i: IdolRecord): Row | null {
  const ours = new Set([i.stage, i.hangul, i.birthName].map(norm).filter(Boolean));
  const group = groupName.get(i.group ?? i.pastGroups?.[0] ?? '') ?? '';
  let cands = i.birth ? (byBirth.get(i.birth.slice(0, 10)) ?? []).filter((r) => fits(ours, namesOf(r))) : [];
  if (cands.length > 1) cands = cands.filter((r) => groupsOf(r).has(group));
  if (cands.length === 1) return cands[0];
  const inGroup = new Set([...ours].flatMap((n) => byName.get(n) ?? []).filter((r) => groupsOf(r).has(group)));
  return inGroup.size === 1 ? [...inGroup][0] : null;
}

// la membresía del grupo que tenemos como principal; si no, la que Kpopping muestra primero
// "vocalist (co-leader 2023-2024)" → vocalist + former leader; "visual (2009-2014)" → former visual.
// Una posición con años que ya terminaron pasa a "former"; las de subunidad ("moon leader") quedan igual.
const thisYear = new Date().getFullYear();
function cleanRole(raw: string): string[] {
  const fix = (r: string) => r.replace(/^sub-/, 'sub ').replace(/^(co-leader|leader \((korean|chinese)\))$/, 'leader')
    .replace(/^ex leader$/, 'former leader').replace(/^former leader \(.*\)$/, 'former leader');
  const m = raw.match(/^(.*?)\s*\((.*)\)$/);
  if (!m || /^former /.test(raw)) return [fix(raw)];
  const [, role, inner] = m;
  const ended = (txt: string) => {
    const ys = txt.match(/\d{4}\s*[-–]\s*(\d{4})/);
    return ys ? Number(ys[1]) < thisYear : false;
  };
  const lead = inner.match(/^(co-)?leader\b(.*)$/);
  if (lead) return [fix(role), ended(lead[2]) ? 'former leader' : 'leader'];
  if (/^\d{4}/.test(inner)) return [ended(inner) ? `former ${fix(role)}` : fix(role)];
  return [fix(raw)];
}

const ownMembership = (r: Row, group: string) =>
  (membershipsOf.get(r.id) ?? []).find((x) => (groupNames.get(x.group_id) ?? []).some((n) => norm(n) === group));
function roles(r: Row, group: string): string[] | undefined {
  const list = membershipsOf.get(r.id) ?? [];
  const m = ownMembership(r, group)
    ?? [...list].filter((x) => !x.leave_date).sort((a, b) => Number(b.priority ?? 0) - Number(a.priority ?? 0))[0];
  const out = (m?.position ?? '').split(',').flatMap((p) => cleanRole(p.trim().toLowerCase())).filter(Boolean);
  return out.length ? [...new Set(out)] : undefined;
}

// ciudad natal en texto libre ("Yongin, Gyeonggi-do", "Mia-dong, Gangbuk-gu, Seoul") → región, como en traits.json
const SEOUL_GU = 'Gangnam|Gangdong|Gangbuk|Gwanak|Gwangjin|Guro|Geumcheon|Nowon|Dobong|Dongdaemun|Dongjak|Mapo|Seodaemun|Seocho|Seongdong|Seongbuk|Songpa|Yangcheon|Yeongdeungpo|Yongsan|Eunpyeong|Jongno|Jungnang';
const GYEONGGI = 'Gyeonggi|Suwon|Seongnam|Goyang|Ilsan|Yongin|Bucheon|Ansan|Anyang|Namyangju|Hwaseong|Pyeongtaek|Uijeongbu|Siheung|Paju|Gimpo|Gwangmyeong|Gunpo|Hanam|Osan|Icheon|Yangju|Guri|Anseong|Pocheon|Uiwang|Yeoju|Dongducheon|Gwacheon|Bundang';
const REGIONS: [string, RegExp][] = [
  ['Incheon', /\bIncheon/i],
  ['Busan', /\bBusan|\bPusan/i],
  ['Daegu', /\bDaegu/i],
  ['Gwangju', /\bGwangju(?!.*Gyeonggi)/i],
  ['Daejeon', /\bDaejeon/i],
  ['Ulsan', /\bUlsan/i],
  ['Sejong', /\bSejong/i],
  ['Jeju', /\bJeju/i],
  ['Gyeonggi', new RegExp(`\\b(${GYEONGGI})`, 'i')],
  ['Gangwon', /\bGangwon|\bChuncheon|\bWonju|\bGangneung|\bSokcho/i],
  ['Chungcheong del Norte', /Chungcheongbuk|North Chungcheong|\bCheongju|\bChungju|\bJecheon/i],
  ['Chungcheong del Sur', /Chungcheongnam|South Chungcheong|\bCheonan|\bAsan|\bGongju|\bNonsan|\bSeosan|\bBoryeong/i],
  ['Jeolla del Norte', /Jeollabuk|North Jeolla|\bJeonju|\bIksan|\bGunsan|\bNamwon|\bJeongeup/i],
  ['Jeolla del Sur', /Jeollanam|South Jeolla|\bMokpo|\bYeosu|\bSuncheon|\bNaju|\bGwangyang/i],
  ['Gyeongsang del Norte', /Gyeongsangbuk|North Gyeongsang|\bPohang|\bGyeongju|\bGumi|\bAndong|\bGimcheon|\bYeongju|\bGyeongsan/i],
  ['Gyeongsang del Sur', /Gyeongsangnam|South Gyeongsang|\bChangwon|\bMasan|\bJinju|\bGimhae|\bGeoje|\bTongyeong|\bYangsan|\bMiryang|\bSacheon/i],
  ['Seúl', new RegExp(`\\bSeoul|\\b(${SEOUL_GU})(-gu|\\b)`, 'i')],
];
const region = (home: string) => REGIONS.find(([, re]) => re.test(home))?.[0];

const BLOOD = new Set(['A', 'B', 'O', 'AB']);
function profile(i: IdolRecord, r: Row): KpoppingIdol {
  const p: KpoppingIdol = { url: `https://kpopping.com/profiles/idol/${r.slug}`, bias: Number(r.bias_count) || 0 };
  // Wikidata a veces lo nombra con su nombre completo ("Kim Hyunjin"); los fans lo conocen por el artístico,
  // y a los solistas los nombramos como Kpopping ("Lee Soo-man" no es "Sooman")
  if (r.stage_name && (norm(i.stage) === norm(r.full_name) || !i.group) && norm(r.stage_name) !== norm(i.stage)) {
    p.stage = r.stage_name.trim();
  }
  // otros nombres por los que lo buscan ("Olivia Hye"); sin los que ya tenemos
  const ours = new Set([i.stage, i.birthName, p.stage].map(norm));
  const names = [r.stage_name, ...(r.other_names ?? '').split(/[,/;]/)].map((n) => (n ?? '').trim())
    .filter((n) => n && /\p{L}/u.test(n) && !ours.has(norm(n)));
  if (names.length) p.names = [...new Set(names)];
  const rs = roles(r, (i.group && groupName.get(i.group)) || '');
  if (rs) p.roles = rs;
  if (/^\d{4}-\d{2}-\d{2}/.test(r.birthdate ?? '')) p.birth = r.birthdate!.slice(0, 10);
  if (r.gender === 'female' || r.gender === 'male') p.gender = r.gender === 'female' ? 'f' : 'm';
  const h = Number(r.height);
  if (h >= 140 && h <= 200) p.heightCm = h;
  const b = (r.blood_type ?? '').trim().toUpperCase();
  if (BLOOD.has(b)) p.blood = b as KpoppingIdol['blood'];
  const mbti = (r.mbti ?? '').trim().toUpperCase().slice(0, 4);
  if (/^[EI][NS][TF][JP]$/.test(mbti)) p.mbti = mbti;
  if (/^\d{4}-\d{2}-\d{2}/.test(r.debut_date ?? '')) p.debut = r.debut_date!.slice(0, 10);
  const company = agency.get(r.id);
  if (company) p.company = company;
  const reg = r.hometown && region(r.hometown);
  if (reg) p.region = reg;
  const schools = (r.education ?? '').split(/[,;\n]/).map((s) => s.trim()).filter(Boolean);
  if (schools.length) p.schools = schools;
  const day = (d: string | null) => (/^\d{4}-\d{2}-\d{2}/.test(d ?? '') ? d!.slice(0, 10) : null);
  const [inDay, outDay] = [day(r.enlistment_date), day(r.discharge_date)];
  if (outDay && outDay <= today) p.military = 'served';
  else if (inDay && inDay <= today) p.military = 'serving';
  return p;
}

const today = new Date().toISOString().slice(0, 10);
const out: KpoppingFile = {
  source: `Kpopping, public database export ${release} (https://kpopping.com/devs/downloads). Data provided by Kpopping.`,
  release,
  generated: new Date().toISOString().slice(0, 10),
  idols: {},
  groups: {},
  duplicates: [],
};
// grupo de Kpopping de cada grupo nuestro: el que comparten sus integrantes enlazados
const votes = new Map<string, Map<string, number>>();
const vote = (i: IdolRecord, r: Row) => {
  const m = i.group && ownMembership(r, groupName.get(i.group) ?? '');
  if (!m || !i.group) return;
  const v = votes.get(i.group) ?? new Map<string, number>();
  v.set(m.group_id, (v.get(m.group_id) ?? 0) + 1);
  votes.set(i.group, v);
};
// la ficha más documentada; a igual documentación, la que tiene cumpleaños y un ID con nombre (no 'verivery')
const score = (i: IdolRecord) => (i.links ?? 0) + (i.birth ? 2 : 0) + (i.id !== i.group ? 1 : 0);
const owner = new Map<string, IdolRecord>();
let missing = 0;
for (const i of data.idols) {
  const key = i.wikidata ?? i.id;
  const r = match(i);
  if (!r) { missing++; continue; }
  // dos fichas nuestras para la misma persona: Wikidata la tiene repetida; queda la más documentada
  const prev = owner.get(r.id);
  if (prev) {
    const [keep, drop] = score(prev) >= score(i) ? [prev, i] : [i, prev];
    out.duplicates.push(drop.wikidata ?? drop.id);
    owner.set(r.id, keep);
    delete out.idols[drop.wikidata ?? drop.id];
    out.idols[keep.wikidata ?? keep.id] = profile(keep, r);
    console.log(`  repetido: ${keep.id} y ${drop.id} son la misma persona (${r.stage_name}); queda ${keep.id}`);
    continue;
  }
  owner.set(r.id, i);
  out.idols[key] = profile(i, r);
  vote(i, r);
}
const kpGroup = new Map(kpGroups.map((g) => [g.id, g]));
for (const g of data.groups) {
  const best = [...(votes.get(g.id) ?? [])].sort((a, b) => b[1] - a[1])[0];
  const kg = best && kpGroup.get(best[0]);
  if (!kg) continue;
  const debut = /^\d{4}-\d{2}-\d{2}/.test(kg.debut_date ?? '') ? kg.debut_date!.slice(0, 10) : undefined;
  const firstWin = /^\d{4}-\d{2}-\d{2}/.test(kg.first_win_date ?? '') ? kg.first_win_date!.slice(0, 10) : undefined;
  out.groups[g.wikidata ?? g.id] = {
    url: `https://kpopping.com/profiles/group/${kg.slug}`,
    ...(debut && { debut }),
    ...(firstWin && { firstWin }),
    wins: wins.get(kg.id) ?? 0,
  };
}
await writeFile(OUT, `${JSON.stringify(out, null, 1)}\n`);
const n = Object.keys(out.idols).length;
const has = (k: keyof KpoppingIdol) => Object.values(out.idols).filter((p) => p[k] !== undefined).length;
console.log(`kpopping.json: ${n} de ${data.idols.length} idols enlazados (${missing} sin perfil en Kpopping), ` +
  `${out.duplicates.length} repetidos. Con posiciones ${has('roles')}, altura ${has('heightCm')}, sangre ${has('blood')}, ` +
  `MBTI ${has('mbti')}, región ${has('region')}, servicio militar ${has('military')}. ` +
  `${Object.keys(out.groups).length} grupos enlazados.`);
