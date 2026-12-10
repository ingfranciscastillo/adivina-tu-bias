/// <reference lib="dom" />
// Material para redes: capturas, imágenes y un video vertical de una partida real.
// Juega con el servidor de desarrollo abierto (pnpm dev) y responde como lo haría un fan del idol elegido.
//   pnpm promo [id-del-idol]      (por defecto karina)
// Deja todo en promo/.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { chromium, type Browser, type Page } from 'playwright';
import { buildQuestions, prepare } from '../src/questions.ts';

const URL_BASE = process.env.PROMO_URL ?? 'http://localhost:5173/';
const OUT = new URL('../promo/', import.meta.url).pathname;
const who = process.argv[2] ?? 'karina';

const read = async (f: string) => JSON.parse(await readFile(new URL(`../public/data/${f}`, import.meta.url), 'utf8'));
const data = await read('idols.json');
const idols = prepare(data, await read('positions.json'), await read('traits.json'), await read('units.json'), await read('kpopping.json'));
const target = idols.find((i) => i.id === who);
if (!target) throw new Error(`No existe el idol ${who}`);
const byText = new Map(buildQuestions(idols, data.groups).map((q) => [q.text, q]));

// el Chromium que Playwright ya tiene bajado; si no hay, el que trae la versión instalada
async function browser(): Promise<Browser> {
  const dir = `${homedir()}/.cache/ms-playwright`;
  const found = (await readdir(dir).catch(() => [] as string[])).filter((d) => /^chromium-\d+$/.test(d)).sort().pop();
  return chromium.launch(found ? { executablePath: `${dir}/${found}/chrome-linux64/chrome` } : {});
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const visible = (page: Page, sel: string) => page.locator(sel).isVisible();

// responde hasta que el juego arriesga; si no es, dice "No es" y sigue
async function playUntil(page: Page, opts: { delay: number; stopAfter?: number; onTurn?: (n: number) => Promise<void> }): Promise<number> {
  let turns = 0;
  for (let guard = 0; guard < 80; guard++) {
    if (await visible(page, '#reveal')) {
      await sleep(1400);
      const name = (await page.locator('#reveal-name').textContent())?.trim();
      if (name === target!.stage) return turns;
      await page.click('#btn-no');
      await sleep(900);
      continue;
    }
    const text = (await page.locator('#q-text').textContent())?.trim() ?? '';
    const q = byText.get(text);
    if (!q) { await sleep(150); continue; }
    if (opts.stopAfter !== undefined && turns >= opts.stopAfter) return turns;
    await opts.onTurn?.(turns);
    const v = q.test(target!);
    await sleep(opts.delay);
    await page.click(`#p-juego [data-a="${v === null ? 'nose' : v ? 'si' : 'no'}"]`);
    turns++;
    await page.waitForFunction((t) => document.querySelector('#q-text')?.textContent !== t || !document.querySelector('#reveal')?.hasAttribute('hidden'), text);
  }
  throw new Error('La partida no terminó');
}

async function shots(b: Browser, name: string, viewport: { width: number; height: number }, scale: number) {
  const ctx = await b.newContext({ viewport, deviceScaleFactor: scale, reducedMotion: 'no-preference' });
  const page = await ctx.newPage();
  await page.goto(URL_BASE);
  await page.waitForLoadState('networkidle');
  await sleep(2500);
  await page.screenshot({ path: `${OUT}shots/${name}-portada.png` });
  await page.click('#btn-start');
  await sleep(1200);
  await playUntil(page, { delay: 250, stopAfter: 6 });
  await sleep(900);
  await page.screenshot({ path: `${OUT}shots/${name}-pregunta.png` });
  await playUntil(page, { delay: 250 });
  await page.click('#btn-yes');
  // después del confeti, para que no tape el nombre
  await sleep(3200);
  await page.screenshot({ path: `${OUT}shots/${name}-adivinado.png` });
  await ctx.close();
}

// video 9:16: la partida en un teléfono, con subtítulos como los de TikTok.
// No usa recordVideo de Playwright: graba a la resolución CSS (390 px) y rellena el resto de gris.
// El screencast de Chromium da cuadros a la resolución real de la pantalla (1080 × 1920).
async function video(b: Browser) {
  const ctx = await b.newContext({
    viewport: { width: 390, height: 693 }, deviceScaleFactor: 1080 / 390, isMobile: true, hasTouch: true,
    reducedMotion: 'no-preference',
  });
  const page = await ctx.newPage();
  await mkdir(`${OUT}tmp`, { recursive: true });
  const frames: { file: string; t: number }[] = [];
  const cdp = await ctx.newCDPSession(page);
  cdp.on('Page.screencastFrame', (f) => {
    const file = `f${String(frames.length).padStart(5, '0')}.jpg`;
    writeFileSync(`${OUT}tmp/${file}`, Buffer.from(f.data, 'base64'));
    frames.push({ file, t: f.metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
  });
  await page.goto(URL_BASE);
  await page.waitForLoadState('networkidle');
  await page.addStyleTag({ content: `
    #promo-cap { position: fixed; z-index: 9999; left: 50%; bottom: 34px; width: max-content; max-width: 86vw; transform: translateX(-50%) rotate(-2deg);
      padding: 10px 18px 12px; background: #fff; color: var(--ink); border-radius: 6px; box-shadow: 0 0 0 2px var(--ink), 0 5px 0 2px var(--ink);
      font: 900 26px/1.05 var(--f-display); font-stretch: 110%; text-align: center; pointer-events: none; transition: opacity .2s; }
    #promo-cap.top { top: 64px; bottom: auto; }
    #promo-cap:empty { opacity: 0; }` });
  await page.evaluate(() => { const d = document.createElement('div'); d.id = 'promo-cap'; document.body.append(d); });
  const cap = (t: string, top = false) => page.evaluate(([s, up]) => {
    const el = document.getElementById('promo-cap')!;
    el.textContent = s as string;
    el.classList.toggle('top', up as boolean);
  }, [t, top] as const);
  // que carguen todas las fotos de la portada; el video empieza recién ahí
  await sleep(2500);
  await cap('¿Puede adivinar a tu bias?');
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1080, maxHeight: 1920 });
  await sleep(2600);
  await cap(`Pensé en ${target!.stage}…`);
  await page.click('#btn-start');
  await sleep(1400);
  await cap('');
  const turns = await playUntil(page, {
    delay: 420,
    onTurn: async (n) => { if (n === 4) await cap('sin decirle el grupo', true); if (n === 7) await cap(''); },
  });
  await cap('');
  await page.click('#btn-yes');
  // la foto y el nombre a la vista, aunque los botones queden abajo
  await page.evaluate(() => document.getElementById('reveal')?.scrollTo({ top: 0 }));
  await sleep(700);
  await cap(`¡${turns} preguntas y me lo adivinó!`);
  await sleep(3400);
  await cap('¿Y a tu bias? Pruébalo');
  await sleep(2600);
  // la pantalla quieta del final no manda cuadros: el último dura hasta que se cortó la grabación
  const stopped = Date.now() / 1000;
  await cdp.send('Page.stopScreencast');
  await ctx.close();
  // Chromium manda un cuadro solo cuando algo cambia: cada uno dura hasta que llega el siguiente
  const end = Math.max(frames[frames.length - 1].t + 0.5, stopped);
  const list = frames.map((f, k) => `file '${f.file}'\nduration ${((frames[k + 1]?.t ?? end) - f.t).toFixed(4)}`);
  await writeFile(`${OUT}tmp/frames.txt`, `${list.join('\n')}\nfile '${frames[frames.length - 1].file}'\n`);
  // H.264 a 30 cuadros por segundo para que suba a TikTok, Reels y Shorts sin quejas
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${OUT}tmp/frames.txt`,
    '-vf', 'scale=1080:1920:flags=lanczos,fps=30', '-c:v', 'libx264', '-preset', 'slow', '-crf', '18',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', `${OUT}video-partida-9x16.mp4`]);
  return turns;
}

// piezas para redes, armadas con los estilos del juego y las capturas
async function cards(b: Browser) {
  const ctx = await b.newContext({ deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(URL_BASE);
  const img = async (f: string) => `data:image/png;base64,${(await readFile(`${OUT}shots/${f}`)).toString('base64')}`;
  const [mPregunta, mAdivinado, dPortada] = await Promise.all(['movil-pregunta.png', 'movil-adivinado.png', 'escritorio-portada.png'].map(img));
  // las mismas fuentes del juego, servidas por Vite
  const fonts = ['@fontsource-variable/hubot-sans/standard.css', '@fontsource-variable/mona-sans/standard.css',
    '@fontsource/patrick-hand/latin-400.css'].map((f) => `<link rel="stylesheet" href="/node_modules/${f}">`).join('');
  const css = (await readFile(new URL('../src/styles.css', import.meta.url), 'utf8'));
  const base = `<style>${css}
    html, body { margin: 0; overflow: hidden; }
    body.card { display: block; position: relative; width: 100vw; max-width: none; height: 100vh; min-height: 0; padding: 0; background: radial-gradient(rgba(255,255,255,.13) 1.6px, transparent 1.7px) 0 0 / 22px 22px, var(--desk); }
    .phone { position: absolute; border-radius: 34px; border: 10px solid var(--ink); background: var(--ink); overflow: hidden; box-shadow: 0 18px 0 -6px rgba(0,0,0,.3); }
    .phone img { display: block; width: 100%; height: auto; max-height: none; }
    .browser { position: absolute; border-radius: 14px; border: 4px solid var(--ink); background: #fff; overflow: hidden; box-shadow: 0 14px 0 -4px rgba(0,0,0,.3); }
    .browser i { display: block; height: 26px; background: #fff; border-bottom: 3px solid var(--ink); }
    .browser img { display: block; width: 100%; }
    .note { position: absolute; color: #fff; font: 400 var(--s, 34px)/1.15 var(--f-hand); transform: rotate(-2deg); }
    .strip.abs { position: absolute; }
  </style>`;
  const render = async (file: string, w: number, h: number, html: string) => {
    await page.setViewportSize({ width: w, height: h });
    await page.setContent(`<!doctype html><html lang="es"><head><meta charset="utf-8">${fonts}${base}</head><body class="card">${html}</body></html>`);
    await page.waitForLoadState('networkidle');
    await page.evaluate(() => document.fonts.ready);
    await sleep(300);
    await page.screenshot({ path: `${OUT}${file}` });
  };
  const title = (size: number) => `<h1 style="font-size:${size}px">¿Puede adivinar a tu bias?</h1>`;
  // Instagram 4:5
  await render('instagram-4x5.png', 1080, 1350, `
    <div class="strip abs" style="left:70px; top:70px; width:640px">${title(96)}</div>
    <div class="phone" style="width:360px; left:130px; top:430px; transform:rotate(-6deg)"><img src="${mPregunta}"></div>
    <div class="phone" style="width:360px; left:580px; top:390px; transform:rotate(4deg)"><img src="${mAdivinado}"></div>
    <p class="note" style="--s:40px; left:120px; bottom:44px">Respondes sí o no y va tachando photocards</p>`);
  // historia 9:16
  await render('historia-9x16.png', 1080, 1920, `
    <div class="strip abs" style="left:80px; top:130px; width:760px">${title(112)}</div>
    <div class="phone" style="width:540px; left:270px; top:520px; transform:rotate(-3deg)"><img src="${mAdivinado}"></div>
    <p class="note" style="--s:52px; left:110px; top:1760px">Piensa en tu bias y dale. Link en el perfil</p>`);
  // X y vista previa de enlaces (Open Graph)
  for (const [file, w, h] of [['x-16x9.png', 1200, 675], ['og-1200x630.png', 1200, 630]] as const) {
    await render(file, w, h, `
      <div class="strip abs" style="left:56px; top:${h / 2 - 150}px; width:430px">${title(64)}</div>
      <p class="note" style="--s:30px; left:66px; top:${h / 2 + 70}px; width:420px">Piensa en tu idol favorito. Yo pregunto y adivino.</p>
      <div class="browser" style="width:640px; left:520px; top:${h / 2 - 205}px; transform:rotate(2deg)"><i></i><img src="${dPortada}"></div>`);
  }
  await ctx.close();
}

await rm(OUT, { recursive: true, force: true });
await mkdir(`${OUT}shots`, { recursive: true });
const b = await browser();
try {
  await shots(b, 'escritorio', { width: 1440, height: 900 }, 2);
  await shots(b, 'movil', { width: 390, height: 844 }, 3);
  await cards(b);
  const turns = await video(b);
  console.log(`Listo en promo/: capturas, 4 imágenes y un video donde adivina a ${target.stage} en ${turns} preguntas.`);
} finally {
  await b.close();
  await rm(`${OUT}tmp`, { recursive: true, force: true });
}
