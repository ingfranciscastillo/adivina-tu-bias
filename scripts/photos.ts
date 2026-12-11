// Trae por lotes las fotos de todos los idols desde Wikidata y Wikimedia Commons.
//
//   pnpm photos              solo idols sin foto o cuya foto cambió en Wikidata
//   pnpm photos --force      vuelve a descargar todas
//   pnpm photos --only=momo,sana
//
// 1. Busca el ID de Wikidata de cada idol que no lo tenga: miembros del grupo con la misma fecha de nacimiento.
// 2. Pide la imagen principal (P18) de todos los idols en una sola consulta SPARQL. Si no tiene,
//    busca en Commons una foto cuyo título lo nombre a él y a nadie más del grupo.
// 3. Pide licencia, autor y miniatura a Commons, de 50 en 50 archivos.
// 4. Descarta lo que no tenga licencia libre, recorta al formato de photocard buscando la cara,
//    lo pasa a gris (el halftone solo usa la luminosidad) y lo guarda en public/photos/<id>.webp.
// 5. Escribe photo { file, source, credit } en public/data/idols.json y arma .cache/photos/photos-sheet.png
//    para revisar todos los recortes de un vistazo. Los casos raros se corrigen con photoPick en el JSON.

import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, stat, unlink } from 'node:fs/promises';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type { Group, IdolRecord, KpoppingFile, Photo, PhotoPick } from '../src/types.ts';
import { playable } from '../src/playable.ts';
import { ROOT, getJson, politeFetch, qid, readData, sleep, sparql, writeData } from './wikidata.ts';

const PHOTOS = new URL('public/photos/', ROOT);
const WIDTH = 480;
const HEIGHT = Math.round(WIDTH * (340 / 220)); // mismo formato que las photocards
const FREE = /^(CC0|Public domain|PD[- ]|CC BY(-SA)? \d(\.\d)?|KOGL Type 1)/i;

const args = process.argv.slice(2);
const force = args.includes('--force');
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');

/* 1. IDs de Wikidata por grupo + fecha de nacimiento */
async function resolveIds(groups: Group[], idols: IdolRecord[]): Promise<void> {
  const missing = idols.filter((i) => !i.wikidata && i.group);
  const groupIds = [...new Set(missing.map((i) => groups.find((g) => g.id === i.group)?.wikidata).filter(Boolean))];
  if (!groupIds.length) return;

  const rows = await sparql(`
    SELECT DISTINCT ?g ?m ?birth WHERE {
      VALUES ?g { ${groupIds.map((q) => `wd:${q}`).join(' ')} }
      { ?g wdt:P527 ?m } UNION { ?m wdt:P463 ?g }
      ?m wdt:P569 ?birth .
    }`);

  for (const idol of missing) {
    const g = groups.find((x) => x.id === idol.group)?.wikidata;
    const hits = [...new Set(rows
      .filter((r) => r.g && qid(r.g.value) === g && r.birth?.value.startsWith(idol.birth ?? '?'))
      .map((r) => qid(r.m!.value)))];
    if (hits.length === 1) {
      idol.wikidata = hits[0];
      console.log(`  ${idol.id}: ${hits[0]}`);
    } else {
      console.warn(`  ${idol.id}: ${hits.length ? 'varias coincidencias' : 'sin coincidencia'} en Wikidata; ponlo a mano`);
    }
  }
}

/* 2. Imagen principal (P18) */
async function wikidataImages(idols: IdolRecord[]): Promise<Map<string, string[]>> {
  const ids = idols.map((i) => i.wikidata).filter((q): q is string => Boolean(q));
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  const rows = await sparql(`
    SELECT ?m ?img WHERE {
      VALUES ?m { ${ids.map((q) => `wd:${q}`).join(' ')} }
      ?m wdt:P18 ?img .
    }`);
  for (const r of rows) {
    if (!r.m || !r.img) continue;
    const file = `File:${decodeURIComponent(r.img.value.slice(r.img.value.lastIndexOf('/') + 1))}`;
    const list = out.get(qid(r.m.value)) ?? [];
    if (!list.includes(file)) list.push(file);
    out.set(qid(r.m.value), list.sort());
  }
  return out;
}

