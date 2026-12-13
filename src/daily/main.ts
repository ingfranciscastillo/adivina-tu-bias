// Página del Idol del día: escribes un idol y cada casilla dice si coincide con el de hoy.

import '@fontsource-variable/hubot-sans/standard.css';
import '@fontsource-variable/mona-sans/standard.css';
import '@fontsource/patrick-hand/latin-400.css';
import { gsap } from 'gsap';
import { renderPortrait } from '../halftone.ts';
import { biasPicker } from '../picker.ts';
import { dailyPath, detectLang, langPath, STRINGS } from '../i18n.ts';
import { $, applyLang, fillCredits, fillPhotoCredit, loadGameData } from '../page.ts';
import {
  COLUMNS, compare, dailyPool, dayNumber, factsOf, idolOfDay, nextReset, puzzleNumber,
  type Cell, type Column, type Facts,
} from './compare.ts';
import type { Idol, KpoppingFile } from '../types.ts';

const STATE_KEY = 'adivina-tu-bias:diario';
const STATS_KEY = 'adivina-tu-bias:diario-racha';
// en el texto para compartir, como mucho estas filas: más no cabe en un mensaje
const SHARE_ROWS = 8;
const EMOJI: Record<Cell['verdict'], string> = { hit: '🟩', near: '🟨', miss: '🟥', unknown: '⬜' };
const MARK: Record<Cell['verdict'], string> = { hit: '✓', near: '≈', miss: '✗', unknown: '?' };

interface State { day: number; guesses: string[] }
interface Stats { streak: number; best: number; lastWin: number | null; wins: number }

const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
const lang = detectLang();
const T = STRINGS[lang];
const D = T.daily;
const regionName = new Intl.DisplayNames([lang], { type: 'region' });

applyLang(lang, T, { title: D.title, description: D.description }, dailyPath);
for (const a of document.querySelectorAll<HTMLAnchorElement>('#to-bias, #to-bias-2')) a.href = langPath(lang);
$('#btn-credits').addEventListener('click', () => $<HTMLDialogElement>('#credits').showModal());

const day = dayNumber();
let kpopping: KpoppingFile | null = null;
let byId = new Map<string, Idol>();
let answer: Idol;
let answerFacts: Facts;
let state: State = { day, guesses: [] };
let countdown = 0;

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

  $('#daily-num').textContent = D.number(puzzleNumber(day));
  if (puzzleNumber(day) > 1) $('#yesterday').textContent = D.yesterday(puzzleNumber(day - 1), idolOfDay(pool, day - 1).stage);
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
}

function guess(idol: Idol, live: boolean): void {
  const status = $('#daily-status');
  status.textContent = '';
  if (solved()) return;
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
  if (idol.id === answer.id) win(live);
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
    cell.className = `cell ${c.verdict}`;
    const mark = document.createElement('span');
    mark.className = 'mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = c.arrow === 'up' ? '↑' : c.arrow === 'down' ? '↓' : MARK[c.verdict];
    const text = document.createElement('span');
    text.className = 'value';
    // sin dato: basta con el signo
    // "Entertainment" no cabe en la casilla: se abrevia como lo hacen los fans
    text.textContent = (column === 'company' ? value?.replace(/\s+Entertainment$/i, ' Ent.') : value) ?? '';
    // el lector de pantalla oye la columna, el valor y si coincide
    const sr = document.createElement('span');
    sr.className = 'visually-hidden';
    sr.textContent = `${D.columns[column]}: ${value ?? D.legend.unknown}. ${D.legend[c.verdict]}${c.arrow ? `, ${c.arrow === 'up' ? D.higher : D.lower}` : ''}.`;
    text.setAttribute('aria-hidden', 'true');
    cell.append(mark, text, sr);
    li.append(cell);
  }
  $('#board-rows').prepend(li);

  if (live && !reduce) {
    gsap.from(card, { scale: 0.6, rotation: -8, opacity: 0, duration: 0.35, ease: 'back.out(2)' });
    gsap.from(li.querySelectorAll('.cell'), { rotationX: -90, opacity: 0, duration: 0.32, stagger: 0.11, delay: 0.15, ease: 'power2.out' });
  }
}

/* ---------- acierto ---------- */

function win(live: boolean): void {
  const stats = readJson<Stats>(STATS_KEY) ?? { streak: 0, best: 0, lastWin: null, wins: 0 };
  if (stats.lastWin !== day) {
    stats.streak = stats.lastWin === day - 1 ? stats.streak + 1 : 1;
    stats.best = Math.max(stats.best, stats.streak);
    stats.lastWin = day;
    stats.wins++;
    writeJson(STATS_KEY, stats);
  }
  $('#daily-form').hidden = true;
  const panel = $('#daily-won');
  panel.hidden = false;
  $('#won-name').textContent = D.wonName(answer.stage);
  $('#won-tag').textContent = answer.stage;
  $('#won-in').textContent = D.wonIn(state.guesses.length);
  $('#stat-streak').textContent = String(stats.streak);
  $('#stat-best').textContent = String(stats.best);
  fillPhotoCredit($('#won-credit'), answer, T);
  void renderPortrait($<HTMLCanvasElement>('#won-canvas'), answer).catch(() => {});
  tick();
  clearInterval(countdown);
  countdown = window.setInterval(tick, 1000);
  if (live) {
    // las casillas terminan de girar antes de que aparezca la carta
    const delay = reduce ? 0 : 0.15 + COLUMNS.length * 0.11 + 0.3;
    if (!reduce) gsap.from(panel, { y: 30, opacity: 0, duration: 0.5, delay, ease: 'power3.out' });
    window.setTimeout(() => panel.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center' }), delay * 1000);
  }
}

// cuenta regresiva al próximo idol; al llegar a cero, la página carga el nuevo
function tick(): void {
  const left = nextReset(day) - Date.now();
  if (left <= 0) {
    location.reload();
    return;
  }
  const s = Math.floor(left / 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  $('#stat-next').textContent = `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
}

async function share(): Promise<void> {
  const rows = state.guesses.map((id) => {
    const idol = byId.get(id);
    if (!idol) return '';
    const cells = compare(factsOf(idol, kpopping), answerFacts);
    return COLUMNS.map((c) => EMOJI[cells[c].verdict]).join('');
  }).filter(Boolean);
  // si son muchas, las primeras y la del acierto
  const grid = rows.length > SHARE_ROWS ? [...rows.slice(0, SHARE_ROWS - 2), '…', rows[rows.length - 1]].join('\n') : rows.join('\n');
  const text = D.shareText(puzzleNumber(day), state.guesses.length, grid, new URL(dailyPath(lang), location.origin).href);
  const status = $('#share-status');
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      await navigator.share({ text });
      return;
    }
    await navigator.clipboard.writeText(text);
    status.textContent = D.copied;
  } catch (e) {
    if ((e as Error).name !== 'AbortError') status.textContent = text;
  }
}

/* ---------- almacenamiento ---------- */

function readJson<V>(key: string): V | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as V) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* sin almacenamiento: la partida vale solo para esta visita */ }
}
