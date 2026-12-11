// Motor de adivinanza: cada idol tiene un peso; cada respuesta lo multiplica
// por lo probable que sería esa respuesta si ese idol fuera el bias.

import type { AnswerKey, Idol, Question } from './types.ts';

// [si el dato es verdadero, si el dato es falso]
export const ANSWERS: Record<AnswerKey, readonly [number, number]> = {
  si: [0.85, 0.15],
  prob: [0.72, 0.28],
  nose: [1, 1],
  probno: [0.28, 0.72],
  no: [0.15, 0.85],
};

const ALIVE_RATIO = 0.1; // por debajo de 10 % del mejor peso, la photocard se tacha
// adivina cuando la carta líder reúne la mitad de la probabilidad: con fans que no saben todo,
// esperar al 80 % solo suma preguntas y no acierta más
const GUESS_SHARE = 0.5;
const MAX_TURNS = 25;
// cartas equivocadas antes de rendirse y preguntar quién era; sin tope, pasadas las 25 preguntas
// mostraría una carta tras otra sin fin
const MAX_GUESSES = 4;

export interface LogEntry {
  q: string;
  a: AnswerKey;
}

interface Snapshot {
  w: Float64Array<ArrayBuffer>;
  asked: Set<string>;
  rejected: Set<string>;
  log: LogEntry[];
  current: Question | null;
  turns: number;
  contra: Int16Array<ArrayBuffer>;
}

export interface Status {
  alive: Idol[];
  top: Idol | null;
  share: number;
}

// por debajo de este peso (sobre 1) un idol ya no cambia qué pregunta conviene; se salta para ir rápido
const NEGLIGIBLE = 1e-7;

// qué responde cada idol a cada pregunta; solo quedan las preguntas que separan a alguien de alguien
export interface QuestionTable {
  questions: Question[];
  table: Int8Array[];
}

function column(q: Question, idols: Idol[]): Int8Array | null {
  const col = new Int8Array(idols.length);
  let yes = false;
  let no = false;
  for (let n = 0; n < idols.length; n++) {
    const v = q.test(idols[n]);
    col[n] = v === null ? -1 : v ? 1 : 0;
    if (v === true) yes = true;
    else if (v === false) no = true;
  }
  return yes && no ? col : null;
}

export function questionTable(idols: Idol[], questions: Question[]): QuestionTable {
  const out: QuestionTable = { questions: [], table: [] };
  for (const q of questions) {
    const col = column(q, idols);
    if (col) { out.questions.push(q); out.table.push(col); }
  }
  return out;
}

// lo mismo en tramos de ~10 ms, cediendo el hilo entre uno y otro: en un celular la tabla entera
// toma más de medio segundo y la portada no respondería mientras tanto
export async function questionTableInSlices(idols: Idol[], questions: Question[], pause: () => Promise<void>): Promise<QuestionTable> {
  const out: QuestionTable = { questions: [], table: [] };
  let start = performance.now();
  for (const q of questions) {
    const col = column(q, idols);
    if (col) { out.questions.push(q); out.table.push(col); }
    if (performance.now() - start > 10) {
      await pause();
      start = performance.now();
    }
  }
  return out;
}

export class Game {
  readonly idols: Idol[];
  readonly questions: Question[];
  // respuesta de cada pregunta para cada idol, calculada una vez: 1 sí, 0 no, -1 no se sabe
  private readonly table: Int8Array[];
  private readonly baseRates: Float64Array;
  private readonly index = new Map<string, number>();
  private readonly qIndex = new Map<string, number>();
  w: Float64Array<ArrayBuffer> = new Float64Array(0);
  // cuántas respuestas firmes ("Sí" o "No") contradice cada idol
  contra: Int16Array<ArrayBuffer> = new Int16Array(0);
  asked = new Set<string>();
  rejected = new Set<string>();
  history: Snapshot[] = [];
  log: LogEntry[] = [];
  current: Question | null = null;
  turns = 0;

  constructor(idols: Idol[], questions: Question[] | QuestionTable) {
    this.idols = idols;
    idols.forEach((i, n) => this.index.set(i.id, n));
    const { questions: kept, table } = Array.isArray(questions) ? questionTable(idols, questions) : questions;
    this.questions = kept;
    this.table = table;
    kept.forEach((q, n) => this.qIndex.set(q.id, n));
    // proporción de "sí" entre los idols que tienen el dato
    this.baseRates = Float64Array.from(this.table, (col) => {
      let yes = 0;
      let known = 0;
      for (const v of col) if (v >= 0) { known++; yes += v; }
      return known ? yes / known : 0.5;
    });
    this.reset();
  }

  reset(): void {
    this.w = Float64Array.from(this.idols, (i) => i.prior);
    this.contra = new Int16Array(this.idols.length);
    this.normalize();
    this.asked = new Set();
    this.rejected = new Set();
    this.history = [];
    this.log = [];
    this.current = null;
    this.turns = 0;
  }

  private snapshot(): void {
    this.history.push({
      w: this.w.slice(),
      asked: new Set(this.asked),
      rejected: new Set(this.rejected),
      log: [...this.log],
      current: this.current,
      turns: this.turns,
      contra: this.contra.slice(),
    });
  }

  undo(): boolean {
    const s = this.history.pop();
    if (!s) return false;
    this.w = s.w;
    this.asked = s.asked;
    this.rejected = s.rejected;
    this.log = s.log;
    this.current = s.current;
    this.turns = s.turns;
    this.contra = s.contra;
    return true;
  }

  private total(): number {
    let t = 0;
    for (const v of this.w) t += v;
    return t;
  }

  private normalize(): void {
    const t = this.total();
    if (t <= 0) return;
    for (let n = 0; n < this.w.length; n++) this.w[n] /= t;
  }