/* 2b. Sin P18: fotos de Commons que lo nombran a él (y solo a él) en el título */
// Wikidata solo enlaza una imagen principal; muchos idols tienen fotos en Commons sin enlazar.
// Sirven las de su categoría, las marcadas como "representa a" (P180) o las que lo nombran en el título,
// pero solo si el título confirma quién es: su nombre artístico o completo junto al de su grupo, sin
// nombrar a otro integrante. Así se descartan fotos grupales y archivos de otra persona con el mismo nombre.
const tokens = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  .replace(/([a-z])(\d)|(\d)([a-z])/g, '$1$3 $2$4').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
// dónde nombra el título a alguien: [primer, último] token, o null
function where(title: string, name: string | null | undefined): [number, number] | null {
  const want = tokens(name ?? '');
  if (!want.length) return null;
  const t = tokens(title);
  const joined = [want.join(''), [...want].reverse().join('')];
  for (let i = 0; i < t.length; i++) {
    let acc = '';
    for (let j = i; j < Math.min(t.length, i + 4); j++) {
      acc += t[j];
      if (joined.includes(acc)) return [i, j];
    }
  }
  return null;
}
const names = (title: string, name: string | null | undefined) => where(title, name) !== null;

function namesOnlyThisIdol(title: string, idol: IdolRecord, group: Group | undefined, mates: IdolRecord[]): boolean {
  // "Aria and Nova", "Jisoo & Lisa": varias personas en la foto (con comas van fechas: "Music Bank, June 2018")
  if (/\b(and|with|feat)\b|[&＆+·]/i.test(title)) return false;
  // el grupo tiene que estar pegado al nombre ("Billlie Tsuki", "Riku from NiziU"): un nombre coreano solo
  // (김지훈, Lee Jae-yong) lo comparten muchos, y un nombre de grupo suelto puede ser otra cosa ("NCB Romeo")
  const stage = tokens(idol.stage).join('');
  const team = tokens(group?.name ?? '').join('');
  // "J" de ANS calza con cualquier "J. ... ans" (en francés, años): nombres tan cortos no bastan
  if (!group || team === stage || stage.length + team.length < 6) return false;
  const g = where(title, group.name);
  const n = where(title, idol.stage) ?? where(title, idol.birthName);
  if (!g || !n || Math.max(g[0] - n[1], n[0] - g[1]) > 3) return false;
  return !mates.some((m) => m !== idol && tokens(m.stage).join('') !== tokens(idol.stage).join('') && names(title, m.stage));
}

