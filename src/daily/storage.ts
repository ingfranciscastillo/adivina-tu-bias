// Lo que los juegos diarios guardan en el navegador: la partida de hoy y la racha.

import { nextReset } from './compare.ts';

export interface Stats { streak: number; best: number; lastWin: number | null; wins: number }

export function readJson<V>(key: string): V | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as V) : null;
  } catch {
    return null;
  }
}

export function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* sin almacenamiento: la partida vale solo para esta visita */ }
}

// suma el acierto de hoy a la racha (una sola vez por día) y la devuelve
export function recordWin(key: string, day: number): Stats {
  const stats = readJson<Stats>(key) ?? { streak: 0, best: 0, lastWin: null, wins: 0 };
  if (stats.lastWin !== day) {
    stats.streak = stats.lastWin === day - 1 ? stats.streak + 1 : 1;
    stats.best = Math.max(stats.best, stats.streak);
    stats.lastWin = day;
    stats.wins++;
    writeJson(key, stats);
  }
  return stats;
}

// se acabaron los intentos: la racha vuelve a cero (salvo que hoy ya se haya ganado)
export function recordLoss(key: string, day: number): Stats {
  const stats = readJson<Stats>(key) ?? { streak: 0, best: 0, lastWin: null, wins: 0 };
  if (stats.lastWin !== day) stats.streak = 0;
  writeJson(key, stats);
  return stats;
}

// cuenta regresiva al próximo día en el elemento; al llegar a cero, la página carga el nuevo
export function startCountdown(el: HTMLElement, day: number): void {
  const two = (n: number) => String(n).padStart(2, '0');
  const tick = () => {
    const left = nextReset(day) - Date.now();
    if (left <= 0) {
      location.reload();
      return;
    }
    const s = Math.floor(left / 1000);
    el.textContent = `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
  };
  tick();
  window.setInterval(tick, 1000);
}

// comparte con el menú del teléfono; en computadora, lo copia
export async function shareText(text: string, status: HTMLElement, copied: string): Promise<void> {
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ text });
      return;
    }
    await navigator.clipboard.writeText(text);
    status.textContent = copied;
  } catch (e) {
    if ((e as Error).name !== 'AbortError') status.textContent = text;
  }
}
