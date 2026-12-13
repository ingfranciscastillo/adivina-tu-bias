// Página del Idol del día: escribes un idol y cada casilla dice si coincide con el de hoy.

import '@fontsource-variable/hubot-sans/standard.css';
import '@fontsource-variable/mona-sans/standard.css';
import '@fontsource/patrick-hand/latin-400.css';
import { gsap } from 'gsap';
import { renderPortrait } from '../halftone.ts';
import { biasPicker } from '../picker.ts';
import { dailyPath, detectLang, STRINGS } from '../i18n.ts';
import { $, applyLang, fillCredits, fillPhotoCredit, loadGameData, modeLinks } from '../page.ts';
import { readJson, recordLoss, recordWin, shareText, startCountdown, writeJson } from './storage.ts';
import {
  COLUMNS, compare, dailyPool, dayNumber, factsOf, idolOfDay, puzzleNumber,
  type Cell, type Column, type Facts,
} from './compare.ts';
import type { Idol, KpoppingFile } from '../types.ts';

const STATE_KEY = 'adivina-tu-bias:diario';
const STATS_KEY = 'adivina-tu-bias:diario-racha';
// en el texto para compartir, como mucho estas filas: más no cabe en un mensaje
const SHARE_ROWS = 8;
// al décimo intento fallado, se pierde
const MAX_TRIES = 10;
const EMOJI: Record<Cell['verdict'], string> = { hit: '🟩', near: '🟨', miss: '🟥', unknown: '⬜' };

interface State { day: number; guesses: string[] }

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lang = detectLang();
const T = STRINGS[lang];
const D = T.daily;
const regionName = new Intl.DisplayNames([lang], { type: 'region' });

applyLang(lang, T, { title: D.title, description: D.description }, dailyPath);
modeLinks(lang);
$('#btn-credits').addEventListener('click', () => $<HTMLDialogElement>('#credits').showModal());

const day = dayNumber();
let kpopping: KpoppingFile | null = null;
let byId = new Map<string, Idol>();
let answer: Idol;
let answerFacts: Facts;
let state: State = { day, guesses: [] };
const misses = () => state.guesses.filter((id) => id !== answer.id).length;
const over = () => solved() || misses() >= MAX_TRIES;

void boot();

async function boot(): Promise<void> {
  const loaded = await loadGameData();
  if (!loaded) {
    for (const el of document.querySelectorAll<HTMLElement>('.daily > section, .daily > form')) el.hidden = true;
    $('#p-error').hidden = false;
    return;
  }
  const { idols } = loaded;
  kpopping = loaded.kpopping;
  byId = new Map(idols.map((i) => [i.id, i]));
  const pool = dailyPool(idols, kpopping);
  answer = idolOfDay(pool, day);
  answerFacts = factsOf(answer, kpopping);
  fillCredits($('#credits-list'), idols, kpopping, T);

  if (puzzleNumber(day) > 1) $('#yesterday').textContent = D.yesterday(idolOfDay(pool, day - 1).stage);
  $('#board-cols').append(...['idol', ...COLUMNS].map((c) => {
    const span = document.createElement('span');
    span.textContent = D.columns[c as Column | 'idol'];
    return span;
  }));

  const input = $<HTMLInputElement>('#who');
  const picker = biasPicker(input, $('#who-list'), idols, (file) => `${import.meta.env.BASE_URL}${file}`, T.notFound);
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

  // la partida de hoy, si ya empezaste: se vuelve a dibujar sin animación
  const saved = readJson<State>(STATE_KEY);
  if (saved?.day === day && Array.isArray(saved.guesses)) {
    for (const id of saved.guesses) {
      const idol = byId.get(id);
      if (idol) guess(idol, false);
    }
  }
  if (!over()) showTriesLeft();
}

function showTriesLeft(): void {
  $('#tries-left').textContent = D.triesLeft(MAX_TRIES - misses());
}

function guess(idol: Idol, live: boolean): void {
  const status = $('#daily-status');
  status.textContent = '';
  if (over()) return;
  if (state.guesses.includes(idol.id) && live) {
    status.textContent = D.already;
    return;
  }
  if (live) {
    state.guesses.push(idol.id);
    writeJson(STATE_KEY, state);
  } else if (!state.guesses.includes(idol.id)) {
    state.guesses.push(idol.id);
  }
  addRow(idol, live);
  if (over()) finish(live);
  else if (live) showTriesLeft();
}

const solved = () => state.guesses.includes(answer.id);

/* ---------- filas ---------- */

