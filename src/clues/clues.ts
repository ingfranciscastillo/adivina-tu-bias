// Pistas del día: qué idol toca (nunca el mismo que el del Idol del día) y qué dice cada pista.

import { dailyPool, factsOf, idolOfDay, ofDay } from '../daily/compare.ts';
import type { Strings } from '../i18n.ts';
import type { Idol, KpoppingFile } from '../types.ts';

// una pista por cada intento fallado; la última es la foto, que se aclara con los intentos que siguen
export const CLUE_COUNT = 6;
// después de la última pista quedan cuatro intentos más con la foto cada vez más clara; al décimo fallo, se pierde
export const MAX_TRIES = 10;
// tamaño del punto de la foto (la trama gruesa no deja ver la cara) según los intentos fallados después de destaparla
const PHOTO_CELLS = [34, 24, 16, 11, 7];
export const photoCell = (missesAfter: number): number => PHOTO_CELLS[Math.min(missesAfter, PHOTO_CELLS.length - 1)];

// las pistas necesitan el nombre escrito en hangul (algunos registros traen el nombre artístico en letras latinas)
// y la fecha completa de nacimiento
const HANGUL = /^[\p{Script=Hangul}\s]+$/u;
export function cluesPool(idols: Idol[], kpopping: KpoppingFile | null): Idol[] {
  return dailyPool(idols, kpopping).filter((i) => HANGUL.test(i.hangul ?? '') && /^\d{4}-\d{2}-\d{2}$/.test(i.birth ?? ''));
}

export function cluesIdol(idols: Idol[], kpopping: KpoppingFile | null, day: number): Idol {
  return ofDay(cluesPool(idols, kpopping), day, 'pistas-del-dia', idolOfDay(dailyPool(idols, kpopping), day));
}

// signo del zodíaco occidental (índice de Aries a Piscis): el día en que empieza cada uno, en orden del año
const SIGN_STARTS: [number, number][] = [[120, 10], [219, 11], [321, 0], [420, 1], [521, 2], [621, 3], [723, 4], [823, 5], [923, 6], [1023, 7], [1122, 8], [1222, 9]];
function sign(month: number, day: number): number {
  const md = month * 100 + day;
  // antes del 20 de enero sigue Capricornio, el del año anterior
  let found = 9;
  for (const [start, k] of SIGN_STARTS) if (md >= start) found = k;
  return found;
}

export interface Fact { label: string; value: string | null }
export type Clue = { kind: 'facts'; facts: Fact[] } | { kind: 'hangul'; label: string; value: string } | { kind: 'photo'; label: string };

export function cluesOf(idol: Idol, kpopping: KpoppingFile | null, T: Strings, lang: string): Clue[] {
  const D = T.daily;
  const C = T.clues;
  const facts = factsOf(idol, kpopping);
  const [, m, d] = (idol.birth ?? '').split('-').map(Number);
  const birthday = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(Date.UTC(2000, m - 1, d));
  const regionName = new Intl.DisplayNames([lang], { type: 'region' });
  return [
    { kind: 'facts', facts: [
      { label: D.columns.gender, value: facts.gender && (facts.gender === 'f' ? D.female : D.male) },
      { label: C.labels.birthday, value: birthday },
    ] },
    { kind: 'facts', facts: [
      { label: C.labels.mbti, value: idol.mbti },
      { label: C.labels.sign, value: C.signs[sign(m, d)] },
    ] },
    { kind: 'facts', facts: [
      { label: D.columns.debut, value: facts.debut === null ? null : String(facts.debut) },
      { label: D.columns.company, value: facts.company },
    ] },
    { kind: 'facts', facts: [
      { label: D.columns.nationality, value: facts.nationality && facts.nationality.map((c) => regionName.of(c) ?? c).join(', ') },
      { label: D.columns.position, value: facts.roles && (facts.roles.map((r) => D.roles[r]).join(', ') || null) },
    ] },
    { kind: 'hangul', label: C.labels.hangul, value: idol.hangul ?? '' },
    { kind: 'photo', label: C.labels.photo },
  ];
}
