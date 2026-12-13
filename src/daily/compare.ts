// Idol del día: cuál toca hoy y cómo se compara un intento con él, casilla por casilla.
// Todo sale de la fecha: todos ven el mismo idol sin servidor.

import { hash } from '../halftone.ts';
import type { Idol, KpoppingFile } from '../types.ts';

// el idol cambia a medianoche de Corea
const KST_MS = 9 * 3600 * 1000;
const DAY_MS = 86400 * 1000;
// el N.º 1 es el 13 de diciembre de 2026
const FIRST_DAY = Date.UTC(2026, 11, 13) / DAY_MS;
// entran los más queridos en Kpopping: con 1.900 idols nadie adivinaría
const POOL_SIZE = 300;

export const dayNumber = (now = Date.now()): number => Math.floor((now + KST_MS) / DAY_MS);
export const puzzleNumber = (day: number): number => day - FIRST_DAY + 1;
// cuándo empieza el día siguiente, en hora local del navegador
export const nextReset = (day: number): number => (day + 1) * DAY_MS - KST_MS;

export type Verdict = 'hit' | 'near' | 'miss' | 'unknown';
export type Arrow = 'up' | 'down' | null;
export interface Cell { verdict: Verdict; arrow: Arrow }

export const COLUMNS = ['group', 'gender', 'debut', 'company', 'nationality', 'birth', 'height', 'position'] as const;
export type Column = (typeof COLUMNS)[number];

export const ROLES = ['leader', 'vocal', 'rap', 'dance', 'visual'] as const;
export type Role = (typeof ROLES)[number];

// lo que se compara de cada idol; null = no lo sabemos
export interface Facts {
  group: string | null;
  // grupo actual, otros grupos de hoy y grupos de los que salió
  groups: string[];
  gender: 'f' | 'm' | null;
  debut: number | null;
  company: string | null;
  nationality: string[] | null;
  birth: number | null;
  height: number | null;
  roles: Role[] | null;
}

const GENERATION_STARTS = [2003, 2012, 2018, 2023];
const generation = (year: number) => GENERATION_STARTS.filter((y) => year >= y).length;

const year = (d: string | null | undefined) => (d && /^\d{4}/.test(d) ? Number(d.slice(0, 4)) : null);
const normCompany = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export function factsOf(idol: Idol, kpopping: KpoppingFile | null): Facts {
  const kp = kpopping?.idols[idol.wikidata ?? idol.id];
  const roles = idol.positions?.map((p) => p.role);
  return {
    group: idol.group,
    groups: [idol.group, ...(idol.otherGroups ?? []), ...(idol.pastGroups ?? [])].filter((g): g is string => !!g),
    gender: idol.gender,
    // su propio debut (Chuu en LOONA, IU como solista); si no, el de su grupo
    debut: year(kp?.debut) ?? year(idol.groupInfo?.debut),
    // la de Kpopping está al día (Wikidata a veces tiene la de antes o la distribuidora, como Kakao M); si no, la del grupo
    company: kp?.company ?? idol.groupInfo?.company ?? null,
    nationality: idol.nationality?.length ? idol.nationality : null,
    birth: year(idol.birth),
    height: idol.heightCm,
    roles: roles ? ROLES.filter((r) => roles.some((x) => x.includes(r === 'dance' ? 'danc' : r))) : null,
  };
}

const sameSet = <T>(a: T[], b: T[]) => a.length === b.length && a.every((x) => b.includes(x));
const overlap = <T>(a: T[], b: T[]) => a.some((x) => b.includes(x));

// número: verde si es igual, amarillo si está cerca; si no, rojo con la flecha hacia el de hoy
function numeric(guess: number | null, answer: number | null, near: (g: number, a: number) => boolean): Cell {
  if (guess === null || answer === null) return { verdict: 'unknown', arrow: null };
  if (guess === answer) return { verdict: 'hit', arrow: null };
  return { verdict: near(guess, answer) ? 'near' : 'miss', arrow: answer > guess ? 'up' : 'down' };
}

function sets<T>(guess: T[] | null, answer: T[] | null): Cell {
  if (guess === null || answer === null) return { verdict: 'unknown', arrow: null };
  if (sameSet(guess, answer)) return { verdict: 'hit', arrow: null };
  return { verdict: overlap(guess, answer) ? 'near' : 'miss', arrow: null };
}

export function compare(guess: Facts, answer: Facts): Record<Column, Cell> {
  const plain = <T>(g: T | null, a: T | null): Cell =>
    g === null || a === null ? { verdict: 'unknown', arrow: null } : { verdict: g === a ? 'hit' : 'miss', arrow: null };
  return {
    // amarillo: estuvieron o están en un mismo grupo (Chuu y las de LOONA)
    group: guess.group === answer.group ? { verdict: 'hit', arrow: null }
      : { verdict: overlap(guess.groups, answer.groups) ? 'near' : 'miss', arrow: null },
    gender: plain(guess.gender, answer.gender),
    // amarillo: misma generación
    debut: numeric(guess.debut, answer.debut, (g, a) => generation(g) === generation(a)),
    company: plain(guess.company && normCompany(guess.company), answer.company && normCompany(answer.company)),
    nationality: sets(guess.nationality, answer.nationality),
    birth: numeric(guess.birth, answer.birth, (g, a) => Math.abs(g - a) <= 1),
    height: numeric(guess.height, answer.height, (g, a) => Math.abs(g - a) <= 3),
    position: sets(guess.roles, answer.roles),
  };
}

// los candidatos a idol del día: los más queridos que tienen foto y los datos básicos
export function dailyPool(idols: Idol[], kpopping: KpoppingFile | null): Idol[] {
  const bias = (i: Idol) => kpopping?.idols[i.wikidata ?? i.id]?.bias ?? 0;
  return idols
    .filter((i) => i.photo && i.gender && i.birth && factsOf(i, kpopping).debut !== null)
    .sort((a, b) => bias(b) - bias(a) || a.id.localeCompare(b.id))
    .slice(0, POOL_SIZE)
    .sort((a, b) => a.id.localeCompare(b.id));
}

// generador con semilla: la misma secuencia en todos los navegadores
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// el pozo se baraja una vez con una semilla fija y cada día toma el siguiente: no se repite hasta recorrerlo entero.
// Cada juego tiene su semilla; avoid: el idol que ya tocó hoy en otro juego, para que no sea el mismo
export function ofDay(pool: Idol[], day: number, seed: string, avoid?: Idol): Idol {
  const order = pool.slice();
  const rand = mulberry32(hash(seed));
  for (let k = order.length - 1; k > 0; k--) {
    const j = Math.floor(rand() * (k + 1));
    [order[k], order[j]] = [order[j], order[k]];
  }
  const at = (n: number) => order[((n % order.length) + order.length) % order.length];
  const n = puzzleNumber(day) - 1;
  return at(n).id === avoid?.id ? at(n + 1) : at(n);
}

export const idolOfDay = (pool: Idol[], day: number): Idol => ofDay(pool, day, 'idol-del-dia');
