/// <reference lib="dom" />
// Vistas previas de enlaces (Open Graph, 1200×630), una por idioma y por página, con una captura real del juego.
// Necesita el servidor de desarrollo abierto (pnpm dev).
//   pnpm og
// Deja public/og.png (español), og-en.png y og-pt.png; y las del Idol del día: og-diario.png, og-daily-en.png
// y og-diario-pt.png; y las de Pistas del día: og-pistas.png, og-clues-en.png y og-pistas-pt.png.
import { readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { chromium, type Browser, type Page } from 'playwright';
import { STRINGS, cluesPath, dailyPath, langPath, type Lang } from '../src/i18n.ts';

const URL_BASE = process.env.OG_URL ?? 'http://localhost:5173';
const OUT = new URL('../public/', import.meta.url).pathname;
const LANGS: Lang[] = ['es', 'en', 'pt'];
interface Preview {
  file: Record<Lang, string>;
  path: (lang: Lang) => string;
  title: (lang: Lang) => string;
  note: (lang: Lang) => string;
  // deja la página lista para la captura
  ready: (page: Page) => Promise<void>;
}
const PREVIEWS: Preview[] = [
  {
    file: { es: 'og.png', en: 'og-en.png', pt: 'og-pt.png' },
    path: langPath,
    title: (l) => STRINGS[l].ogTitle,
    note: (l) => STRINGS[l].ogNote,
    // las cartas de la portada van girando: las pausa como cuando el binder tiene el foco, y espera que termine la que gira
    ready: async (page) => {
      await page.evaluate(() => document.querySelector('.binder-wrap')?.dispatchEvent(new FocusEvent('focusin')));
      await sleep(1500);
    },
  },
  {
    file: { es: 'og-diario.png', en: 'og-daily-en.png', pt: 'og-diario-pt.png' },
    path: dailyPath,
    title: (l) => STRINGS[l].daily.ogTitle,
    note: (l) => STRINGS[l].daily.intro,
    // un par de intentos, para que se vean las casillas de colores
    ready: async (page) => {
      for (const q of ['karina aespa', 'jungkook', 'lisa blackpink']) {
        await page.fill('#who', q);
        await sleep(300);
        await page.click('#who-list [role="option"]');
        await sleep(400);
      }
      await sleep(2000);
      await page.evaluate(() => window.scrollTo(0, 0));
    },
  },
  {
    file: { es: 'og-pistas.png', en: 'og-clues-en.png', pt: 'og-pistas-pt.png' },
    path: cluesPath,
    title: (l) => STRINGS[l].clues.ogTitle,
    note: (l) => STRINGS[l].clues.start,
    // tres intentos fallados: se ven cuatro pistas, sin el hangul ni la foto
    ready: async (page) => {
      for (const q of ['karina aespa', 'jungkook', 'lisa blackpink']) {
        await page.fill('#who', q);
        await sleep(300);
        await page.click('#who-list [role="option"]');
        await sleep(500);
      }
      await sleep(1500);
      await page.evaluate(() => window.scrollTo(0, 0));
    },
  },
];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// el Chromium que Playwright ya tiene bajado; si no hay, el que trae la versión instalada
async function browser(): Promise<Browser> {
  const dir = `${homedir()}/.cache/ms-playwright`;
  const found = (await readdir(dir).catch(() => [] as string[])).filter((d) => /^chromium-\d+$/.test(d)).sort().pop();
  return chromium.launch(found ? { executablePath: `${dir}/${found}/chrome-linux64/chrome` } : {});
}

const b = await browser();
try {
  const css = await readFile(new URL('../src/styles.css', import.meta.url), 'utf8');
  // las mismas fuentes del juego, servidas por Vite
  const fonts = ['@fontsource-variable/hubot-sans/standard.css', '@fontsource-variable/mona-sans/standard.css',
    '@fontsource/patrick-hand/latin-400.css'].map((f) => `<link rel="stylesheet" href="/node_modules/${f}">`).join('');
  for (const preview of PREVIEWS) for (const lang of LANGS) {
    // la página en ese idioma, como la ve alguien en escritorio, en un navegador sin partidas guardadas
    const shotCtx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const shotPage = await shotCtx.newPage();
    await shotPage.goto(URL_BASE + preview.path(lang));
    await shotPage.waitForLoadState('networkidle');
    await sleep(2500);
    await preview.ready(shotPage);
    const portada = `data:image/png;base64,${(await shotPage.screenshot()).toString('base64')}`;
    await shotCtx.close();

    const ctx = await b.newContext({ viewport: { width: 1200, height: 630 } });
    const page = await ctx.newPage();
    await page.goto(URL_BASE + preview.path(lang));
    await page.setContent(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><base href="${URL_BASE}/">${fonts}<style>${css}
      html, body { margin: 0; overflow: hidden; }
      body.card { display: block; position: relative; width: 100vw; max-width: none; height: 100vh; min-height: 0; padding: 0;
        background: radial-gradient(rgba(255,255,255,.13) 1.6px, transparent 1.7px) 0 0 / 22px 22px, var(--desk); }
      .browser { position: absolute; border-radius: 14px; border: 4px solid var(--ink); background: #fff; overflow: hidden; box-shadow: 0 14px 0 -4px rgba(0,0,0,.3); }
      .browser i { display: block; height: 26px; background: #fff; border-bottom: 3px solid var(--ink); }
      .browser img { display: block; width: 100%; }
      /* título y nota en columna, centrados en alto: un título largo empuja la nota hacia abajo */
      .left { position: absolute; left: 56px; top: 50%; width: 430px; display: flex; flex-direction: column; gap: 26px; transform: translateY(-50%); }
      .note { margin: 0 0 0 10px; color: #fff; font: 400 30px/1.15 var(--f-hand); transform: rotate(-2deg); }
    </style></head><body class="card">
      <div class="left">
        <div class="strip"><h1 style="font-size:${preview.title(lang).length > 30 ? 52 : 64}px">${preview.title(lang)}</h1></div>
        <p class="note">${preview.note(lang)}</p>
      </div>
      <div class="browser" style="width:640px; left:520px; top:110px; transform:rotate(2deg)"><i></i><img src="${portada}"></div>
    </body></html>`);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    await sleep(300);
    await page.screenshot({ path: OUT + preview.file[lang] });
    await ctx.close();
    console.log(`${preview.file[lang]}: ${preview.title(lang)}`);
  }
} finally {
  await b.close();
}
