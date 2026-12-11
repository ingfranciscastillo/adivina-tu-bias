import '@fontsource-variable/hubot-sans/standard.css';
import '@fontsource-variable/mona-sans/standard.css';
// letra a mano con acentos (Gaegu no tiene á, é, ñ…)
import '@fontsource/patrick-hand/latin-400.css';
import { gsap } from 'gsap';
import { Game, questionTableInSlices } from './engine.ts';
import { prepare, buildQuestions } from './questions.ts';
import { renderPortrait } from './halftone.ts';
import { shareImage, shareText } from './share.ts';
import { biasPicker, type Picker } from './picker.ts';
import { detectLang, saveLang, langPath, STRINGS, LANG_NAMES, type Lang } from './i18n.ts';
import type { AnswerKey, Dataset, Idol, KpoppingFile, PositionsFile, TraitsFile, UnitsFile, Question } from './types.ts';

function $<T extends Element = HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`Falta el elemento ${sel}`);
  return el;
}

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const t = (s: number): number => (reduce ? 0 : s);
const SLOTS = 9;
const MISSES_KEY = 'adivina-tu-bias:fallos';
const WINS_KEY = 'adivina-tu-bias:adivinados';
// cada cuánto cambia una photocard de la portada; con "reducir movimiento", más lento y con un fundido
const ROTATE_MS = reduce ? 6000 : 3200;
const X_SVG = '<svg class="x" viewBox="0 0 110 170" aria-hidden="true"><path pathLength="1" d="M14 34 C40 70 70 110 98 140"/><path pathLength="1" d="M96 30 C70 64 44 104 12 144"/></svg>';
const SCREENS = ['inicio', 'juego', 'fallo', 'error'] as const;
type Screen = (typeof SCREENS)[number];
const ANSWER_KEYS: readonly AnswerKey[] = ['si', 'prob', 'nose', 'probno', 'no'];

const ui = {
  pockets: $<HTMLOListElement>('#pockets'),
  qcard: $('#qcard'),
  qText: $('#q-text'),
  qNum: $('#q-num'),
  undo: $<HTMLButtonElement>('#btn-undo'),
  restart: $<HTMLButtonElement>('#btn-restart'),
  reveal: $('#reveal'),
  revealCard: $('#reveal-card'),
};

interface CardRef {
  li: HTMLLIElement;
  card: HTMLDivElement;
  // la foto ya está dibujada en el canvas
  ready: Promise<void>;
}

let data: Dataset;
let idols: Idol[] = [];
let kpopping: KpoppingFile | null = null;
let byId = new Map<string, Idol>();
let questionsById = new Map<string, Question>();
let picker: Picker | null = null;
let game: Game | null = null;
let gameReady: Promise<void> = Promise.resolve();
let slots: string[] = [];
const cards = new Map<string, CardRef>();
let busy = false;
let guessed: Idol | null = null;
// imagen para compartir, armada apenas acierta
let shareFile: Promise<File | null> | null = null;
let rotateTimer = 0;
let rotatePaused = false;

const lang = detectLang();
const T = STRINGS[lang];
applyLang();
void boot();

// textos fijos de la página: cada elemento dice qué texto lleva con data-i18n (contenido),
// data-i18n-label (aria-label), data-i18n-placeholder o data-i18n-title
function applyLang(): void {
  document.documentElement.lang = lang;
  document.title = T.title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', T.description);
  const text = (key: string | undefined) => {
    const v = key ? (key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], T)) : null;
    return typeof v === 'string' ? v : null;
  };
  for (const [attr, set] of [
    ['i18n', (el: HTMLElement, v: string) => { el.textContent = v; }],
    ['i18nLabel', (el: HTMLElement, v: string) => el.setAttribute('aria-label', v)],
    ['i18nPlaceholder', (el: HTMLElement, v: string) => el.setAttribute('placeholder', v)],
    ['i18nTitle', (el: HTMLElement, v: string) => el.setAttribute('title', v)],
  ] as const) {
    const sel = `[data-${attr.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}]`;
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const v = text(el.dataset[attr]);
      if (v !== null) set(el, v);
    }
  }
  const select = $<HTMLSelectElement>('#lang');
  // en el celular la cabecera no tiene lugar para "Português": se ve el código y el nombre queda para el lector de pantalla
  const short = matchMedia('(max-width: 560px)').matches;
  select.replaceChildren(...(Object.keys(LANG_NAMES) as Lang[]).map((l) => {
    const o = new Option(short ? l.toUpperCase() : LANG_NAMES[l], l, l === lang, l === lang);
    o.setAttribute('aria-label', LANG_NAMES[l]);
    return o;
  }));
  // cambiar de idioma recarga: las preguntas y la partida se arman en el idioma elegido
  select.addEventListener('change', () => {
    const next = select.value as Lang;
    saveLang(next);
    location.assign(new URL(langPath(next), location.origin));
  });
}

