import '@fontsource-variable/hubot-sans/standard.css';
import '@fontsource-variable/mona-sans/standard.css';
import '@fontsource/gaegu/latin-400.css';
import '@fontsource/gaegu/latin-700.css';
import { gsap } from 'gsap';
import { Game } from './engine.ts';
import { prepare, buildQuestions } from './questions.ts';
import { renderPortrait } from './halftone.ts';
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
}

let data: Dataset;
let idols: Idol[] = [];
let kpopping: KpoppingFile | null = null;
let byId = new Map<string, Idol>();
let game: Game | null = null;
let slots: string[] = [];
const cards = new Map<string, CardRef>();
let busy = false;
let guessed: Idol | null = null;

void boot();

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
  game = new Game(idols, buildQuestions(idols, data.groups));
  fillCredits();
  fillWho();
  slots = firstSlots();
  buildBinder();
  bindEvents();
  intro();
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
  void renderPortrait(cv, idol, { cell: 5.5 });
  cards.set(idol.id, { li, card });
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
  empty.setAttribute('aria-label', 'Bolsillo vacío: aquí va tu bias');
  empty.textContent = '?';
  li.append(empty);
  ui.pockets.append(li);
}

function crossOut(card: HTMLDivElement, delay: number): void {
  const [a, b] = card.querySelectorAll('.x path');
  card.setAttribute('aria-label', `${card.dataset.name ?? ''}, tachada`);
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

// las 9 primeras photocards, alternando grupos para que el binder no muestre solo uno
function firstSlots(): string[] {
  const byGroup = new Map<string, Idol[]>();
  for (const i of idols) byGroup.set(i.group ?? i.id, [...(byGroup.get(i.group ?? i.id) ?? []), i]);
  const queues = [...byGroup.values()];
  const out: string[] = [];
  for (let k = 0; out.length < Math.min(SLOTS, idols.length); k++) {
    for (const q of queues) if (q[k] && out.length < SLOTS) out.push(q[k].id);
  }
  return out;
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

function resetBinder(): void {
  const fresh = firstSlots();
  if (fresh.join() !== slots.join()) {
    slots = fresh;
    buildBinder();
    return;
  }
  for (const { card } of cards.values()) uncross(card);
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
  gsap.timeline()
    .from('.pocket', {
      y: -90, opacity: 0, rotation: () => gsap.utils.random(-16, 16),
      duration: t(0.55), stagger: t(0.06), ease: 'back.out(1.6)', clearProps: 'transform,opacity',
    }, 0.1)
    .from('#p-inicio .strip', { scale: 0.7, rotation: -12, opacity: 0, duration: t(0.6), ease: 'back.out(1.8)', clearProps: 'transform,opacity' }, 0.2)
    .from('#p-inicio .hand, #p-inicio .small', { y: 16, opacity: 0, duration: t(0.4), stagger: t(0.1), clearProps: 'transform,opacity' }, '-=0.25')
    .from('#btn-start', { scale: 0, rotation: -30, duration: t(0.5), ease: 'back.out(2.2)', clearProps: 'transform' }, '-=0.2');
}

function startGame(): void {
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
  if (!st.top) return giveUp();
  if (g.shouldGuess()) return guess(st.top);
  const q = g.nextQuestion();
  if (!q) return guess(st.top);
  g.ask(q);
  showQuestion(q);
}

function showQuestion(q: Question): void {
  ui.qNum.textContent = `Pregunta ${needGame().turns + 1}`;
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
  $('#reveal-kicker').textContent = 'Creo que tu bias es…';
  $('#reveal-name').textContent = idol.stage;
  $('#reveal-sub').textContent = [idol.hangul, idol.groupInfo ? `de ${idol.groupInfo.name}` : null].filter(Boolean).join(', ');
  $('#reveal-ask').hidden = false;
  $('#reveal-done').hidden = true;
  $('#copy-status').textContent = '';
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
  $('#reveal-kicker').textContent = '¡Lo sabía!';
  $('#reveal-sub').textContent = `Adiviné a ${guessed.stage} en ${n} ${n === 1 ? 'pregunta' : 'preguntas'}.`;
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
  gsap.timeline({
    onComplete: () => {
      ui.reveal.hidden = true;
      needGame().reject(id);
      syncBinder();
      syncUndo();
      busy = false;
      refill();
      step();
    },
  })
    .to(ui.revealCard, { rotationY: 360, scale: 0.4, opacity: 0, duration: t(0.5), ease: 'power2.in' })
    .to(ui.reveal, { opacity: 0, duration: t(0.25) }, '-=0.2');
}

function closeReveal(then?: () => void): void {
  gsap.to(ui.reveal, { opacity: 0, duration: t(0.25), onComplete: () => { ui.reveal.hidden = true; then?.(); } });
}

function giveUp(): void {
  busy = false;
  setScreen('fallo');
  $('#who-status').textContent = '';
  gsap.from('#p-fallo > *', { y: 24, opacity: 0, duration: t(0.4), stagger: t(0.08), clearProps: 'transform,opacity' });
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
  el.append(link(c.url, 'Foto'), ` de ${c.author}, `,
    c.licenseUrl ? link(c.licenseUrl, c.license) : c.license,
    ', vía Wikimedia Commons. Recortada y en halftone.');
}

// posiciones bajo la carta revelada, cada una enlazada al artículo que la menciona;
// las de Kpopping comparten un solo enlace a su perfil
function fillPositions(el: HTMLElement, idol: Idol): void {
  el.replaceChildren();
  if (!idol.positions) return;
  const label = (role: string) => (role === 'leader' ? 'líder' : role);
  el.append(idol.positions.length > 1 ? 'Posiciones: ' : 'Posición: ');
  if (idol.positions.every((p) => p.source === idol.positions![0].source && p.outlet === 'Kpopping')) {
    el.append(idol.positions.map((p) => label(p.role)).join(', '), ' (', link(idol.positions[0].source!, 'perfil en Kpopping'), ').');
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
    li.textContent = 'Posiciones según la prensa coreana o, si no hay artículo, según el perfil del idol en Kpopping. Cada una enlaza a su fuente, debajo de la carta cuando se revela.';
    ul.append(li);
  }
  if (kpopping) {
    const li = document.createElement('li');
    li.append('Data provided by Kpopping: posiciones, altura, tipo de sangre, MBTI, ciudad natal y popularidad, del ',
      link('https://kpopping.com/devs/downloads', `export público ${kpopping.release}`), ' de ', link('https://kpopping.com', 'kpopping.com'), '.');
    ul.append(li);
  }
  if (idols.some((i) => i.photo)) {
    const li = document.createElement('li');
    li.textContent = 'Fotos de Wikimedia Commons con licencias libres. El autor y la licencia de cada una aparecen debajo de la carta cuando se revela.';
    ul.append(li);
  }
  if (idols.some((i) => !i.photo)) {
    const li = document.createElement('li');
    li.textContent = 'Los idols sin foto libre aparecen como siluetas generadas.';
    ul.append(li);
  }
}

// con cientos de idols, un campo con sugerencias en vez de una lista larguísima
const whoByLabel = new Map<string, string>();
function fillWho(): void {
  const list = $('#who-list');
  for (const i of [...idols].sort((a, b) => a.stage.localeCompare(b.stage))) {
    const label = i.groupInfo ? `${i.stage} (${i.groupInfo.name})` : i.stage;
    whoByLabel.set(label, i.id);
    list.append(new Option(label));
  }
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

async function copyResult(): Promise<void> {
  const name = $('#reveal-name').textContent ?? '';
  const text = `Adivina tu bias leyó mi mente: ${name} en ${needGame().turns} preguntas.`;
  const status = $('#copy-status');
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = 'Copiado.';
  } catch {
    status.textContent = `No pude copiarlo. Texto: ${text}`;
  }
}

const isAnswerKey = (v: string | undefined): v is AnswerKey => ANSWER_KEYS.includes(v as AnswerKey);

function bindEvents(): void {
  $('#btn-start').addEventListener('click', startGame);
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
  $('#btn-copy').addEventListener('click', () => void copyResult());
  $('#btn-credits').addEventListener('click', () => $<HTMLDialogElement>('#credits').showModal());
  $<HTMLFormElement>('#form-who').addEventListener('submit', (e) => {
    e.preventDefault();
    const typed = $<HTMLInputElement>('#who').value.trim();
    if (!typed) return;
    // si no está en la lista, guardamos lo que escribió para sumarlo después
    const who = whoByLabel.get(typed) ?? `otro: ${typed}`;
    $('#who-status').textContent = saveMiss(who)
      ? 'Anotado en este navegador. Me sirve para mejorar las preguntas.'
      : 'No pude guardarlo en este navegador.';
  });
}
