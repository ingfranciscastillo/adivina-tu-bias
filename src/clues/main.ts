// Página de Pistas del día: cada intento fallado destapa una pista más del idol de hoy.

import '@fontsource-variable/hubot-sans/standard.css';
import '@fontsource-variable/mona-sans/standard.css';
import '@fontsource/patrick-hand/latin-400.css';
import { gsap } from 'gsap';
import { renderPortrait } from '../halftone.ts';
import { biasPicker } from '../picker.ts';
import { cluesPath, detectLang, STRINGS } from '../i18n.ts';
import { $, applyLang, fillCredits, fillPhotoCredit, loadGameData, modeLinks } from '../page.ts';
import { dayNumber, puzzleNumber } from '../daily/compare.ts';
import { readJson, recordLoss, recordWin, shareText, startCountdown, writeJson } from '../daily/storage.ts';
import { CLUE_COUNT, MAX_TRIES, cluesIdol, cluesOf, photoCell, type Clue } from './clues.ts';
import type { Idol } from '../types.ts';

const STATE_KEY = 'adivina-tu-bias:pistas';
const STATS_KEY = 'adivina-tu-bias:pistas-racha';

interface State { day: number; guesses: string[] }

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lang = detectLang();
const T = STRINGS[lang];
const D = T.daily;
const C = T.clues;

applyLang(lang, T, { title: C.title, description: C.description }, cluesPath);
modeLinks(lang);
$('#btn-credits').addEventListener('click', () => $<HTMLDialogElement>('#credits').showModal());

const day = dayNumber();
let byId = new Map<string, Idol>();
let answer: Idol;
let clues: Clue[] = [];
let state: State = { day, guesses: [] };
const solved = () => state.guesses.includes(answer.id);
const misses = () => state.guesses.filter((id) => id !== answer.id).length;
// pistas que se usaron: la primera viene de regalo y cada fallo destapa otra
const cluesUsed = () => Math.min(CLUE_COUNT, misses() + 1);
const lost = () => !solved() && misses() >= MAX_TRIES;
const over = () => solved() || lost();

void boot();

async function boot(): Promise<void> {
  const loaded = await loadGameData();
  if (!loaded) {
    for (const el of document.querySelectorAll<HTMLElement>('.daily > section, .daily > form')) el.hidden = true;
    $('#p-error').hidden = false;
    return;
  }
  const { idols, kpopping } = loaded;
  byId = new Map(idols.map((i) => [i.id, i]));
  answer = cluesIdol(idols, kpopping, day);
  clues = cluesOf(answer, kpopping, T, lang);
  fillCredits($('#credits-list'), idols, kpopping, T);
  if (puzzleNumber(day) > 1) $('#yesterday').textContent = D.yesterday(cluesIdol(idols, kpopping, day - 1).stage);

  const input = $<HTMLInputElement>('#who');
  const picker = biasPicker(input, $('#who-list'), idols, (file) => `${import.meta.env.BASE_URL}${file}`, T.notFound, { hangul: false });
  input.addEventListener('bias-picked', (e) => {
    guess((e as CustomEvent<Idol>).detail, true);
    picker.clear();
  });
  $('#daily-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const idol = picker.selected();
    if (!idol) {
      $('#daily-status').textContent = D.pickFirst;
      return;
    }
    guess(idol, true);
    picker.clear();
  });
  $('#btn-share').addEventListener('click', () => void share());

  // la partida de hoy, si ya empezaste: se vuelve a armar sin animación
  const saved = readJson<State>(STATE_KEY);
  if (saved?.day === day && Array.isArray(saved.guesses)) {
    for (const id of saved.guesses) {
      const idol = byId.get(id);
      if (idol && !state.guesses.includes(id)) {
        state.guesses.push(id);
        if (id !== answer.id) addTried(idol, false);
      }
    }
  }
  render(false);
  if (over()) finish(false);
  else showTriesLeft();
}

function guess(idol: Idol, live: boolean): void {
  const status = $('#daily-status');
  status.textContent = '';
  if (over()) return;
  if (state.guesses.includes(idol.id)) {
    status.textContent = D.already;
    return;
  }
  state.guesses.push(idol.id);
  writeJson(STATE_KEY, state);
  if (idol.id !== answer.id) addTried(idol, live);
  render(live);
  if (over()) finish(live);
  else showTriesLeft();
}

function showTriesLeft(): void {
  $('#tries-left').textContent = D.triesLeft(MAX_TRIES - misses());
}

/* ---------- intentos fallados ---------- */

function addTried(idol: Idol, live: boolean): void {
  $('#tried').hidden = false;
  const li = document.createElement('li');
  li.textContent = idol.stage;
  $('#tried-list').prepend(li);
  if (live && !reduce) gsap.from(li, { scale: 0.5, opacity: 0, duration: 0.3, ease: 'back.out(2)' });
}

