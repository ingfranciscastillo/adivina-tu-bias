// Lo que comparten scripts/sync.ts y scripts/photos.ts: pedidos amables a Wikimedia y el formato de idols.json.

import { readFile, writeFile } from 'node:fs/promises';
import type { Dataset } from '../src/types.ts';

export const ROOT = new URL('../', import.meta.url);
export const DATA = new URL('public/data/idols.json', ROOT);
// Wikimedia pide un contacto en el User-Agent: sin él limita a 10 pedidos por minuto; con él, a 200
const UA = 'adivina-tu-bias/0.1 (https://github.com/ingfranciscastillo) node-fetch';

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Reintenta ante 429, 5xx o una conexión cortada, esperando lo que pide Retry-After (o 5 s, 10 s, 20 s…)
export async function politeFetch(url: URL | string, accept = '*/*', init: RequestInit = {}): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, { ...init, headers: { 'User-Agent': UA, Accept: accept, ...init.headers } });
    } catch (e) {
      if (attempt >= 5) throw e;
      console.log(`    conexión cortada (${(e as Error).message}), reintento en ${5 * 2 ** (attempt - 1)} s`);
      await sleep(5000 * 2 ** (attempt - 1));
      continue;
    }
    if (res.ok) return res;
    const retryable = res.status === 429 || res.status >= 500;
    if (!retryable || attempt >= 5) throw new Error(`${res.status} ${res.statusText} en ${new URL(url).host}`);
    const wait = Number(res.headers.get('retry-after')) * 1000 || 5000 * 2 ** (attempt - 1);
    console.log(`    ${res.status}, reintento en ${Math.round(wait / 1000)} s`);
    await sleep(wait);
  }
}

export async function getJson<T>(url: URL): Promise<T> {
  return (await politeFetch(url, 'application/json')).json() as Promise<T>;
}

export type Row = Record<string, { value: string } | undefined>;

// POST para que las consultas con cientos de IDs no choquen con el largo máximo de una URL
export async function sparql(query: string): Promise<Row[]> {
  const res = await politeFetch('https://query.wikidata.org/sparql', 'application/sparql-results+json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ query }),
  });
  return ((await res.json()) as { results: { bindings: Row[] } }).results.bindings;
}

export const qid = (uri: string) => uri.slice(uri.lastIndexOf('/') + 1);

export async function readData(): Promise<Dataset> {
  return JSON.parse(await readFile(DATA, 'utf8')) as Dataset;
}

/* idols.json con un grupo o un idol por línea, como lo escribimos a mano */
const GROUP_KEYS = ['id', 'wikidata', 'name', 'gender', 'debut', 'disbanded', 'company', 'links'];
const IDOL_KEYS = ['id', 'wikidata', 'stage', 'hangul', 'birthName', 'group', 'otherGroups', 'birth', 'nationality',
  'birthCountry', 'heightCm', 'color', 'subunit', 'solo', 'links', 'photoPick', 'photo'];

function inline(v: unknown, order?: string[]): string {
  if (Array.isArray(v)) return `[${v.map((x) => inline(x)).join(', ')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = order ? [...order.filter((k) => k in o), ...Object.keys(o).filter((k) => !order.includes(k))] : Object.keys(o);
    return `{ ${keys.filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}: ${inline(o[k])}`).join(', ')} }`;
  }
  return JSON.stringify(v);
}

export async function writeData(d: Dataset): Promise<void> {
  await writeFile(DATA, `{
  "version": ${d.version},
  "notes": ${JSON.stringify(d.notes ?? '')},
  "groups": [
${d.groups.map((g) => `    ${inline(g, GROUP_KEYS)}`).join(',\n')}
  ],
  "idols": [
${d.idols.map((i) => `    ${inline(i, IDOL_KEYS)}`).join(',\n')}
  ]
}
`);
}
