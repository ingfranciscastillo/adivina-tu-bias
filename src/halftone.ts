// Retrato en halftone: dibuja la fuente (foto o silueta) en gris y la convierte
// en una trama de puntos de tinta sobre el color representativo del idol.

import type { Idol } from './types.ts';

type Ctx = CanvasRenderingContext2D;

export function hash(s: string): number {
  let h = 2166136261;
  for (const c of s) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function context(canvas: HTMLCanvasElement, opts?: CanvasRenderingContext2DSettings): Ctx {
  const c = canvas.getContext('2d', opts);
  if (!c) throw new Error('Canvas 2D no disponible');
  return c;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}

function drawCover(c: Ctx, img: HTMLImageElement, W: number, H: number): void {
  const s = Math.max(W / img.width, H / img.height);
  const w = img.width * s;
  const h = img.height * s;
  c.filter = 'grayscale(1)';
  c.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  c.filter = 'none';
}

function roundRect(c: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}

function drawSilhouette(c: Ctx, W: number, H: number, seed: number): void {
  const style = (['long', 'bob', 'tied'] as const)[seed % 3];
  const cx = W * (0.5 + (((seed >> 3) % 7) - 3) * 0.012);
  const hy = H * 0.4;
  const r = W * 0.23;
  c.fillStyle = '#fff';
  c.fillRect(0, 0, W, H);

  c.fillStyle = '#202020';
  if (style === 'long') roundRect(c, cx - r * 1.32, hy - r * 1.15, r * 2.64, H * 0.5, r * 1.1);
  if (style === 'bob') roundRect(c, cx - r * 1.28, hy - r * 1.18, r * 2.56, r * 2.35, r);
  if (style === 'tied') {
    c.beginPath();
    c.arc(cx + r * 0.25, hy - r * 1.28, r * 0.5, 0, Math.PI * 2);
    c.fill();
  }

  const body = c.createLinearGradient(0, hy + r, 0, H);
  body.addColorStop(0, '#707070');
  body.addColorStop(1, '#383838');
  c.fillStyle = body;
  c.beginPath();
  c.moveTo(0, H);
  c.bezierCurveTo(W * 0.04, hy + r * 2.2, cx - r * 1.2, hy + r * 1.75, cx, hy + r * 1.75);
  c.bezierCurveTo(cx + r * 1.2, hy + r * 1.75, W * 0.96, hy + r * 2.2, W, H);
  c.closePath();
  c.fill();

  c.fillStyle = '#a4a4a4';
  c.fillRect(cx - r * 0.32, hy + r * 0.6, r * 0.64, r * 1.25);

  const face = c.createRadialGradient(cx - r * 0.35, hy - r * 0.45, r * 0.1, cx, hy, r * 1.2);
  face.addColorStop(0, '#ffffff');
  face.addColorStop(1, '#c4c4c4');
  c.fillStyle = face;
  c.beginPath();
  c.ellipse(cx, hy, r * 0.9, r * 1.08, 0, 0, Math.PI * 2);
  c.fill();

  c.fillStyle = '#1c1c1c';
  c.beginPath();
  if (style === 'bob') {
    c.ellipse(cx, hy - r * 0.55, r * 1.02, r * 0.62, 0, Math.PI, 0);
    c.lineTo(cx + r, hy - r * 0.3);
    c.lineTo(cx - r, hy - r * 0.3);
  } else {
    c.ellipse(cx, hy - r * 0.5, r, r * 0.66, 0, Math.PI, 0);
    c.quadraticCurveTo(cx + r * 0.2, hy - r * 0.75, cx - r * 0.95, hy - r * 0.1);
  }
  c.closePath();
  c.fill();

  if (style === 'long') {
    c.fillStyle = '#202020';
    roundRect(c, cx - r * 1.3, hy - r * 0.3, r * 0.42, r * 2.6, r * 0.2);
    roundRect(c, cx + r * 0.88, hy - r * 0.3, r * 0.42, r * 2.6, r * 0.2);
  }
}

interface HalftoneOptions {
  cell: number;
  paper: string;
  ink: string;
  angle?: number;
  // fotos: la foto se imprime entera sobre el color (multiplicar, como un duotono) y los puntos
  // solo refuerzan las sombras. Los tonos se estiran entre los percentiles 3 y 97 para que un
  // fondo de escenario oscuro no se vuelva tinta sólida.
  photo?: boolean;
}

export function halftone(dst: HTMLCanvasElement, src: HTMLCanvasElement, { cell, paper, ink, angle = 0.38, photo = false }: HalftoneOptions): void {
  const W = dst.width;
  const H = dst.height;
  const ctx = context(dst);
  const sw = Math.max(2, Math.round((W / cell) * 2));
  const sh = Math.max(2, Math.round((H / cell) * 2));
  const sm = document.createElement('canvas');
  sm.width = sw;
  sm.height = sh;
  const sc = context(sm, { willReadFrequently: true });
  sc.drawImage(src, 0, 0, sw, sh);
  const px = sc.getImageData(0, 0, sw, sh).data;
  const L = new Float32Array(sw * sh);
  for (let i = 0; i < L.length; i++) {
    L[i] = (0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2]) / 255;
  }
  let lo = 0;
  let hi = 1;
  if (photo) {
    const sorted = Float32Array.from(L).sort();
    lo = sorted[Math.floor(sorted.length * 0.03)];
    hi = Math.max(lo + 0.1, sorted[Math.floor(sorted.length * 0.97)]);
  }
  const gamma = photo ? 0.8 : 1;
  const maxDot = photo ? 0.5 : 0.62;
  const lum = (x: number, y: number): number => {
    const ix = Math.min(sw - 1, Math.max(0, Math.floor((x / W) * sw)));
    const iy = Math.min(sh - 1, Math.max(0, Math.floor((y / H) * sh)));
    const v = Math.min(1, Math.max(0, (L[iy * sw + ix] - lo) / (hi - lo)));
    return v ** gamma;
  };

  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);

  if (photo) {
    // la foto a resolución completa, con los mismos tonos estirados, multiplicada sobre el color
    const full = context(src, { willReadFrequently: true }).getImageData(0, 0, W, H);
    const d = full.data;
    for (let i = 0; i < d.length; i += 4) {
      const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
      const v = Math.min(1, Math.max(0, (l - lo) / (hi - lo))) ** 0.85;
      // nunca más oscuro que un gris medio-oscuro: el negro lo ponen los puntos
      const g = Math.round((0.28 + 0.72 * v) * 255);
      d[i] = d[i + 1] = d[i + 2] = g;
    }
    const layer = document.createElement('canvas');
    layer.width = W;
    layer.height = H;
    context(layer).putImageData(full, 0, 0);
    ctx.globalCompositeOperation = 'multiply';
    ctx.drawImage(layer, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }

  ctx.fillStyle = ink;
  ctx.globalAlpha = photo ? 0.9 : 1;
  ctx.beginPath();
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const n = Math.ceil(Math.hypot(W, H) / cell / 2) + 1;
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const x = W / 2 + (i * cos - j * sin) * cell;
      const y = H / 2 + (i * sin + j * cos) * cell;
      if (x < -cell || y < -cell || x > W + cell || y > H + cell) continue;
      let dark = 1 - lum(x, y);
      // con foto, los puntos solo aparecen en las sombras
      if (photo) dark = (dark - 0.35) / 0.65;
      if (dark < 0.05) continue;
      const r = Math.sqrt(dark) * cell * maxDot;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
  }
  ctx.fill();
  ctx.globalAlpha = 1;
}

