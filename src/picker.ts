// Buscador de bias: un campo con sugerencias propias (el <datalist> nativo se ve y se comporta
// distinto en cada celular). Busca sin tildes ni mayúsculas por nombre artístico, nombre real,
// hangul y grupo, y acepta varias palabras: "karina aespa", "jimin bts".
// Sigue el patrón combobox de ARIA: flechas, Enter, Escape, y el lector de pantalla oye la opción activa.

import type { Idol } from './types.ts';

const MAX = 8;
// escribir el nombre de un grupo muestra a todo el grupo, aunque pase de 8 (LOONA tiene 11 en el juego)
const MAX_GROUP = 24;

const norm = (s: string): string =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

interface Entry {
  idol: Idol;
  label: string;
  stage: string;
  words: string[];
  hangul: string;
  group: string;
  // fama para desempatar: artículos de Wikipedia en otros idiomas (Kpopping solo cuenta a sus usuarios)
  fame: number;
}

export const pickerLabel = (i: Idol): string => (i.groupInfo ? `${i.stage} (${i.groupInfo.name})` : i.stage);

export interface Picker {
  selected: () => Idol | null;
  clear: () => void;
}

// hangul: false en Pistas del día, donde el nombre en hangul es una pista: el buscador no lo muestra ni lo busca
export function biasPicker(input: HTMLInputElement, list: HTMLElement, idols: Idol[], photoUrl: (file: string) => string,
  notFound: string, { hangul = true }: { hangul?: boolean } = {}): Picker {
  const noHangul = (w: string) => hangul || !/\p{Script=Hangul}/u.test(w);
  const entries: Entry[] = idols.map((idol) => {
    const stage = norm(idol.stage);
    // a los solistas también se los encuentra por su grupo anterior ("loona" muestra a Chuu)
    const group = norm(idol.groupInfo?.name ?? idol.formerGroup ?? '');
    return {
      idol,
      label: pickerLabel(idol),
      stage,
      group,
      hangul: hangul ? (idol.hangul ?? '').replace(/\s+/g, '') : '',
      fame: 8 * Math.log2(1 + (idol.links ?? 0)) + 3 * Math.log2(1 + idol.prior),
      // también el nombre pegado ("gowon" encuentra a "Go Won") y los otros nombres de Kpopping ("Olivia Hye")
      words: [stage, stage.replace(/ /g, ''), norm(idol.birthName ?? ''), group, ...idol.aliases.filter(noHangul).map(norm)].join(' ').split(' ').filter(Boolean),
    };
  });
  const byLabel = new Map(entries.map((e) => [norm(e.label), e.idol]));
  const byStage = new Map<string, Idol[]>();
  for (const e of entries) byStage.set(e.stage, [...(byStage.get(e.stage) ?? []), e.idol]);

  let picked: Idol | null = null;
  let results: Entry[] = [];
  let active = -1;

  function search(raw: string): Entry[] {
    const q = norm(raw);
    const compact = raw.replace(/\s+/g, '');
    if (!q && !compact) return [];
    const tokens = q.split(' ').filter(Boolean);
    const scored: [number, Entry][] = [];
    for (const e of entries) {
      const hangulHit = compact.length > 0 && e.hangul.includes(compact);
      // cada palabra escrita tiene que ser el comienzo de alguna palabra del idol
      const wordsHit = tokens.length > 0 && tokens.every((t) => e.words.some((w) => w.startsWith(t)));
      if (!hangulHit && !wordsHit) continue;
      let score = hangulHit ? 60 : 0;
      if (e.stage === q) score += 100;
      else if (e.stage.startsWith(q)) score += 60;
      else if (e.stage.split(' ').some((w) => w.startsWith(tokens[0] ?? '\0'))) score += 35;
      if (e.group && q.startsWith(e.group)) score += 8;
      scored.push([score + e.fame, e]);
    }
    const max = entries.some((e) => e.group === q) ? MAX_GROUP : MAX;
    return scored.sort((a, b) => b[0] - a[0] || a[1].idol.stage.localeCompare(b[1].idol.stage)).slice(0, max).map(([, e]) => e);
  }

  function setActive(n: number): void {
    active = n;
    const items = list.children;
    for (let k = 0; k < items.length; k++) items[k].setAttribute('aria-selected', String(k === n));
    if (n >= 0) {
      input.setAttribute('aria-activedescendant', items[n].id);
      items[n].scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function open(show: boolean): void {
    list.hidden = !show;
    input.setAttribute('aria-expanded', String(show));
    if (!show) setActive(-1);
  }

  function render(): void {
    list.replaceChildren();
    results.forEach((e, k) => {
      const li = document.createElement('li');
      li.id = `${list.id}-${k}`;
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', 'false');
      const thumb = document.createElement('span');
      thumb.className = 'pick-thumb';
      thumb.style.background = e.idol.color ?? 'var(--sleeve)';
      if (e.idol.photo?.file) {
        const img = new Image();
        img.src = photoUrl(e.idol.photo.file);
        img.alt = '';
        img.loading = 'lazy';
        img.decoding = 'async';
        thumb.append(img);
      }
      const text = document.createElement('span');
      const name = document.createElement('b');
      name.textContent = e.idol.stage;
      const meta = document.createElement('small');
      meta.textContent = [e.idol.groupInfo?.name, hangul && e.idol.hangul].filter(Boolean).join(' · ');
      text.append(name, meta);
      li.append(thumb, text);
      // mousedown sin foco: el campo no pierde el foco antes del clic
      li.addEventListener('mousedown', (ev) => ev.preventDefault());
      li.addEventListener('click', () => choose(k));
      list.append(li);
    });
    if (!results.length) {
      const li = document.createElement('li');
      li.className = 'pick-empty';
      li.textContent = notFound;
      list.append(li);
    }
    open(true);
  }

  function choose(k: number): void {
    const e = results[k];
    if (!e) return;
    picked = e.idol;
    input.value = e.label;
    open(false);
    input.dispatchEvent(new CustomEvent('bias-picked', { detail: e.idol }));
  }

  input.addEventListener('input', () => {
    picked = null;
    results = search(input.value);
    if (input.value.trim()) render();
    else open(false);
  });
  input.addEventListener('keydown', (ev) => {
    if (list.hidden && ev.key === 'ArrowDown' && input.value.trim()) {
      results = search(input.value);
      render();
      setActive(0);
      ev.preventDefault();
      return;
    }
    if (list.hidden) return;
    if (ev.key === 'ArrowDown') setActive(Math.min(active + 1, results.length - 1));
    else if (ev.key === 'ArrowUp') setActive(Math.max(active - 1, 0));
    else if (ev.key === 'Enter' && active >= 0) choose(active);
    else if (ev.key === 'Escape') open(false);
    else return;
    ev.preventDefault();
  });
  input.addEventListener('blur', () => open(false));

  return {
    // lo elegido de la lista o, si lo escribió completo sin elegir, el que coincide sin dudas
    selected: () => {
      if (picked) return picked;
      const q = norm(input.value);
      const same = byStage.get(q);
      return byLabel.get(q) ?? (same?.length === 1 ? same[0] : null);
    },
    clear: () => {
      picked = null;
      input.value = '';
      open(false);
    },
  };
}
