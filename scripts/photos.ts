// Trae por lotes las fotos de todos los idols desde Wikidata y Wikimedia Commons.
//
//   pnpm photos              solo idols sin foto o cuya foto cambió en Wikidata
//   pnpm photos --force      vuelve a descargar todas
//   pnpm photos --only=momo,sana
//
// 1. Busca el ID de Wikidata de cada idol que no lo tenga: miembros del grupo con la misma fecha de nacimiento.
// 2. Pide la imagen principal (P18) de todos los idols en una sola consulta SPARQL.
// 3. Pide licencia, autor y miniatura a Commons, de 50 en 50 archivos.
// 4. Descarta lo que no tenga licencia libre, recorta al formato de photocard buscando la cara,
//    lo pasa a gris (el halftone solo usa la luminosidad) y lo guarda en public/photos/<id>.webp.
// 5. Escribe photo { file, source, credit } en public/data/idols.json y arma .cache/photos/photos-sheet.png
//    para revisar todos los recortes de un vistazo. Los casos raros se corrigen con photoPick en el JSON.

import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type { Dataset, Group, IdolRecord, Photo, PhotoPick } from '../src/types.ts';

const ROOT = new URL('../', import.meta.url);
const DATA = new URL('public/data/idols.json', ROOT);
const PHOTOS = new URL('public/photos/', ROOT);
const UA = 'adivina-tu-bias/0.1 (photo sync script)';
const WIDTH = 480;
const HEIGHT = Math.round(WIDTH * (340 / 220)); // mismo formato que las photocards
const FREE = /^(CC0|Public domain|PD[- ]|CC BY(-SA)? \d(\.\d)?|KOGL Type 1)/i;

const args = process.argv.slice(2);
const force = args.includes('--force');
const only = args.find((a) => a.startsWith('--only='))?.slice(7).split(',');

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function getJson<T>(url: URL): Promise<T> {
  return (await politeFetch(url, 'application/json')).json() as Promise<T>;
}

// Reintenta ante 429 o 5xx, esperando lo que pide Retry-After (o 5 s, 10 s, 20 s…)
async function politeFetch(url: URL | string, accept = '*/*'): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: accept } });
    if (res.ok) return res;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= 5) throw new Error(`${res.status} ${res.statusText} en ${new URL(url).host}`);
    const wait = Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** (attempt - 1);
    console.log(`    ${res.status}, reintento en ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
}

interface SparqlResult {
  results: { bindings: Record<string, { value: string } | undefined>[] };
}

async function sparql(query: string): Promise<SparqlResult['results']['bindings']> {
  const url = new URL('https://query.wikidata.org/sparql');
  url.searchParams.set('query', query);
  url.searchParams.set('format', 'json');
  return (await getJson<SparqlResult>(url)).results.bindings;
}

const qid = (uri: string) => uri.slice(uri.lastIndexOf('/') + 1);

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
  await sleep(1000); // sin prisa con los servidores de Wikimedia
  return buf;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

async function savePhoto(info: FileInfo, id: string, pick: PhotoPick = {}): Promise<string> {
  // normaliza la orientación EXIF antes de medir
  const input = await sharp(await original(info)).rotate().toBuffer();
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

// hoja de contactos para revisar todos los recortes de un vistazo
async function contactSheet(idols: IdolRecord[]): Promise<string | null> {
  const withPhoto = idols.filter((i) => i.photo);
  if (!withPhoto.length) return null;
  const tw = 150;
  const th = Math.round(tw * (HEIGHT / WIDTH));
  const cols = Math.min(8, withPhoto.length);
  const rows = Math.ceil(withPhoto.length / cols);
  const tiles = await Promise.all(withPhoto.map(async (idol, n) => {
    const label = Buffer.from(`<svg width="${tw}" height="22"><rect width="100%" height="100%" fill="#fff"/>
      <text x="6" y="16" font-family="sans-serif" font-size="13" fill="#000">${idol.id}</text></svg>`);
    const tile = await sharp(fileURLToPath(new URL(idol.photo!.file, new URL('public/', ROOT))))
      .resize(tw, th).composite([{ input: label, gravity: 'south' }]).toBuffer();
    return { input: tile, left: (n % cols) * tw, top: Math.floor(n / cols) * th };
  }));
  const out = fileURLToPath(new URL('photos-sheet.png', CACHE));
  await sharp({ create: { width: cols * tw, height: rows * th, channels: 3, background: '#fff' } })
    .composite(tiles).png().toFile(out);
  return out;
}

/* 5. JSON con un idol por línea, como lo escribimos a mano */
const GROUP_KEYS = ['id', 'wikidata', 'name', 'gender', 'debut', 'company', 'source'];
const IDOL_KEYS = ['id', 'wikidata', 'stage', 'hangul', 'birthName', 'group', 'birth', 'nationality', 'birthCountry',
  'positions', 'heightCm', 'color', 'subunit', 'solo', 'photoPick', 'photo'];

function inline(v: unknown, order?: string[]): string {
  if (Array.isArray(v)) return `[${v.map((x) => inline(x)).join(', ')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = order ? [...order.filter((k) => k in o), ...Object.keys(o).filter((k) => !order.includes(k))] : Object.keys(o);
    return `{ ${keys.filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}: ${inline(o[k])}`).join(', ')} }`;
  }
  return JSON.stringify(v);
}

function format(d: Dataset): string {
  return `{
  "version": ${d.version},
  "notes": ${JSON.stringify(d.notes ?? '')},
  "groups": [
${d.groups.map((g) => `    ${inline(g, GROUP_KEYS)}`).join(',\n')}
  ],
  "idols": [
${d.idols.map((i) => `    ${inline(i, IDOL_KEYS)}`).join(',\n')}
  ]
}
`;
}

/* ---------- */

const data = JSON.parse(await readFile(DATA, 'utf8')) as Dataset;
await mkdir(PHOTOS, { recursive: true });
await mkdir(CACHE, { recursive: true });
const targets = data.idols.filter((i) => !only || only.includes(i.id));

console.log('1/4 IDs de Wikidata');
await resolveIds(data.groups, targets);

console.log('2/4 Imágenes en Wikidata');
const images = await wikidataImages(targets);

const chosen = new Map<string, string>();
for (const idol of targets) {
  const options = idol.wikidata ? images.get(idol.wikidata) ?? [] : [];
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
    console.log(`  ${idol.id}: ${info.license}, ${info.author}`);
  } catch (e) {
    console.warn(`  ${idol.id}: ${(e as Error).message}`);
    skipped.push(idol.id);
  }
}

await writeFile(DATA, format(data));
console.log(`\nListo: ${saved} fotos nuevas, ${targets.length - saved - skipped.length} ya estaban al día, ${skipped.length} sin foto${skipped.length ? ` (${skipped.join(', ')})` : ''}.`);
const sheet = await contactSheet(data.idols);
if (sheet) console.log(`Revisa los recortes en ${relative(process.cwd(), sheet)}. Si una cara queda chica o cortada, ajusta photoPick { zoom, focus } y vuelve a correr pnpm photos.`);