function needGame(): Game {
  if (!game) throw new Error('El juego no está listo');
  return game;
}

function idolById(id: string): Idol {
  const i = byId.get(id);
  if (!i) throw new Error(`Idol desconocido: ${id}`);
  return i;
}

async function boot(): Promise<void> {
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/idols.json`);
    if (!res.ok) throw new Error(String(res.status));
    data = (await res.json()) as Dataset;
  } catch {
    setScreen('error');
    return;
  }
  // sin posiciones el juego sigue: esas preguntas quedan como "no sabemos"
  const optional = <T>(file: string) => fetch(`${import.meta.env.BASE_URL}data/${file}`)
    .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
    .catch(() => null);
  const [positions, traits, units, kp] = await Promise.all([
    optional<PositionsFile>('positions.json'), optional<TraitsFile>('traits.json'), optional<UnitsFile>('units.json'),
    optional<KpoppingFile>('kpopping.json'),
  ]);
  kpopping = kp;
  idols = prepare(data, positions, traits, units, kp);
  byId = new Map(idols.map((i) => [i.id, i]));
  const questions = buildQuestions(idols, data.groups, lang);
  questionsById = new Map(questions.map((q) => [q.id, q]));
  fillCredits();
  picker = biasPicker($<HTMLInputElement>('#who'), $('#who-list'), idols, (file) => `${import.meta.env.BASE_URL}${file}`, T.notFound);
  slots = firstSlots();
  buildBinder();
  bindEvents();
  intro();
  // el motor se arma después de mostrar la portada y sin trabar la página
  gameReady = questionTableInSlices(idols, questions, pause).then((table) => { game = new Game(idols, table); });
}

// cede el hilo principal para que la página siga respondiendo
function pause(): Promise<void> {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler;
  return s?.yield ? s.yield() : new Promise((r) => setTimeout(r, 0));
}

/* ---------- binder ---------- */

function makePocket(idol: Idol): HTMLLIElement {
  const li = document.createElement('li');
  li.className = 'pocket';
  const card = document.createElement('div');
  card.className = 'card';
  card.dataset.name = idol.stage;
  card.setAttribute('role', 'img');
  card.setAttribute('aria-label', idol.stage);
  const cv = document.createElement('canvas');
  cv.width = 220;
  cv.height = 340;
  card.append(cv);
  card.insertAdjacentHTML('beforeend', X_SVG);
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = idol.stage;
  card.append(tag);
  li.append(card);
  const ready = renderPortrait(cv, idol, { cell: 5.5 }).catch(() => {});
  cards.set(idol.id, { li, card, ready });
  return li;
}

function buildBinder(): void {
  ui.pockets.replaceChildren();
  cards.clear();
  for (const id of slots) ui.pockets.append(makePocket(idolById(id)));
  const li = document.createElement('li');
  li.className = 'pocket pocket-empty';
  const empty = document.createElement('div');
  empty.className = 'empty';
  empty.setAttribute('role', 'img');
  empty.setAttribute('aria-label', T.emptyPocket);
  empty.textContent = '?';
  li.append(empty);
  ui.pockets.append(li);
}

function crossOut(card: HTMLDivElement, delay: number): void {
  const [a, b] = card.querySelectorAll('.x path');
  card.setAttribute('aria-label', T.crossed(card.dataset.name ?? ''));
  gsap.timeline({ delay: t(delay) })
    .add(() => card.classList.add('out'))
    .to(a, { strokeDashoffset: 0, duration: t(0.2), ease: 'power2.in' })
    .to(b, { strokeDashoffset: 0, duration: t(0.2), ease: 'power2.in' })
    .to(card.parentElement, { rotation: gsap.utils.random(-7, 7), duration: t(0.45), ease: 'back.out(4)' }, '-=0.12');
}

function uncross(card: HTMLDivElement): void {
  card.classList.remove('out');
  card.setAttribute('aria-label', card.dataset.name ?? '');
  gsap.set(card.querySelectorAll('.x path'), { strokeDashoffset: 1 });
  gsap.to(card.parentElement, { rotation: 0, duration: t(0.3), ease: 'power2.out' });
}

// tacha o destacha según el estado del juego; devuelve cuántas photocards se tacharon ahora
function syncBinder(): number {
  const alive = new Set(needGame().status().alive.map((i) => i.id));
  let crossed = 0;
  for (const id of slots) {
    const c = cards.get(id);
    if (!c) continue;
    const out = !alive.has(id);
    const isOut = c.card.classList.contains('out');
    if (out && !isOut) crossOut(c.card, crossed++ * 0.12);
    else if (!out && isOut) uncross(c.card);
  }
  return crossed;
}

// photocards al azar entre las que tienen foto, una por grupo; las más conocidas salen más seguido
function drawIdols(n: number, taken: Set<string> = new Set(), takenGroups: Set<string> = new Set()): string[] {
  const pool = idols.filter((i) => i.photo && !taken.has(i.id));
  const from = pool.length >= n ? pool : idols.filter((i) => !taken.has(i.id));
  // sorteo ponderado: clave = azar^(1/peso), se quedan las claves más altas. Peso = popularidad al cuadrado:
  // casi siempre caras conocidas, con alguna sorpresa
  const keyed = from.map((i) => ({ i, k: Math.random() ** (1 / (i.prior || 1) ** 2) })).sort((a, b) => b.k - a.k);
  const out: string[] = [];
  const groups = new Set(takenGroups);
  for (const { i } of keyed) {
    const g = i.group ?? i.id;
    if (groups.has(g)) continue;
    groups.add(g);
    out.push(i.id);
    if (out.length === n) break;
  }
  return out;
}
const firstSlots = (): string[] => drawIdols(Math.min(SLOTS, idols.length));

// en la portada, una photocard al azar se da vuelta y aparece otra
function startRotation(): void {
  stopRotation();
  if (idols.length <= SLOTS) return;
  rotateTimer = window.setInterval(() => void rotateOne(), ROTATE_MS);
}
function stopRotation(): void {
  window.clearInterval(rotateTimer);
}
async function rotateOne(): Promise<void> {
  if (rotatePaused || document.hidden || !document.body.classList.contains('is-inicio')) return;
  const k = Math.floor(Math.random() * slots.length);
  const groups = new Set(slots.filter((_, n) => n !== k).map((id) => idolById(id).group ?? id));
  const [next] = drawIdols(1, new Set(slots), groups);
  const old = cards.get(slots[k]);
  if (!next || !old) return;
  const li = makePocket(idolById(next));
  // se da vuelta cuando la foto nueva ya está dibujada, para no mostrar un hueco
  await cards.get(next)!.ready;
  if (!document.body.classList.contains('is-inicio')) { cards.delete(next); return; }
  cards.delete(slots[k]);
  slots[k] = next;
  if (reduce) {
    gsap.to(old.li, {
      opacity: 0, duration: 0.3,
      onComplete: () => {
        old.li.replaceWith(li);
        gsap.fromTo(li, { opacity: 0 }, { opacity: 1, duration: 0.4, clearProps: 'opacity' });
      },
    });
    return;
  }
  gsap.to(old.li, {
    rotationY: 90, transformPerspective: 700, duration: 0.22, ease: 'power2.in',
    onComplete: () => {
      old.li.replaceWith(li);
      gsap.fromTo(li, { rotationY: -90, transformPerspective: 700 },
        { rotationY: 0, duration: 0.4, ease: 'back.out(1.8)', clearProps: 'transform' });
    },
  });
}

// con más de 9 candidatos, las photocards tachadas se cambian por las siguientes
function refill(): void {
  if (idols.length <= SLOTS) return;
  const aliveIds = needGame().status().alive.map((i) => i.id);
  const waiting = aliveIds.filter((id) => !slots.includes(id));
  slots.forEach((id, k) => {
    if (!waiting.length || aliveIds.includes(id)) return;
    const next = waiting.shift();
    const old = cards.get(id);
    if (!next || !old) return;
    cards.delete(id);
    slots[k] = next;
    const li = makePocket(idolById(next));
    gsap.to(old.li, {
      y: 40, opacity: 0, rotation: 12, duration: t(0.25),
      onComplete: () => {
        old.li.replaceWith(li);
        gsap.from(li, { y: -80, opacity: 0, rotation: -10, duration: t(0.5), ease: 'back.out(1.6)', clearProps: 'transform,opacity' });
      },
    });
  });
}

// desde la portada se juega con las photocards que están a la vista; las partidas siguientes reparten otras
function resetBinder(): void {
  if (document.body.classList.contains('is-inicio')) {
    for (const { card } of cards.values()) uncross(card);
    return;
  }
  slots = firstSlots();
  buildBinder();
}

/* ---------- pantallas ---------- */

function setScreen(name: Screen): void {
  document.body.className = `is-${name}`;
  for (const p of SCREENS) $(`#p-${p}`).hidden = p !== name;
  ui.restart.hidden = name === 'inicio' || name === 'error';
  syncUndo();
}

