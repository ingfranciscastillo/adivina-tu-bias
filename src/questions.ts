// Prepara los datos (campos calculados) y arma las preguntas posibles.
// Cada pregunta devuelve true, false o null (dato desconocido: no descarta a nadie).

import type { Answerable, Dataset, Group, Idol, PositionsFile, Question } from './types.ts';

const COUNTRY: Record<string, string> = {
  KR: 'Corea del Sur', JP: 'Japón', TW: 'Taiwán', CN: 'China', HK: 'Hong Kong', TH: 'Tailandia',
  US: 'Estados Unidos', CA: 'Canadá', AU: 'Australia', NZ: 'Nueva Zelanda', ID: 'Indonesia',
  VN: 'Vietnam', PH: 'Filipinas', MY: 'Malasia', DE: 'Alemania',
};

export function prepare(data: Dataset, positions: PositionsFile | null): Idol[] {
  const groups = new Map(data.groups.map((g) => [g.id, g]));
  const sourced = (qid: string | null) => {
    const roles = (qid && positions?.idols[qid]?.roles.filter((r) => r.source)) || [];
    return roles.length ? roles : null;
  };
  const idols: Idol[] = data.idols.map((i) => ({
    ...i,
    groupInfo: (i.group && groups.get(i.group)) || null,
    positions: sourced(i.wikidata),
    maknae: null,
    oldest: null,
  }));

  const byGroup = new Map<string, Idol[]>();
  for (const i of idols) {
    if (!i.group) continue;
    const list = byGroup.get(i.group) ?? [];
    list.push(i);
    byGroup.set(i.group, list);
  }
  for (const list of byGroup.values()) {
    if (!list.every((i) => i.birth)) continue; // falta una fecha: maknae queda desconocido
    for (const i of list) {
      i.maknae = false;
      i.oldest = false;
    }
    const sorted = [...list].sort((a, b) => (a.birth ?? '').localeCompare(b.birth ?? ''));
    sorted[0].oldest = true;
    sorted[sorted.length - 1].maknae = true;
  }
  return idols;
}

const pos = (re: RegExp) => (i: Idol): Answerable =>
  i.positions ? i.positions.some((p) => re.test(p.role)) : null;
const year = (d: string): number => Number(d.slice(0, 4));

export function buildQuestions(idols: Idol[], groups: Group[]): Question[] {
  const qs: Question[] = [];
  const add = (id: string, text: string, test: Question['test'], family: string | null = null) =>
    qs.push({ id, text, test, family });

  for (const g of groups) add(`group-${g.id}`, `¿Está en ${g.name}?`, (i) => i.group === g.id);
  add('girl', '¿Es una chica?', (i) => (i.groupInfo?.gender ? i.groupInfo.gender === 'f' : null));

  const companies = new Set(groups.map((g) => g.company).filter((c): c is string => Boolean(c)));
  for (const c of companies) {
    add(`company-${c}`, `¿Su agencia es ${c}?`, (i) => (i.groupInfo ? i.groupInfo.company === c : null), 'company');
  }
  for (let y = 2008; y <= 2025; y++) {
    add(`debut-${y}`, `¿Su grupo debutó antes de ${y}?`,
      (i) => (i.groupInfo?.debut ? year(i.groupInfo.debut) < y : null), 'debut');
  }
  for (let y = 1988; y <= 2009; y++) {
    add(`born-${y}`, `¿Nació antes de ${y}?`, (i) => (i.birth ? year(i.birth) < y : null), 'born');
  }
  add('born-h1', '¿Cumple años entre enero y junio?', (i) => (i.birth ? Number(i.birth.slice(5, 7)) <= 6 : null));

  for (const c of new Set(idols.flatMap((i) => i.nationality ?? []))) {
    add(`nat-${c}`, `¿Es de ${COUNTRY[c] ?? c}?`, (i) => (i.nationality ? i.nationality.includes(c) : null), 'nat');
  }
  add('born-abroad', '¿Nació en un país distinto al de su nacionalidad?', (i) =>
    i.birthCountry && i.nationality ? !i.nationality.includes(i.birthCountry) : null);

  add('leader', '¿Es líder de su grupo?', pos(/leader/));
  add('main-vocal', '¿Es main vocalist?', pos(/main vocal/));
  add('vocal', '¿Es main o lead vocalist?', pos(/(main|lead) vocal/));
  add('rapper', '¿Rapea en su grupo?', pos(/rapper/));
  add('main-rapper', '¿Es main rapper?', pos(/main rapper/));
  add('main-dancer', '¿Es main dancer?', pos(/main dancer/));
  add('dancer', '¿Es main o lead dancer?', pos(/(main|lead) dancer/));
  add('center', '¿Suele ser center en las coreografías?', pos(/center/));
  add('visual', '¿Es visual del grupo?', pos(/visual/));
  add('maknae', '¿Es maknae, la persona más joven del grupo?', (i) => i.maknae);
  add('oldest', '¿Es la persona mayor del grupo?', (i) => i.oldest);
  add('tall', 'Según su perfil oficial, ¿mide 166 cm o más?', (i) => (i.heightCm ? i.heightCm >= 166 : null));
  add('subunit', '¿Forma parte de una subunidad?', (i) => typeof i.subunit === 'string');
  add('solo', '¿Ha lanzado música como solista?', (i) => i.solo);

  // solo sirven las preguntas que separan a alguien de alguien
  return qs.filter((q) => {
    const vals = idols.map(q.test);
    return vals.includes(true) && vals.includes(false);
  });
}
