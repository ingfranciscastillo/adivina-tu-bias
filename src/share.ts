// Imagen para compartir el resultado: la photocard del bias adivinado sobre el escritorio rojo,
// cuántas preguntas tardó y la dirección del juego. 1080 × 1350 (4:5), sirve para feed, chats e historias.

import { renderPortrait } from './halftone.ts';
import type { Idol } from './types.ts';
import { detectLang, langPath, type Strings } from './i18n.ts';

const W = 1080;
const H = 1350;
const DESK = '#D7263D';
const INK = '#1A1A1A';
const TAPE = '#FFE14D';
const DISPLAY = '"Hubot Sans Variable", system-ui, sans-serif';
const TEXT = '"Mona Sans Variable", system-ui, sans-serif';
const HAND = '"Patrick Hand", cursive';

// el link lleva a la página del idioma en que se jugó, así la vista previa sale en ese idioma
export const gameUrl = (): string => new URL(langPath(detectLang()), location.origin).href;

export const shareText = (idol: Idol, n: number, T: Strings): string => T.shareText(idol.stage, n, gameUrl());

type Ctx = CanvasRenderingContext2D;

// achica la letra hasta que el texto quepa en el ancho dado
function fit(c: Ctx, text: string, font: (px: number) => string, px: number, max: number): number {
  c.font = font(px);
  while (px > 16 && c.measureText(text).width > max) c.font = font(--px);
  return px;
}

function rotated(c: Ctx, x: number, y: number, deg: number, draw: () => void): void {
  c.save();
  c.translate(x, y);
  c.rotate((deg * Math.PI) / 180);
  draw();
  c.restore();
}

export async function shareImage(idol: Idol, n: number, T: Strings): Promise<File> {
  await Promise.all([`900 96px ${DISPLAY}`, `400 44px ${HAND}`, `700 30px ${TEXT}`].map((f) => document.fonts.load(f)));
  const portrait = document.createElement('canvas');
  portrait.width = 600;
  portrait.height = 927;
  await renderPortrait(portrait, idol, { cell: 11 });

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d');
  if (!c) throw new Error('Canvas 2D no disponible');
  c.fontStretch = 'semi-expanded';

  // escritorio rojo con puntitos, como el fondo del juego
  c.fillStyle = DESK;
  c.fillRect(0, 0, W, H);
  c.fillStyle = 'rgba(0, 0, 0, .1)';
  for (let y = 11; y < H; y += 22) for (let x = 11; x < W; x += 22) {
    c.beginPath();
    c.arc(x, y, 2.2, 0, Math.PI * 2);
    c.fill();
  }

  // título en una tira amarilla
  rotated(c, W / 2, 170, -2, () => {
    c.fillStyle = TAPE;
    c.beginPath();
    c.moveTo(-470, -112); c.lineTo(462, -122); c.lineTo(474, 114); c.lineTo(-466, 120);
    c.closePath();
    c.fill();
    c.fillStyle = INK;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    const [top, bottom] = T.shareTitle;
    const px = Math.min(fit(c, top, (s) => `900 ${s}px ${DISPLAY}`, 96, 860), fit(c, bottom, (s) => `900 ${s}px ${DISPLAY}`, 96, 860));
    c.font = `900 ${px}px ${DISPLAY}`;
    c.fillText(top, 0, -44);
    c.fillText(bottom, 0, 48);
  });

  // la photocard, igual que la del juego al revelar
  const cw = 440;
  const ch = Math.round((cw * portrait.height) / portrait.width);
  rotated(c, W / 2, 330 + ch / 2, 3, () => {
    c.fillStyle = 'rgba(0, 0, 0, .28)';
    c.beginPath();
    c.roundRect(-cw / 2 - 16 + 8, -ch / 2 - 16 + 14, cw + 32, ch + 32, 24);
    c.fill();
    c.fillStyle = '#fff';
    c.beginPath();
    c.roundRect(-cw / 2 - 16, -ch / 2 - 16, cw + 32, ch + 32, 24);
    c.fill();
    c.save();
    c.beginPath();
    c.roundRect(-cw / 2, -ch / 2, cw, ch, 12);
    c.clip();
    c.drawImage(portrait, -cw / 2, -ch / 2, cw, ch);
    c.restore();
    // etiqueta con el nombre, escrita a mano
    const px = fit(c, idol.stage, (s) => `400 ${s}px ${HAND}`, 46, cw - 70);
    const tw = c.measureText(idol.stage).width;
    c.fillStyle = '#fff';
    c.fillRect(-cw / 2 + 18, ch / 2 - px - 46, tw + 32, px + 22);
    c.fillStyle = INK;
    c.textBaseline = 'middle';
    c.fillText(idol.stage, -cw / 2 + 34, ch / 2 - px / 2 - 35);
  });

  // resultado y dirección del juego
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  const result = T.shareIn(n);
  c.font = `900 78px ${DISPLAY}`;
  c.fillStyle = INK;
  c.fillText(result, W / 2 + 4, 1128 + 6);
  c.fillStyle = '#fff';
  c.fillText(result, W / 2, 1128);
  c.font = `400 44px ${HAND}`;
  c.fillText(T.shareTry, W / 2, 1200);
  const url = gameUrl().replace(/^https?:\/\//, '').replace(/\/$/, '');
  fit(c, url, (s) => `700 ${s}px ${TEXT}`, 34, W - 120);
  c.fillText(url, W / 2, 1250);

  // crédito de la foto, como piden las licencias CC
  const credit = idol.photo?.credit;
  if (credit) {
    const line = T.sharePhoto(credit.author, credit.license);
    fit(c, line, (s) => `500 ${s}px ${TEXT}`, 20, W - 80);
    c.fillStyle = 'rgba(255, 255, 255, .8)';
    c.fillText(line, W / 2, H - 34);
  }

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('No se pudo crear la imagen');
  const slug = idol.stage.normalize('NFD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'bias';
  return new File([blob], `adivina-tu-bias-${slug}.png`, { type: 'image/png' });
}