function valueOf(idol: Idol, facts: Facts, column: Column): string | null {
  switch (column) {
    case 'group': return idol.groupInfo?.name ?? (idol.group ? null : D.soloist);
    case 'gender': return facts.gender && (facts.gender === 'f' ? D.female : D.male);
    case 'debut': return facts.debut === null ? null : String(facts.debut);
    case 'company': return facts.company;
    case 'nationality': return facts.nationality && facts.nationality.map((c) => regionName.of(c) ?? c).join(', ');
    case 'birth': return facts.birth === null ? null : String(facts.birth);
    case 'height': return facts.height === null ? null : `${facts.height} cm`;
    case 'position': return facts.roles && (facts.roles.map((r) => D.roles[r]).join(', ') || '—');
  }
}

function addRow(idol: Idol, live: boolean): void {
  const facts = factsOf(idol, kpopping);
  const cells = compare(facts, answerFacts);
  const li = document.createElement('li');
  li.className = 'board-row';

  const card = document.createElement('div');
  card.className = 'card mini';
  const cv = document.createElement('canvas');
  cv.width = 120;
  cv.height = 185;
  cv.setAttribute('aria-hidden', 'true');
  const tag = document.createElement('span');
  tag.className = 'tag';
  tag.textContent = idol.stage;
  card.append(cv, tag);
  void renderPortrait(cv, idol, { cell: 4 }).catch(() => {});
  li.append(card);

  for (const column of COLUMNS) {
    const c = cells[column];
    const value = valueOf(idol, facts, column);
    const cell = document.createElement('div');
    // la flecha va de fondo, grande y suave, detrás del valor
    cell.className = `cell ${c.verdict}${c.arrow ? ` ${c.arrow}` : ''}`;
    const text = document.createElement('span');
    text.className = 'value';
    // sin dato: un signo de pregunta
    // "Entertainment" no cabe en la casilla: se abrevia como lo hacen los fans
    text.textContent = (column === 'company' ? value?.replace(/\s+Entertainment$/i, ' Ent.') : value) ?? '?';
    // el lector de pantalla oye la columna, el valor y si coincide
    const sr = document.createElement('span');
    sr.className = 'visually-hidden';
    sr.textContent = `${D.columns[column]}: ${value ?? D.legend.unknown}. ${D.legend[c.verdict]}${c.arrow ? `, ${c.arrow === 'up' ? D.higher : D.lower}` : ''}.`;
    text.setAttribute('aria-hidden', 'true');
    // en pantallas chicas no hay fila de encabezados: cada casilla dice qué columna es
    const label = document.createElement('span');
    label.className = 'label';
    label.setAttribute('aria-hidden', 'true');
    label.textContent = D.columns[column];
    cell.append(label, text, sr);
    li.append(cell);
  }
  $('#board-rows').prepend(li);

  if (live && !reduce) {
    gsap.from(card, { scale: 0.6, rotation: -8, opacity: 0, duration: 0.35, ease: 'back.out(2)' });
    gsap.from(li.querySelectorAll('.cell'), { rotationX: -90, opacity: 0, duration: 0.32, stagger: 0.11, delay: 0.15, ease: 'power2.out' });
  }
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
  $('#won-in').textContent = won ? D.wonIn(state.guesses.length) : D.lostIn(MAX_TRIES);
  $('#stat-streak').textContent = String(stats.streak);
  $('#stat-best').textContent = String(stats.best);
  fillPhotoCredit($('#won-credit'), answer, T);
  void renderPortrait($<HTMLCanvasElement>('#won-canvas'), answer).catch(() => {});
  startCountdown($('#stat-next'), day);
  if (live) {
    // las casillas terminan de girar antes de que aparezca la carta
    const delay = reduce ? 0 : 0.15 + COLUMNS.length * 0.11 + 0.3;
    if (!reduce) gsap.from(panel, { y: 30, opacity: 0, duration: 0.5, delay, ease: 'power3.out' });
    window.setTimeout(() => panel.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }), delay * 1000);
  }
}

async function share(): Promise<void> {
  const rows = state.guesses.map((id) => {
    const idol = byId.get(id);
    if (!idol) return '';
    const cells = compare(factsOf(idol, kpopping), answerFacts);
    return COLUMNS.map((c) => EMOJI[cells[c].verdict]).join('');
  }).filter(Boolean);
  // si son muchas, las primeras y la última
  const grid = rows.length > SHARE_ROWS ? [...rows.slice(0, SHARE_ROWS - 2), '…', rows[rows.length - 1]].join('\n') : rows.join('\n');
  const url = new URL(dailyPath(lang), location.origin).href;
  const text = solved() ? D.shareText(puzzleNumber(day), state.guesses.length, grid, url) : D.shareLost(puzzleNumber(day), grid, url);
  await shareText(text, $('#share-status'), D.copied);
}
