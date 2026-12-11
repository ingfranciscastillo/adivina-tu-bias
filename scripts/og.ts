/// <reference lib="dom" />
// Vistas previas de enlaces (Open Graph, 1200×630), una por idioma, con la portada real del juego.
// Necesita el servidor de desarrollo abierto (pnpm dev).
//   pnpm og
// Deja public/og.png (español), public/og-en.png y public/og-pt.png.
import { readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { chromium, type Browser } from 'playwright';
import { STRINGS, langPath, type Lang } from '../src/i18n.ts';

const URL_BASE = process.env.OG_URL ?? 'http://localhost:5173';
const OUT = new URL('../public/', import.meta.url).pathname;
const FILE: Record<Lang, string> = { es: 'og.png', en: 'og-en.png', pt: 'og-pt.png' };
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
  for (const lang of Object.keys(FILE) as Lang[]) {
    const T = STRINGS[lang];
    // la portada en ese idioma, como la ve alguien en escritorio
    const shotCtx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const shotPage = await shotCtx.newPage();
    await shotPage.goto(URL_BASE + langPath(lang));
    await shotPage.waitForLoadState('networkidle');
    await sleep(2500);
    // las cartas de la portada van girando: las pausa como cuando el binder tiene el foco, y espera que termine la que gira
    await shotPage.evaluate(() => document.querySelector('.binder-wrap')?.dispatchEvent(new FocusEvent('focusin')));
    await sleep(1500);
    const portada = `data:image/png;base64,${(await shotPage.screenshot()).toString('base64')}`;
    await shotCtx.close();

    const ctx = await b.newContext({ viewport: { width: 1200, height: 630 } });
    const page = await ctx.newPage();
    await page.goto(URL_BASE + langPath(lang));
    await page.setContent(`<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><base href="${URL_BASE}/">${fonts}<style>${css}
      html, body { margin: 0; overflow: hidden; }
      body.card { display: block; position: relative; width: 100vw; max-width: none; height: 100vh; min-height: 0; padding: 0;
        background: radial-gradient(rgba(255,255,255,.13) 1.6px, transparent 1.7px) 0 0 / 22px 22px, var(--desk); }
      .browser { position: absolute; border-radius: 14px; border: 4px solid var(--ink); background: #fff; overflow: hidden; box-shadow: 0 14px 0 -4px rgba(0,0,0,.3); }
      .browser i { display: block; height: 26px; background: #fff; border-bottom: 3px solid var(--ink); }
      .browser img { display: block; width: 100%; }
      .note { position: absolute; color: #fff; font: 400 30px/1.15 var(--f-hand); transform: rotate(-2deg); }
      .strip.abs { position: absolute; }
    </style></head><body class="card">
      <div class="strip abs" style="left:56px; top:165px; width:430px"><h1 style="font-size:64px">${T.ogTitle}</h1></div>
      <p class="note" style="left:66px; top:385px; width:420px">${T.ogNote}</p>
      <div class="browser" style="width:640px; left:520px; top:110px; transform:rotate(2deg)"><i></i><img src="${portada}"></div>
    </body></html>`);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    await sleep(300);
    await page.screenshot({ path: OUT + FILE[lang] });
    await ctx.close();
    console.log(`${FILE[lang]}: ${T.ogTitle}`);
  }
} finally {
  await b.close();
}