async function commonsFallback(idols: IdolRecord[], groups: Group[], all: IdolRecord[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  const ids = idols.map((i) => i.wikidata).filter((q): q is string => Boolean(q));
  const cats = new Map<string, string>();
  for (let k = 0; k < ids.length; k += 200) {
    const rows = await sparql(`
      SELECT ?m ?cat ?page WHERE {
        VALUES ?m { ${ids.slice(k, k + 200).map((q) => `wd:${q}`).join(' ')} }
        OPTIONAL { ?m wdt:P373 ?cat . }
        OPTIONAL { ?page schema:about ?m ; schema:isPartOf <https://commons.wikimedia.org/> . }
      }`);
    for (const r of rows) {
      const cat = r.cat?.value
        ?? (r.page ? decodeURIComponent(r.page.value.split('/wiki/')[1]).replace(/^Category:/, '').replace(/_/g, ' ') : null);
      if (r.m && cat) cats.set(qid(r.m.value), cat);
    }
  }
  const api = (params: Record<string, string>) => {
    const url = new URL('https://commons.wikimedia.org/w/api.php');
    for (const [k, v] of Object.entries({ format: 'json', formatversion: '2', ...params })) url.searchParams.set(k, v);
    return url;
  };
  interface Listed { query?: { categorymembers?: { title: string }[]; search?: { title: string }[] } }
  interface Sized { query?: { pages?: { title: string; imageinfo?: { width: number; height: number }[] }[] } }
  for (const idol of idols) {
    if (!idol.wikidata) continue;
    const titles = new Set<string>();
    const cat = cats.get(idol.wikidata);
    if (cat) {
      const j = await getJson<Listed>(api({ action: 'query', list: 'categorymembers', cmtitle: `Category:${cat}`, cmtype: 'file', cmlimit: '100' }));
      for (const m of j.query?.categorymembers ?? []) titles.add(m.title);
    }
    const group = groups.find((g) => g.id === idol.group);
    // además de lo enlazado, archivos sueltos que lo nombran en el título ("Billlie Tsuki June 2025.jpg")
    const searches = [`haswbstatement:P180=${idol.wikidata}`];
    if (group) searches.push(`intitle:"${idol.stage}" intitle:"${group.name}"`);
    if (group && idol.birthName) searches.push(`intitle:"${idol.birthName}" intitle:"${group.name}"`);
    for (const srsearch of searches) {
      const j = await getJson<Listed>(api({ action: 'query', list: 'search', srsearch, srnamespace: '6', srlimit: '50' }));
      for (const m of j.query?.search ?? []) titles.add(m.title);
    }
    const mates = all.filter((m) => m.group && m.group === idol.group);
    const ok = [...titles].filter((t) => /\.(jpe?g|png|webp|tiff?)$/i.test(t)
      && namesOnlyThisIdol(t.replace(/^File:/, '').replace(/\.\w+$/, ''), idol, group, mates));
    if (!ok.length) continue;
    // de las que pasan, primero las verticales (suelen ser retratos) y luego las más grandes
    const sized = await getJson<Sized>(api({ action: 'query', prop: 'imageinfo', iiprop: 'size', titles: ok.slice(0, 15).join('|') }));
    const ranked = (sized.query?.pages ?? []).map((p) => ({ title: p.title, w: p.imageinfo?.[0]?.width ?? 0, h: p.imageinfo?.[0]?.height ?? 0 }))
      // más chica que media photocard se ve borrosa, y en un recorte de cuerpo entero la cara no se distingue
      .filter((r) => r.w >= WIDTH / 2 && r.h >= HEIGHT / 2)
      .sort((a, b) => Number(b.h > b.w) - Number(a.h > a.w) || b.w * b.h - a.w * a.h);
    if (ranked.length) {
      out.set(idol.wikidata, ranked.map((r) => r.title));
      console.log(`  ${idol.id}: ${ranked[0].title}`);
    }
    await sleep(100);
  }
  return out;
}

/* 3. Licencia, autor y miniatura en Commons */
interface FileInfo {
  title: string;
  thumb: string;
  page: string;
  license: string;
  licenseUrl: string | null;
  author: string;
}

interface CommonsResponse {
  query?: {
    normalized?: { from: string; to: string }[];
    pages: {
      title: string;
      missing?: boolean;
      imageinfo?: {
        thumburl?: string;
        url: string;
        descriptionurl: string;
        extmetadata?: Record<string, { value: string } | undefined>;
      }[];
    }[];
  };
}

const plain = (html: string) =>
  html.replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, ' ').trim();

async function commonsInfo(titles: string[]): Promise<Map<string, FileInfo>> {
  const out = new Map<string, FileInfo>();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const url = new URL('https://commons.wikimedia.org/w/api.php');
    for (const [k, v] of Object.entries({
      action: 'query', format: 'json', formatversion: '2', prop: 'imageinfo',
      iiprop: 'url|extmetadata', iiurlwidth: '960',
      iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist|Credit',
      titles: batch.join('|'),
    })) url.searchParams.set(k, v);
    const data = await getJson<CommonsResponse>(url);
    const back = new Map((data.query?.normalized ?? []).map((n) => [n.to, n.from]));
    for (const p of data.query?.pages ?? []) {
      const ii = p.imageinfo?.[0];
      if (p.missing || !ii) continue;
      const m = ii.extmetadata ?? {};
      out.set(back.get(p.title) ?? p.title, {
        title: p.title,
        thumb: ii.thumburl ?? ii.url,
        page: ii.descriptionurl,
        license: plain(m.LicenseShortName?.value ?? ''),
        licenseUrl: m.LicenseUrl?.value ?? null,
        author: plain(m.Artist?.value ?? m.Credit?.value ?? '') || 'autor desconocido',
      });
    }
  }
  return out;
}