function syncUndo(): void {
  ui.undo.hidden = !(document.body.classList.contains('is-juego') && game && game.history.length > 0);
}

function intro(): void {
  showWins();
  startRotation();
  gsap.timeline()
    .from('.pocket', {
      y: -90, opacity: 0, rotation: () => gsap.utils.random(-16, 16),
      duration: t(0.55), stagger: t(0.06), ease: 'back.out(1.6)', clearProps: 'transform,opacity',
    }, 0.1)
    .from('#p-inicio .strip', { scale: 0.7, rotation: -12, opacity: 0, duration: t(0.6), ease: 'back.out(1.8)', clearProps: 'transform,opacity' }, 0.2)
    .from('#intro-note', { y: 30, rotation: 6, opacity: 0, duration: t(0.5), ease: 'back.out(1.6)', clearProps: 'transform,opacity' }, '-=0.3')
    .from('#stamp:not([hidden])', { scale: 2.4, opacity: 0, duration: t(0.35), ease: 'power4.in', clearProps: 'transform,opacity' }, '-=0.05')
    .from('#btn-start', { scale: 0, rotation: -30, duration: t(0.5), ease: 'back.out(2.2)', clearProps: 'transform' }, '-=0.2');
}

function startGame(): void {
  // si alguien aprieta Empezar antes de que el motor termine de armarse, arranca apenas esté
  if (!game) { void gameReady.then(startGame); return; }
  stopRotation();
  needGame().reset();
  guessed = null;
  busy = false;
  ui.qText.textContent = '';
  resetBinder();
  setScreen('juego');
  gsap.from(ui.qcard, { y: 50, rotation: -7, opacity: 0, duration: t(0.55), ease: 'back.out(1.6)', clearProps: 'opacity' });
  step();
}