/* ---------- pistas ---------- */

// dibuja las cartas de pistas: las destapadas con su dato, las otras boca abajo con cuánto falta
function render(live: boolean): void {
  const list = $('#clues');
  const open = over() ? CLUE_COUNT : cluesUsed();
  if (list.children.length !== CLUE_COUNT) {
    list.replaceChildren(...clues.map(() => {
      const li = document.createElement('li');
      li.className = 'clue';
      return li;
    }));
  }
  [...list.children].forEach((li, k) => {
    const el = li as HTMLElement;
    const isOpen = k < open;
    const wasOpen = el.dataset.state === 'open';
    if (isOpen && wasOpen && clues[k].kind !== 'photo') return;
    el.dataset.state = isOpen ? 'open' : 'locked';
    el.replaceChildren(...(isOpen ? openClue(clues[k], k) : lockedClue(k, k - open + 1)));
    if (isOpen && !wasOpen && live && !reduce) {
      gsap.from(el, { rotationY: -90, opacity: 0, duration: 0.45, ease: 'back.out(1.6)', clearProps: 'transform,opacity' });
    }
  });
}

const num = (k: number) => {
  const span = document.createElement('span');
  span.className = 'clue-num';
  span.textContent = C.hint(k + 1);
  return span;
};

function lockedClue(k: number, left: number): Node[] {
  const p = document.createElement('p');
  p.className = 'clue-lock';
  p.textContent = C.locked(left);
  return [num(k), p];
}

function openClue(clue: Clue, k: number): Node[] {
  if (clue.kind === 'facts') {
    const dl = document.createElement('dl');
    for (const f of clue.facts) {
      const div = document.createElement('div');
      const dt = document.createElement('dt');
      dt.textContent = f.label;
      const dd = document.createElement('dd');
      dd.textContent = f.value ?? D.legend.unknown;
      if (f.value === null) dd.className = 'none';
      div.append(dt, dd);
      dl.append(div);
    }
    return [num(k), dl];
  }
  if (clue.kind === 'hangul') {
    const p = document.createElement('p');
    p.className = 'clue-hangul';
    p.lang = 'ko';
    p.textContent = clue.value;
    const label = document.createElement('span');
    label.className = 'clue-label';
    label.textContent = clue.label;
    return [num(k), label, p];
  }
  // la foto: una trama gruesa que se afina con cada intento fallado después de destaparla
  const cv = document.createElement('canvas');
  cv.width = 240;
  cv.height = 370;
  cv.className = 'clue-photo';
  cv.setAttribute('role', 'img');
  cv.setAttribute('aria-label', C.labels.photo);
  const cell = over() ? undefined : photoCell(misses() - (CLUE_COUNT - 1));
  void renderPortrait(cv, answer, { cell }).catch(() => {});
  const note = document.createElement('p');
  note.className = 'clue-note';
  note.textContent = over() ? '' : C.sharper;
  return [num(k), cv, note];
}

/* ---------- final: acierto o intentos agotados ---------- */

function finish(live: boolean): void {
  const won = solved();
  const stats = won ? recordWin(STATS_KEY, day) : recordLoss(STATS_KEY, day);
  $('#tries-left').textContent = '';
  $('#won-kicker').textContent = won ? D.wonKicker : D.lostKicker;
  $('#daily-form').hidden = true;
  const panel = $('#daily-won');
  panel.hidden = false;
  $('#won-name').textContent = D.wonName(answer.stage);
  $('#won-tag').textContent = answer.stage;
  $('#won-in').textContent = won ? C.wonIn(cluesUsed()) : D.lostIn(MAX_TRIES);
  $('#stat-streak').textContent = String(stats.streak);
  $('#stat-best').textContent = String(stats.best);
  fillPhotoCredit($('#won-credit'), answer, T);
  void renderPortrait($<HTMLCanvasElement>('#won-canvas'), answer).catch(() => {});
  startCountdown($('#stat-next'), day);
  if (live) {
    if (!reduce) gsap.from(panel, { y: 30, opacity: 0, duration: 0.5, ease: 'power3.out' });
    panel.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' });
  }
}

async function share(): Promise<void> {
  // un cuadro por intento: rojo los fallados, verde el acierto (como mucho diez: cabe en un mensaje)
  const grid = state.guesses.map((id) => (id === answer.id ? '🟩' : '🟥')).join('');
  const url = new URL(cluesPath(lang), location.origin).href;
  const text = solved() ? C.shareText(puzzleNumber(day), cluesUsed(), grid, url) : C.shareLost(puzzleNumber(day), grid, url);
  await shareText(text, $('#share-status'), D.copied);
}
