// Motor de adivinanza: cada idol tiene un peso; cada respuesta lo multiplica
// por lo probable que sería esa respuesta si ese idol fuera el bias.

import type { AnswerKey, Idol, Question } from './types.ts';

// [si el dato es verdadero, si el dato es falso]
export const ANSWERS: Record<AnswerKey, readonly [number, number]> = {
  si: [0.92, 0.08],
  prob: [0.72, 0.28],
  nose: [1, 1],
  probno: [0.28, 0.72],
  no: [0.08, 0.92],
};

const ALIVE_RATIO = 0.1; // por debajo de 10 % del mejor peso, la photocard se tacha
const GUESS_SHARE = 0.8;
const MAX_TURNS = 20;

export interface LogEntry {
  q: string;
  a: AnswerKey;
}

interface Snapshot {
  w: Map<string, number>;
  asked: Set<string>;
  rejected: Set<string>;
  log: LogEntry[];
  current: Question | null;
  turns: number;
}

export interface Status {
  alive: Idol[];
  top: Idol | null;
  share: number;
}

export class Game {
  readonly idols: Idol[];
  readonly questions: Question[];
  w = new Map<string, number>();
  asked = new Set<string>();
  rejected = new Set<string>();
  history: Snapshot[] = [];
  log: LogEntry[] = [];
  current: Question | null = null;
  turns = 0;

  constructor(idols: Idol[], questions: Question[]) {
    this.idols = idols;
    this.questions = questions;
    this.reset();
  }

  reset(): void {
    this.w = new Map(this.idols.map((i) => [i.id, 1]));
    this.asked = new Set();
    this.rejected = new Set();
    this.history = [];
    this.log = [];
    this.current = null;
    this.turns = 0;
  }

  private snapshot(): void {
    this.history.push({
      w: new Map(this.w),
      asked: new Set(this.asked),
      rejected: new Set(this.rejected),
      log: [...this.log],
      current: this.current,
      turns: this.turns,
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
    return true;
  }

  private weight(id: string): number {
    return this.w.get(id) ?? 0;
  }

  private total(): number {
    let t = 0;
    for (const v of this.w.values()) t += v;
    return t;
  }

  private normalize(): void {
    const t = this.total();
    if (t <= 0) return;
    for (const [k, v] of this.w) this.w.set(k, v / t);
  }

  status(): Status {
    const ranked = this.idols
      .map((idol) => ({ idol, w: this.weight(idol.id) }))
      .sort((a, b) => b.w - a.w);
    const max = ranked[0]?.w ?? 0;
    const alive = ranked
      .filter((r) => r.w > 0 && r.w >= max * ALIVE_RATIO && !this.rejected.has(r.idol.id))
      .map((r) => r.idol);
    const t = this.total();
    const top = alive[0] ?? null;
    return { alive, top, share: top && t ? this.weight(top.id) / t : 0 };
  }

  private familyCount(family: string): number {
    let n = 0;
    for (const q of this.questions) if (q.family === family && this.asked.has(q.id)) n++;
    return n;
  }

  nextQuestion(): Question | null {
    const t = this.total();
    const cands: { q: Question; score: number }[] = [];
    for (const q of this.questions) {
      if (this.asked.has(q.id)) continue;
      let pt = 0;
      let pf = 0;
      for (const idol of this.idols) {
        const wi = this.weight(idol.id);
        if (!wi) continue;
        const v = q.test(idol);
        if (v === true) pt += wi;
        else if (v === false) pf += wi;
      }
      if (pt <= 0 || pf <= 0) continue;
      // las preguntas de una misma familia (años, agencia…) pierden puntos si ya salió una
      const fam = q.family ? this.familyCount(q.family) : 0;
      const score = (Math.min(pt, pf) / (pt + pf)) * ((pt + pf) / t) * 0.55 ** fam;
      if (score > 0.005) cands.push({ q, score });
    }
    if (!cands.length) return null;
    cands.sort((a, b) => b.score - a.score);
    // entre las preguntas casi igual de buenas, una al azar para que cada partida sea distinta
    const near = cands.filter((c) => c.score >= cands[0].score - 0.03);
    return near[Math.floor(Math.random() * near.length)].q;
  }

  // proporción de "sí" entre los idols que tienen el dato
  private baseRates = new Map<string, number>();
  private baseRate(q: Question): number {
    let p = this.baseRates.get(q.id);
    if (p === undefined) {
      let yes = 0;
      let known = 0;
      for (const idol of this.idols) {
        const v = q.test(idol);
        if (v === null) continue;
        known++;
        if (v) yes++;
      }
      p = known ? yes / known : 0.5;
      this.baseRates.set(q.id, p);
    }
    return p;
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
      // dato desconocido: la respuesta vale lo que valdría para un idol cualquiera con el dato conocido.
      // Si no, quien no tiene el dato le ganaría a quien tiene un "sí" confirmado.
      const p = this.baseRate(q);
      const ifUnknown = p * ifTrue + (1 - p) * ifFalse;
      for (const idol of this.idols) {
        const v = q.test(idol);
        this.w.set(idol.id, this.weight(idol.id) * (v === null ? ifUnknown : v ? ifTrue : ifFalse));
      }
      this.normalize();
    }
    this.asked.add(q.id);
    this.log.push({ q: q.id, a: key });
    this.turns++;
    this.current = null;
  }

  reject(id: string): void {
    this.snapshot();
    this.w.set(id, 0);
    this.rejected.add(id);
    this.normalize();
  }

  shouldGuess(): boolean {
    const s = this.status();
    if (!s.top) return false;
    if (s.alive.length === 1) return true;
    if (s.share >= GUESS_SHARE && this.turns >= 3) return true;
    return this.turns >= MAX_TURNS;
  }
}