  status(): Status {
    const order = this.idols.map((_, n) => n).sort((a, b) => this.w[b] - this.w[a]);
    const max = this.w[order[0]] ?? 0;
    const alive: Idol[] = [];
    for (const n of order) {
      const wn = this.w[n];
      if (wn <= 0 || wn < max * ALIVE_RATIO) break;
      if (!this.rejected.has(this.idols[n].id)) alive.push(this.idols[n]);
    }
    const t = this.total();
    const top = alive[0] ?? null;
    return { alive, top, share: top && t ? this.w[this.index.get(top.id)!] / t : 0 };
  }

  nextQuestion(): Question | null {
    const t = this.total();
    const active: number[] = [];
    for (let n = 0; n < this.w.length; n++) if (this.w[n] > NEGLIGIBLE * t) active.push(n);
    const famCount = new Map<string, number>();
    for (const id of this.asked) {
      const f = this.questions[this.qIndex.get(id) ?? -1]?.family;
      if (f) famCount.set(f, (famCount.get(f) ?? 0) + 1);
    }
    const fits = this.bestFits();
    // las preguntas cuya respuesta ya se deduce se saltan mientras quede alguna que separe a los que
    // mejor calzan. Si no queda ninguna, se usan igual: si hubo una respuesta equivocada, son las
    // que permiten corregirla.
    const open = this.questions.some((q, k) => !this.asked.has(q.id) && !this.settled(this.table[k], fits));
    const cands: { q: Question; score: number }[] = [];
    this.questions.forEach((q, k) => {
      if (this.asked.has(q.id)) return;
      const col = this.table[k];
      if (open && this.settled(col, fits)) return;
      let pt = 0;
      let pf = 0;
      for (const n of active) {
        const v = col[n];
        if (v === 1) pt += this.w[n];
        else if (v === 0) pf += this.w[n];
      }
      if (pt <= 0 || pf <= 0) return;
      // las preguntas de una misma familia (años, agencia…) pierden puntos si ya salió una
      const fam = q.family ? famCount.get(q.family) ?? 0 : 0;
      const score = (Math.min(pt, pf) / (pt + pf)) * ((pt + pf) / t) * 0.5 ** fam * q.known;
      if (score > 1e-4) cands.push({ q, score });
    });
    if (!cands.length) return null;
    cands.sort((a, b) => b.score - a.score);
    // sorteo entre las que separan casi igual de bien, para que cada partida sea distinta.
    // Al principio hay muchas igual de útiles y el margen es más ancho; después se afina.
    const margin = this.turns < 3 ? 0.55 : 0.8;
    const near = cands.filter((c) => c.score >= cands[0].score * margin);
    let r = Math.random() * near.reduce((s, c) => s + c.score, 0);
    for (const c of near) if ((r -= c.score) <= 0) return c.q;
    return near[0].q;
  }

  ask(q: Question): void {
    this.current = q;
  }

  answer(key: AnswerKey): void {
    const q = this.current;
    if (!q) return;
    const [ifTrue, ifFalse] = ANSWERS[key];
    this.snapshot();
    if (key !== 'nose') {
      const k = this.qIndex.get(q.id)!;
      const col = this.table[k];
      // dato desconocido: la respuesta vale lo que valdría para un idol cualquiera con el dato conocido.
      // Si no, quien no tiene el dato le ganaría a quien tiene un "sí" confirmado.
      const p = this.baseRates[k];
      const ifUnknown = p * ifTrue + (1 - p) * ifFalse;
      for (let n = 0; n < this.w.length; n++) {
        const v = col[n];
        this.w[n] *= v < 0 ? ifUnknown : v ? ifTrue : ifFalse;
        // una respuesta firme contraria al dato cuenta como contradicción
        if ((key === 'si' && v === 0) || (key === 'no' && v === 1)) this.contra[n]++;
      }
      this.normalize();
    }
    this.asked.add(q.id);
    this.log.push({ q: q.id, a: key });
    this.turns++;
    this.current = null;
  }

  // los idols que menos respuestas firmes contradicen (sin los ya descartados): con respuestas
  // sin errores, los que calzan con todo; si hubo un error, los que calzan con todo menos eso
  private bestFits(): number[] {
    let min = Infinity;
    for (let n = 0; n < this.idols.length; n++) {
      if (this.w[n] > 0 && !this.rejected.has(this.idols[n].id) && this.contra[n] < min) min = this.contra[n];
    }
    const out: number[] = [];
    for (let n = 0; n < this.idols.length; n++) {
      if (this.w[n] > 0 && this.contra[n] === min && !this.rejected.has(this.idols[n].id)) out.push(n);
    }
    return out;
  }

  // la respuesta ya se deduce: todos los que mejor calzan responderían lo mismo.
  // P. ej., tras "Sí" a "¿nació en 2004 o antes?", "¿nació en 2008 o antes?" no enseña nada.
  private settled(col: Int8Array, fits: number[]): boolean {
    let yes = false;
    let no = false;
    for (const n of fits) {
      if (col[n] === 1) yes = true;
      else if (col[n] === 0) no = true;
      if (yes && no) return false;
    }
    return true;
  }

  reject(id: string): void {
    this.snapshot();
    this.w[this.index.get(id)!] = 0;
    this.rejected.add(id);
    this.normalize();
  }

  outOfGuesses(): boolean {
    return this.rejected.size >= MAX_GUESSES;
  }

  shouldGuess(): boolean {
    const s = this.status();
    if (!s.top) return false;
    if (s.alive.length === 1) return true;
    if (s.share >= GUESS_SHARE && this.turns >= 3) return true;
    return this.turns >= MAX_TURNS;
  }
}