/* 4. Descarga (con caché local) y recorte */
const exists = (u: URL) => stat(u).then(() => true, () => false);
const CACHE = new URL('.cache/photos/', ROOT);

// el original se guarda en .cache para poder volver a recortar sin descargar de nuevo
async function original(info: FileInfo): Promise<Buffer> {
  const key = createHash('sha1').update(info.thumb).digest('hex').slice(0, 16);
  const cached = new URL(key, CACHE);
  if (await exists(cached)) return readFile(cached);
  const buf = Buffer.from(await (await politeFetch(info.thumb, 'image/*')).arrayBuffer());
  await writeFile(cached, buf);
  // de a una y con pausa: Wikimedia pide no más de 2 descargas a la vez
  await sleep(1000);
  return buf;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

async function savePhoto(info: FileInfo, id: string, pick: PhotoPick = {}): Promise<string> {
  // normaliza la orientación EXIF antes de medir
  // failOn 'none': algunos JPEG de Commons traen errores menores que el visor tolera y libvips no
  const input = await sharp(await original(info), { failOn: 'none' }).rotate().toBuffer();
  let img = sharp(input);
  const zoom = Math.max(1, pick.zoom ?? 1);

  if (zoom > 1 || pick.focus) {
    // ventana con el formato de la photocard, reducida según el zoom y centrada en focus
    const { width: w = 0, height: h = 0 } = await img.metadata();
    const aspect = WIDTH / HEIGHT;
    let ww = w / h > aspect ? h * aspect : w;
    let wh = ww / aspect;
    ww /= zoom;
    wh /= zoom;
    let cx = w / 2;
    let cy = h / 2;
    if (pick.focus) {
      [cx, cy] = [pick.focus[0] * w, pick.focus[1] * h];
    } else {
      const { info: a } = await sharp(input).resize(WIDTH, HEIGHT, { fit: 'cover', position: sharp.strategy.attention })
        .toBuffer({ resolveWithObject: true });
      cx = a.attentionX ?? cx;
      cy = a.attentionY ?? cy;
    }
    const left = Math.round(clamp(cx - ww / 2, 0, w - ww));
    const top = Math.round(clamp(cy - wh / 2, 0, h - wh));
    img = img.extract({ left, top, width: Math.round(ww), height: Math.round(wh) }).resize(WIDTH, HEIGHT);
  } else {
    const crop = pick.crop ?? 'attention';
    const position = crop === 'attention' ? sharp.strategy.attention
      : crop === 'entropy' ? sharp.strategy.entropy
      : crop === 'north' ? 'north' : 'centre';
    img = img.resize(WIDTH, HEIGHT, { fit: 'cover', position });
  }

  const name = `${id}.webp`;
  await img.grayscale().webp({ quality: 80 }).toFile(fileURLToPath(new URL(name, PHOTOS)));
  return `photos/${name}`;
}

// hojas de contactos con los recortes de esta corrida, de 120 en 120, para revisarlos de un vistazo
async function contactSheets(idols: IdolRecord[]): Promise<string[]> {
  const out: string[] = [];
  for (let n = 0; n * 120 < idols.length; n++) {
    out.push(await contactSheet(idols.slice(n * 120, n * 120 + 120), idols.length > 120 ? `photos-sheet-${n + 1}.png` : 'photos-sheet.png'));
  }
  return out;
}

async function contactSheet(withPhoto: IdolRecord[], name: string): Promise<string> {
  const tw = 150;
  const th = Math.round(tw * (HEIGHT / WIDTH));
  const cols = Math.min(12, withPhoto.length);
  const rows = Math.ceil(withPhoto.length / cols);
  const tiles = await Promise.all(withPhoto.map(async (idol, n) => {
    const label = Buffer.from(`<svg width="${tw}" height="22"><rect width="100%" height="100%" fill="#fff"/>
      <text x="6" y="16" font-family="sans-serif" font-size="13" fill="#000">${idol.id}</text></svg>`);
    const tile = await sharp(fileURLToPath(new URL(idol.photo!.file, new URL('public/', ROOT))))
      .resize(tw, th).composite([{ input: label, gravity: 'south' }]).toBuffer();
    return { input: tile, left: (n % cols) * tw, top: Math.floor(n / cols) * th };
  }));
  const out = fileURLToPath(new URL(name, CACHE));
  await sharp({ create: { width: cols * tw, height: rows * th, channels: 3, background: '#fff' } })
    .composite(tiles).png().toFile(out);
  return out;
}

/* ---------- */

const data = await readData();
await mkdir(PHOTOS, { recursive: true });
await mkdir(CACHE, { recursive: true });
// solo los que están en el juego: los solistas sin fans en Kpopping (productores, actores) no necesitan foto
const kpopping = JSON.parse(await readFile(new URL('public/data/kpopping.json', ROOT), 'utf8').catch(() => 'null')) as KpoppingFile | null;
const inGame = new Set(playable(data, kpopping));
const targets = data.idols.filter((i) => inGame.has(i) && (!only || only.includes(i.id)));

console.log('1/4 IDs de Wikidata');
await resolveIds(data.groups, targets);

console.log('2/4 Imágenes en Wikidata');
const images = await wikidataImages(targets);
const unlinked = targets.filter((i) => i.wikidata && !images.has(i.wikidata) && !i.photoPick?.file && !i.photoPick?.none);
if (unlinked.length) {
  console.log(`    ${unlinked.length} sin imagen en Wikidata; buscando en Commons fotos que los nombren`);
  for (const [q, files] of await commonsFallback(unlinked, data.groups, data.idols)) images.set(q, files);
}

const chosen = new Map<string, string>();
for (const idol of targets) {
  const options = idol.wikidata ? images.get(idol.wikidata) ?? [] : [];
  if (idol.photoPick?.none) {
    if (idol.photo) await unlink(new URL(idol.photo.file, new URL('public/', ROOT))).catch(() => {});
    idol.photo = null;
    continue;
  }
  const pick = idol.photoPick?.file
    ?? (idol.photo && options.includes(idol.photo.source) ? idol.photo.source : options[0]);
  if (pick) chosen.set(idol.id, pick);
  else console.warn(`  ${idol.id}: sin imagen en Wikidata (usa photoPick.file para elegir una de Commons)`);
}

console.log('3/4 Licencias en Commons');
const infos = await commonsInfo([...new Set(chosen.values())]);

console.log('4/4 Descargas');
let saved = 0;
const skipped: string[] = [];
const done: IdolRecord[] = [];
for (const idol of targets) {
  const title = chosen.get(idol.id);
  if (!title) { skipped.push(idol.id); continue; }
  const info = infos.get(title);
  if (!info) { console.warn(`  ${idol.id}: ${title} no está en Commons`); skipped.push(idol.id); continue; }
  if (!FREE.test(info.license)) {
    console.warn(`  ${idol.id}: licencia "${info.license}" no permitida, se omite`);
    skipped.push(idol.id);
    continue;
  }
  const pick = idol.photoPick ? JSON.stringify(idol.photoPick) : undefined;
  const upToDate = idol.photo?.source === info.title && idol.photo.pick === pick
    && (await exists(new URL(idol.photo.file, new URL('public/', ROOT))));
  if (upToDate && !force) continue;
  try {
    const file = await savePhoto(info, idol.id, idol.photoPick);
    const photo: Photo = {
      file,
      source: info.title,
      pick,
      credit: { author: info.author, license: info.license, licenseUrl: info.licenseUrl, url: info.page },
    };
    idol.photo = photo;
    saved++;
    done.push(idol);
    if (saved % 5 === 0) await writeData(data); // por si se corta a mitad de camino
    console.log(`  ${idol.id}: ${info.license}, ${info.author}`);
  } catch (e) {
    console.warn(`  ${idol.id}: ${(e as Error).message}`);
    skipped.push(idol.id);
  }
}

await writeData(data);
console.log(`\nListo: ${saved} fotos nuevas, ${targets.length - saved - skipped.length} ya estaban al día, ${skipped.length} sin foto${skipped.length ? ` (${skipped.join(', ')})` : ''}.`);
const sheets = await contactSheets(done);
if (sheets.length) console.log(`Revisa los recortes en ${sheets.map((f) => relative(process.cwd(), f)).join(', ')}. Si una cara queda chica o cortada, ajusta photoPick { zoom, focus } y vuelve a correr pnpm photos.`);