function step(): void {
  const g = needGame();
  const st = g.status();
  if (!st.top || g.outOfGuesses()) return giveUp();
  if (g.shouldGuess()) return guess(st.top);
  const q = g.nextQuestion();
  if (!q) return guess(st.top);
  g.ask(q);
  showQuestion(q);
}

function showQuestion(q: Question): void {
  ui.qNum.textContent = T.questionN(needGame().turns + 1);
  const tl = gsap.timeline();
  if (ui.qText.textContent) tl.to(ui.qText, { y: -10, opacity: 0, duration: t(0.15) });
  tl.add(() => { ui.qText.textContent = q.text; });
  tl.fromTo(ui.qText, { y: 14, opacity: 0 }, { y: 0, opacity: 1, duration: t(0.3), ease: 'power3.out' });
  tl.fromTo(ui.qcard, { rotation: -1.6 }, { rotation: 1.2, duration: t(0.5), ease: 'elastic.out(1, 0.5)' }, 0.1);
}

function onAnswer(key: AnswerKey, btn: HTMLButtonElement): void {
  const g = needGame();
  if (busy || !g.current) return;
  busy = true;
  gsap.fromTo(btn, { scale: 0.88 }, { scale: 1, duration: t(0.35), ease: 'back.out(3)', clearProps: 'transform' });
  g.answer(key);
  const crossed = syncBinder();
  syncUndo();
  const wait = crossed ? t(0.45 + crossed * 0.12) : 0;
  gsap.delayedCall(wait, () => {
    busy = false;
    refill();
    step();
  });
}

