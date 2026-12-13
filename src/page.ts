// Piezas que comparten las páginas del sitio (Adivina tu bias, Idol del día, Pistas del día): textos fijos, selector de idioma,
// créditos y carga de datos.

import { prepare } from './questions.ts';
import { LANG_NAMES, cluesPath, dailyPath, langPath, saveLang, type Lang, type Strings } from './i18n.ts';
import type { Dataset, Idol, KpoppingFile, PositionsFile, TraitsFile, UnitsFile } from './types.ts';

export function $<T extends Element = HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`Falta el elemento ${sel}`);
  return el;
}

export function link(href: string, text: string): HTMLAnchorElement {
  const a = document.createElement('a');
  a.href = href;
  a.textContent = text;
  a.rel = 'noopener';
  a.target = '_blank';
  return a;
}

// textos fijos de la página: cada elemento dice qué texto lleva con data-i18n (contenido),
// data-i18n-label (aria-label), data-i18n-placeholder o data-i18n-title. Busca la clave en `texts`
// ("answers.si" entra en objetos anidados)
export function applyLang(lang: Lang, texts: object, head: { title: string; description: string },
  pathFor: (lang: Lang) => string): void {
  document.documentElement.lang = lang;
  document.title = head.title;
  document.querySelector('meta[name="description"]')?.setAttribute('content', head.description);
  const text = (key: string | undefined) => {
    const v = key ? (key.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], texts)) : null;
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
  // cambiar de idioma recarga: todo se arma en el idioma elegido
  select.addEventListener('change', () => {
    const next = select.value as Lang;
    saveLang(next);
    location.assign(new URL(pathFor(next), location.origin));
  });
}

// crédito de la foto bajo la carta revelada: autor, fuente, licencia y cambios, como piden las licencias CC
export function fillPhotoCredit(el: HTMLElement, idol: Idol, T: Strings): void {
  el.replaceChildren();
  const c = idol.photo?.credit;
  if (!c) return;
  el.append(link(c.url, T.photo), T.photoCredit(c.author),
    c.licenseUrl ? link(c.licenseUrl, c.license) : c.license, T.photoCreditEnd);
}

export function fillCredits(ul: HTMLElement, idols: Idol[], kpopping: KpoppingFile | null, T: Strings): void {
  const item = (...parts: (string | Node)[]) => {
    const li = document.createElement('li');
    li.append(...parts);
    ul.append(li);
  };
  if (idols.some((i) => i.positions)) item(T.creditsPositions);
  // la atribución "Data provided by Kpopping" va en inglés en todos los idiomas, como la piden
  if (kpopping) {
    item('Data provided by Kpopping: ', T.creditsKpopping,
      link('https://kpopping.com/devs/downloads', T.publicExport(kpopping.release)), T.from, link('https://kpopping.com', 'kpopping.com'), '.');
  }
  if (idols.some((i) => i.photo)) item(T.creditsPhotos);
  if (idols.some((i) => !i.photo)) item(T.creditsSilhouettes);
}

export interface GameData {
  data: Dataset;
  idols: Idol[];
  kpopping: KpoppingFile | null;
}

// idols.json es obligatorio; sin los demás archivos el juego sigue con menos datos. null si no cargó
export async function loadGameData(): Promise<GameData | null> {
  let data: Dataset;
  try {
    const res = await fetch(`${import.meta.env.BASE_URL}data/idols.json`);
    if (!res.ok) throw new Error(String(res.status));
    data = (await res.json()) as Dataset;
  } catch {
    return null;
  }
  const optional = <T>(file: string) => fetch(`${import.meta.env.BASE_URL}data/${file}`)
    .then((r) => (r.ok ? (r.json() as Promise<T>) : null))
    .catch(() => null);
  const [positions, traits, units, kpopping] = await Promise.all([
    optional<PositionsFile>('positions.json'), optional<TraitsFile>('traits.json'), optional<UnitsFile>('units.json'),
    optional<KpoppingFile>('kpopping.json'),
  ]);
  return { data, idols: prepare(data, positions, traits, units, kpopping), kpopping };
}

// los enlaces a cada juego (pestañas, logo, botones) apuntan a la versión en el idioma de la página
const MODE_PATH = { bias: langPath, daily: dailyPath, clues: cluesPath } as const;
export function modeLinks(lang: Lang): void {
  for (const a of document.querySelectorAll<HTMLAnchorElement>('a[data-mode]')) {
    const path = MODE_PATH[a.dataset.mode as keyof typeof MODE_PATH];
    if (path) a.href = path(lang);
  }
}