// para los idols sin color propio: uno fijo por idol, de la misma familia que los de TWICE
const PASTELS = ['#F7B27A', '#8FD3F5', '#B5DB6E', '#FF9FC2', '#C3A3EC', '#9DE6CC', '#FF8A8A', '#86AEF2', '#FFE08A', '#F4A6B8', '#A9C8FF', '#FFC59E'];

export async function renderPortrait(canvas: HTMLCanvasElement, idol: Idol, { cell }: { cell?: number } = {}): Promise<void> {
  const W = canvas.width;
  const H = canvas.height;
  const src = document.createElement('canvas');
  src.width = W;
  src.height = H;
  const s = context(src);
  let fromPhoto = false;
  if (idol.photo?.file) {
    try {
      const img = await loadImage(`${import.meta.env.BASE_URL}${idol.photo.file}`);
      s.fillStyle = '#fff';
      s.fillRect(0, 0, W, H);
      drawCover(s, img, W, H);
      fromPhoto = true;
    } catch {
      fromPhoto = false;
    }
  }
  if (!fromPhoto) drawSilhouette(s, W, H, hash(idol.id));
  halftone(canvas, src, { cell: cell ?? Math.max(5, Math.round(W / 30)), paper: idol.color ?? PASTELS[hash(idol.id) % PASTELS.length], ink: '#1A1A1A', photo: fromPhoto });
}