function undo(): void {
  const g = needGame();
  if (busy || !g.history.length) return;
  g.undo();
  // si lo último fue un "no es", retrocedemos también hasta la pregunta anterior
  while (!g.current && g.history.length) g.undo();
  syncBinder();
  syncUndo();
  if (g.current) showQuestion(g.current);
  else step();
}

/* ---------- adivinanza ---------- */

function guess(idol: Idol): void {
  busy = true;
  guessed = idol;
  void renderPortrait($<HTMLCanvasElement>('#reveal-canvas'), idol, { cell: 11 });
  $('#reveal-tag').textContent = idol.stage;
  fillPhotoCredit($('#reveal-credit'), idol);
  fillPositions($('#reveal-positions'), idol);
  $('#reveal-kicker').textContent = T.guessKicker;
  $('#reveal-name').textContent = idol.stage;
  $('#reveal-sub').textContent = [idol.hangul, idol.groupInfo ? T.ofGroup(idol.groupInfo.name) : T.soloistOf(idol.formerGroup)].filter(Boolean).join(', ');
  $('#reveal-ask').hidden = false;
  $('#reveal-done').hidden = true;
  $('#share-status').textContent = '';
  ui.reveal.hidden = false;
  gsap.set(ui.reveal, { opacity: 1 });
  gsap.set(ui.revealCard, { clearProps: 'all' });

  const from = cards.get(idol.id)?.card;
  const dst = ui.revealCard.getBoundingClientRect();
  const tl = gsap.timeline({ onComplete: () => $('#btn-yes').focus({ preventScroll: true }) });
  tl.fromTo(ui.reveal, { backgroundColor: 'rgba(52, 4, 14, 0)' }, { backgroundColor: 'rgba(52, 4, 14, 0.93)', duration: t(0.4) }, 0);
  if (from) {
    const src = from.getBoundingClientRect();
    tl.from(ui.revealCard, {
      x: src.left + src.width / 2 - (dst.left + dst.width / 2),
      y: src.top + src.height / 2 - (dst.top + dst.height / 2),
      scale: src.width / dst.width,
      rotation: -8,
      duration: t(0.75),
      ease: 'power3.inOut',
    }, 0);
  } else {
    tl.from(ui.revealCard, { scale: 0.3, opacity: 0, duration: t(0.5) }, 0);
  }
  tl.to(ui.revealCard, { rotationY: 180, duration: t(0.9), ease: 'back.out(1.3)' }, '+=0.1');
  tl.fromTo('#reveal-kicker, #reveal-name, #reveal-sub, #reveal-positions, #reveal-ask, #reveal-credit', { y: 20, opacity: 0 }, { y: 0, opacity: 1, duration: t(0.35), stagger: t(0.08) }, '-=0.45');
}

function guessYes(): void {
  if (!guessed) return;
  const n = needGame().turns;
  $('#reveal-kicker').textContent = T.knewIt;
  const wins = addWin();
  shareFile = shareImage(guessed, n, T).catch(() => null);
  $('#reveal-sub').textContent = T.guessedIn(guessed.stage, n) + (wins > 1 ? T.winsSoFar(wins) : '');
  $('#reveal-ask').hidden = true;
  $('#reveal-done').hidden = false;
  gsap.fromTo('#reveal-done', { y: 12, opacity: 0 }, { y: 0, opacity: 1, duration: t(0.3) });
  gsap.fromTo(ui.revealCard, { scale: 1 }, { scale: 1.07, yoyo: true, repeat: 1, duration: t(0.18), ease: 'power2.out' });
  confetti();
  $('#btn-again').focus({ preventScroll: true });
}

