// Retrato en halftone: dibuja la fuente (foto o silueta) en gris y la convierte
// en una trama de puntos de tinta sobre el color representativo del idol.
// El dibujo pesa (miles de puntos por carta): se hace en un worker para que la página no se trabe.

import { paintPortrait, type PortraitRequest } from './portrait.ts';
import type { Idol } from './types.ts';

export function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// para los idols sin color propio: uno fijo por idol, de la misma familia que los de TWICE
const PASTELS = ['#F7B27A', '#8FD3F5', '#B5DB6E', '#FF9FC2', '#C3A3EC', '#9DE6CC', '#FF8A8A', '#86AEF2', '#FFE08A', '#F4A6B8', '#A9C8FF', '#FFC59E'];

type Reply = { id: number; bmp?: ImageBitmap; error?: string };

let worker: Worker | null | undefined;
let nextId = 0;
const waiting = new Map<number, (r: Reply) => void>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || !('transferToImageBitmap' in OffscreenCanvas.prototype)) return null;
  try {
    worker = new Worker(new URL('./halftone.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (e: MessageEvent<Reply>) => {
      waiting.get(e.data.id)?.(e.data);
      waiting.delete(e.data.id);
    };
  } catch {
    worker = null;
  }
  return worker;
}

function inWorker(w: Worker, W: number, H: number, req: PortraitRequest): Promise<ImageBitmap> {
  return new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, (r) => (r.bmp ? resolve(r.bmp) : reject(new Error(r.error))));
    w.postMessage({ id, W, H, req });
  });
}

export async function renderPortrait(canvas: HTMLCanvasElement, idol: Idol, { cell }: { cell?: number } = {}): Promise<void> {
  const W = canvas.width;
  const H = canvas.height;
  const req: PortraitRequest = {
    photoUrl: idol.photo?.file ? new URL(`${import.meta.env.BASE_URL}${idol.photo.file}`, location.href).href : null,
    seed: hash(idol.id),
    paper: idol.color ?? PASTELS[hash(idol.id) % PASTELS.length],
    cell: cell ?? Math.max(5, Math.round(W / 30)),
  };
  const out = canvas.getContext('2d');
  if (!out) return;
  const w = getWorker();
  if (w) {
    try {
      const bmp = await inWorker(w, W, H, req);
      out.drawImage(bmp, 0, 0);
      bmp.close();
      return;
    } catch {
      // un navegador con OffscreenCanvas sin 2D: desde ahora se dibuja en la página
      worker = null;
    }
  }
  out.drawImage(await paintPortrait(W, H, req), 0, 0);
}