function guessNo(): void {
  if (!guessed) return;
  const id = guessed.id;
  guessed = null;
  const next = (): void => {
    ui.reveal.hidden = true;
    needGame().reject(id);
    syncBinder();
    syncUndo();
    busy = false;
    refill();
    step();
  };
  // sin animaciones se sigue de inmediato: una línea de tiempo de duración 0 con '-=' nunca termina
  if (reduce) {
    gsap.set(ui.reveal, { opacity: 0 });
    next();
    return;
  }
  gsap.timeline({ onComplete: next })
    .to(ui.revealCard, { rotationY: 360, scale: 0.4, opacity: 0, duration: 0.5, ease: 'power2.in' })
    .to(ui.reveal, { opacity: 0, duration: 0.25 }, '-=0.2');
}

function closeReveal(then?: () => void): void {
  gsap.to(ui.reveal, { opacity: 0, duration: t(0.25), onComplete: () => { ui.reveal.hidden = true; then?.(); } });
}

// "Me rindo" al quedarse sin candidatos, o "¿Quién es?" cuando la persona quiere decírselo
function giveUp(mode: 'rindo' | 'decir' = 'rindo'): void {
  busy = false;
  setScreen('fallo');
  $('#fallo-title').textContent = mode === 'rindo' ? T.giveUpTitle : T.whoTitle;
  $('#fallo-hand').textContent = mode === 'rindo' ? T.giveUpHand : T.whoHand;
  $('#btn-keep').hidden = mode === 'rindo';
  $('#who-status').textContent = '';
  $('#who-result').hidden = true;
  picker?.clear();
  gsap.from('#p-fallo > *', { y: 24, opacity: 0, duration: t(0.4), stagger: t(0.08), clearProps: 'transform,opacity' });
  if (mode === 'decir') $('#who').focus({ preventScroll: true });
}

function tellWho(): void {
  closeReveal(() => giveUp('decir'));
}

// desde "¿Quién es?": descarta la carta que mostró y sigue preguntando
function keepTrying(): void {
  if (!guessed) return;
  const id = guessed.id;
  guessed = null;
  setScreen('juego');
  needGame().reject(id);
  syncBinder();
  syncUndo();
  busy = false;
  refill();
  step();
}

const SAID: Record<AnswerKey, string> = T.answers;

// el grupo del que salió un solista, el más conocido si fueron varios
const asBool = (a: AnswerKey): boolean | null => (a === 'si' || a === 'prob' ? true : a === 'no' || a === 'probno' ? false : null);

// muestra quién era y las respuestas que no coinciden con los datos del juego
function showWho(idol: Idol): void {
  const shown = guessed;
  guessed = null;
  $('#btn-keep').hidden = true;
  void renderPortrait($<HTMLCanvasElement>('#who-canvas'), idol, { cell: 8 });
  $('#who-name').textContent = T.wasIdol(idol.stage);
  const misses = needGame().log.flatMap(({ q, a }) => {
    const question = questionsById.get(q);
    const said = asBool(a);
    const real = question?.test(idol) ?? null;
    return question && said !== null && real !== null && said !== real ? [{ question, a, real }] : [];
  });
  const why = $('#who-why');
  const list = $('#who-misses');
  const report = $('#who-report');
  list.replaceChildren();
  report.hidden = true;
  if (shown?.id === idol.id) {
    why.textContent = T.sameCard;
  } else if (misses.length) {
    why.textContent = misses.length === 1 ? T.missesOne : T.missesMany;
    for (const m of misses.slice(0, 4)) {
      const li = document.createElement('li');
      const b = document.createElement('b');
      b.textContent = m.question.text;
      li.append(b, T.youSaid(SAID[m.a], m.real));
      list.append(li);
    }
    // por si el dato del juego es el equivocado
    const body = [`Idol: ${idol.stage}${idol.groupInfo ? ` (${idol.groupInfo.name})` : ''}`, '',
      ...misses.map((m) => `- ${m.question.text} Respondí «${SAID[m.a]}»; el juego dice «${m.real ? 'sí' : 'no'}».`)].join('\n');
    const url = `https://github.com/ingfranciscastillo/adivina-tu-bias/issues/new?${new URLSearchParams({ title: `Dato a revisar: ${idol.stage}`, body })}`;
    report.replaceChildren(T.myDataWrong, link(url, T.tellMeOnGitHub), '.');
    report.hidden = false;
  } else {
    why.textContent = T.noMisses;
  }
  $('#who-result').hidden = false;
  gsap.from('#who-result', { y: 16, opacity: 0, duration: t(0.35), clearProps: 'transform,opacity' });
}

function confetti(): void {
  if (reduce) return;
  const fx = $('#fx');
  const colors = ['#FFE14D', '#7CE0B8', '#FFB4C8', '#C9B8FF', '#FFFFFF', '#86AEF2'];
  const shapes = [
    '<path d="M12 1l3.2 6.8 7.3.9-5.4 5 1.4 7.3L12 17.4 5.5 21l1.4-7.3-5.4-5 7.3-.9z"/>',
    '<path d="M12 21s-8-5.2-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 10c0 5.8-8 11-8 11z"/>',
    '<circle cx="12" cy="12" r="8"/>',
  ];
  for (let i = 0; i < 36; i++) {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.innerHTML = shapes[i % shapes.length];
    s.style.fill = colors[i % colors.length];
    s.style.stroke = '#1A1A1A';
    s.style.strokeWidth = '1.2';
    fx.append(s);
    const ang = Math.random() * Math.PI * 2;
    const dist = 160 + Math.random() * 360;
    gsap.timeline({ onComplete: () => s.remove() })
      .fromTo(s, { scale: 0, rotation: 0 }, {
        x: Math.cos(ang) * dist, y: Math.sin(ang) * dist * 0.7 - 80,
        scale: 0.6 + Math.random() * 0.8, rotation: gsap.utils.random(-260, 260),
        duration: 0.9, ease: 'expo.out',
      })
      .to(s, { y: `+=${300 + Math.random() * 300}`, opacity: 0, rotation: '+=90', duration: 1.2, ease: 'power2.in' });
  }
}

/* ---------- textos, créditos, formulario ---------- */


function link(href: string, text: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = href;
  a.textContent = text;
  a.rel = 'noopener';
  a.target = '_blank';
  return a;
}

// crédito de la foto bajo la carta revelada: autor, fuente, licencia y cambios, como piden las licencias CC
function fillPhotoCredit(el: HTMLElement, idol: Idol): void {
  el.replaceChildren();
  const c = idol.photo?.credit;
  if (!c) return;
  el.append(link(c.url, T.photo), T.photoCredit(c.author),
    c.licenseUrl ? link(c.licenseUrl, c.license) : c.license, T.photoCreditEnd);
}

// posiciones bajo la carta revelada, cada una enlazada al artículo que la menciona;
// las de Kpopping comparten un solo enlace a su perfil
function fillPositions(el: HTMLElement, idol: Idol): void {
  el.replaceChildren();
  if (!idol.positions) return;
  const label = (role: string) => (role === 'leader' ? T.leader : role);
  el.append(T.positions(idol.positions.length));
  if (idol.positions.every((p) => p.source === idol.positions![0].source && p.outlet === 'Kpopping')) {
    el.append(idol.positions.map((p) => label(p.role)).join(', '), ' (', link(idol.positions[0].source!, T.kpoppingProfile), ').');
    return;
  }
  idol.positions.forEach((p, n) => {
    el.append(n ? ', ' : '', link(p.source!, label(p.role)));
    if (p.outlet) el.append(` (${p.outlet})`);
  });
  el.append('.');
}

function fillCredits(): void {
  const ul = $('#credits-list');
  if (idols.some((i) => i.positions)) {
    const li = document.createElement('li');
    li.textContent = T.creditsPositions;
    ul.append(li);
  }
  if (kpopping) {
    const li = document.createElement('li');
    // la atribución "Data provided by Kpopping" va en inglés en todos los idiomas, como la piden
    li.append('Data provided by Kpopping: ', T.creditsKpopping,
      link('https://kpopping.com/devs/downloads', T.publicExport(kpopping.release)), T.from, link('https://kpopping.com', 'kpopping.com'), '.');
    ul.append(li);
  }
  if (idols.some((i) => i.photo)) {
    const li = document.createElement('li');
    li.textContent = T.creditsPhotos;
    ul.append(li);
  }
  if (idols.some((i) => !i.photo)) {
    const li = document.createElement('li');
    li.textContent = T.creditsSilhouettes;
    ul.append(li);
  }
}

// bias adivinados en este navegador, para el sello de la portada
function readWins(): number {
  try {
    return Math.max(0, Number(localStorage.getItem(WINS_KEY)) || 0);
  } catch {
    return 0;
  }
}
function addWin(): number {
  const n = readWins() + 1;
  try {
    localStorage.setItem(WINS_KEY, String(n));
  } catch { /* sin almacenamiento: el sello no cuenta, el juego sigue */ }
  showWins();
  return n;
}
function showWins(): void {
  const n = readWins();
  $('#stamp').hidden = n === 0;
  $('#stamp-n').textContent = String(n);
  $('#stamp-label').textContent = T.winsLabel(n);
}

function saveMiss(who: string): boolean {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(MISSES_KEY) ?? '[]');
    const saved = Array.isArray(list) ? list : [];
    saved.push({ who, answers: needGame().log, at: new Date().toISOString() });
    localStorage.setItem(MISSES_KEY, JSON.stringify(saved.slice(-50)));
    return true;
  } catch {
    return false;
  }
}

// Compartir: en el celular abre el menú del sistema con la imagen y el texto;
// donde no se puede compartir una imagen, la descarga y copia el texto.
async function shareResult(): Promise<void> {
  if (!guessed) return;
  const status = $('#share-status');
  status.textContent = '';
  const text = shareText(guessed, needGame().turns, T);
  // la imagen ya se armó al acertar: el menú de compartir tiene que abrirse en el mismo clic
  const file = await (shareFile ?? Promise.resolve(null));
  try {
    if (file && navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], text });
    if (!file && navigator.share) return await navigator.share({ text });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') return;
  }
  if (file) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  }
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = file ? T.shareSaved : T.textCopied;
  } catch {
    status.textContent = file ? T.shareFallback(text) : text;
  }
}

const isAnswerKey = (v: string | undefined): v is AnswerKey => ANSWER_KEYS.includes(v as AnswerKey);

function bindEvents(): void {
  $('#btn-start').addEventListener('click', startGame);
  // la portada se queda quieta mientras alguien mira o recorre las photocards
  const binder = $('.binder-wrap');
  for (const [ev, paused] of [['pointerenter', true], ['pointerleave', false], ['focusin', true], ['focusout', false]] as const) {
    binder.addEventListener(ev, () => { rotatePaused = paused; });
  }
  for (const b of document.querySelectorAll<HTMLButtonElement>('#p-juego [data-a]')) {
    const key = b.dataset.a;
    if (isAnswerKey(key)) b.addEventListener('click', () => onAnswer(key, b));
  }
  ui.undo.addEventListener('click', undo);
  ui.restart.addEventListener('click', () => {
    ui.reveal.hidden = true;
    startGame();
  });
  $('#btn-yes').addEventListener('click', guessYes);
  $('#btn-no').addEventListener('click', guessNo);
  $('#btn-again').addEventListener('click', () => closeReveal(startGame));
  $('#btn-again-fallo').addEventListener('click', startGame);
  $('#btn-share').addEventListener('click', () => void shareResult());
  $('#btn-credits').addEventListener('click', () => $<HTMLDialogElement>('#credits').showModal());
  $<HTMLFormElement>('#form-who').addEventListener('submit', (e) => {
    e.preventDefault();
    const typed = $<HTMLInputElement>('#who').value.trim();
    const idol = picker?.selected() ?? null;
    const status = $('#who-status');
    if (!idol) {
      $('#who-result').hidden = true;
      status.textContent = typed ? T.whoNotFound(typed) : T.whoEmpty;
      if (typed) saveMiss(`otro: ${typed}`);
      return;
    }
    status.textContent = '';
    saveMiss(idol.id);
    showWho(idol);
  });
  $('#who').addEventListener('bias-picked', () => { $('#who-status').textContent = ''; });
  $('#btn-tell').addEventListener('click', tellWho);
  $('#btn-keep').addEventListener('click', keepTrying);
}
