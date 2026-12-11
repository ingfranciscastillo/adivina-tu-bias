// Prepara los datos (campos calculados) y arma las preguntas posibles.
// Cada pregunta devuelve true, false o null (dato desconocido: no descarta a nadie).

import type {
  Answerable, Dataset, Group, Idol, IdolRecord, KpoppingFile, PositionClaim, PositionsFile, Question, TraitsFile, UnitsFile,
} from './types.ts';

const regionName = new Intl.DisplayNames(['es'], { type: 'region' });
const country = (code: string) => {
  try { return regionName.of(code) ?? code; } catch { return code; }
};

// Qué tan probable es que alguien piense en este idol antes de responder nada: los más conocidos primero.
// Sin Kpopping, se estima con los artículos de Wikipedia sobre el grupo y sobre el idol (en todos los idiomas).
const wikiPrior = (groupLinks = 0, idolLinks = 0) => (5 + groupLinks) * Math.sqrt(5 + idolLinks);
// Con Kpopping, cuántos fans lo eligieron de bias (suavizado para que los menos conocidos no queden en cero),
// promediado con lo de Wikipedia
const biasPrior = (bias: number) => (1 + bias) ** 0.6;
// una fecha de nacimiento imposible (Wikidata dice 2189 para Daewang) se trata como desconocida:
// si no, arma decenas de preguntas de año que solo separan a ese idol
const plausible = (birth: string | null | undefined) => {
  const y = birth ? Number(birth.slice(0, 4)) : NaN;
  return y >= 1940 && y <= new Date().getFullYear() - 10 ? birth! : null;
};
// tocar un instrumento en la banda también responde "¿toca algún instrumento?"
const PLAYS = /guitar|drum|bass|keyboard|piano/;

export function prepare(
  data: Dataset, positions: PositionsFile | null, traits: TraitsFile | null = null, units: UnitsFile | null = null,
  kpopping: KpoppingFile | null = null,
): Idol[] {
  // Kpopping da el debut oficial (Wikidata a veces da el año en que se formó) y las victorias en programas musicales
  const groups = new Map(data.groups.map((g) => {
    const kg = kpopping?.groups?.[g.wikidata ?? g.id];
    if (!kg) return [g.id, g];
    return [g.id, { ...g, debut: kg.debut ?? g.debut, wins: kg.firstWin ? Math.max(kg.wins, 1) : kg.wins }];
  }));
  const key = (i: { wikidata: string | null; id: string }) => i.wikidata ?? i.id;
  const kp = (i: { wikidata: string | null; id: string }) => kpopping?.idols[key(i)];
  // las de prensa mandan; si no hay, las del perfil de Kpopping, enlazadas a ese perfil
  const sourced = (i: { wikidata: string | null; id: string }): PositionClaim[] | null => {
    const roles = (i.wikidata && positions?.idols[i.wikidata]?.roles.filter((r) => r.source)) || [];
    if (roles.length) return roles;
    const p = kp(i);
    return p?.roles ? p.roles.map((role) => ({ role, source: p.url, outlet: 'Kpopping' })) : null;
  };
  // Kpopping cuenta fans de los idols que tiene; a los demás se les estima en la misma escala desde Wikipedia
  const dupes = new Set(kpopping?.duplicates ?? []);
  // Wikidata a veces tiene dos fichas para la misma persona (Ayaka de NiziU): mismo grupo, cumpleaños y
  // nombre. Queda la más documentada (con Kpopping, foto y más artículos)
  const same = (i: IdolRecord) => i.group && i.birth && `${i.group}|${i.birth}|${(i.hangul ?? i.stage).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')}`;
  const doc = (i: IdolRecord) => (kp(i) ? 100 : 0) + (i.photo ? 10 : 0) + (i.links ?? 0);
  const best = new Map<string, IdolRecord>();
  for (const i of data.idols) {
    const k = same(i);
    if (!k || dupes.has(key(i))) continue;
    const prev = best.get(k);
    if (prev) dupes.add(key(doc(prev) >= doc(i) ? i : prev));
    if (!prev || doc(i) > doc(prev)) best.set(k, i);
  }
  const records = data.idols.filter((i) => !dupes.has(key(i)));
  const linked = records.filter((i) => kp(i));
  const wiki = (i: typeof records[number]) => wikiPrior((i.group && groups.get(i.group)?.links) || 0, i.links);
  const scale = linked.length
    ? linked.reduce((s, i) => s + biasPrior(kp(i)!.bias), 0) / linked.reduce((s, i) => s + wiki(i), 0)
    : 1;
  const unitsOf = (q: string | null, groupQ: string | null | undefined) => {
    if (q && units?.idols[q]) return units.idols[q];
    // su grupo tiene subunidades registradas y no aparece en ninguna
    return groupQ && units?.groups[groupQ]?.length ? [] : null;
  };
  const idols: Idol[] = records.map((i) => {
    const p = kp(i);
    const t = (i.wikidata && traits?.idols[i.wikidata]) || {};
    const group = (i.group && groups.get(i.group)) || null;
    return {
      ...i,
      birth: plausible(i.birth) ?? plausible(p?.birth) ?? null,
      heightCm: i.heightCm ?? p?.heightCm ?? null,
      groupInfo: group,
      gender: p?.gender ?? group?.gender ?? null,
      mbti: p?.mbti ?? null,
      military: served(i, p?.military, p?.gender ?? group?.gender ?? null),
      positions: sourced(i),
      // Wikidata primero (cada dato tiene referencia); Kpopping llena lo que falta
      traits: {
        ...t,
        blood: t.blood ?? p?.blood,
        region: t.region ?? p?.region,
        schools: t.schools ?? p?.schools,
        instrument: p?.roles?.some((r) => PLAYS.test(r)) ? true : t.instrument,
      },
      units: unitsOf(i.wikidata, group?.wikidata),
      groupSize: null,
      foreign: null,
      // los votos de Kpopping se atrasan con los más famosos (BTS Jimin tiene menos que JUST B Jimin):
      // se combinan con Wikipedia, que pesa la fama del grupo y la del idol
      prior: p ? Math.sqrt(biasPrior(p.bias) * wiki(i) * scale) : wiki(i) * scale,
      maknae: null,
      oldest: null,
    };
  });

  const byGroup = new Map<string, Idol[]>();
  for (const i of idols) {
    if (!i.group) continue;
    const list = byGroup.get(i.group) ?? [];
    list.push(i);
    byGroup.set(i.group, list);
  }
  for (const list of byGroup.values()) {
    for (const i of list) i.groupSize = list.length;
    // la nacionalidad de más de la mitad del grupo; quien no la tiene es "de otro país". Nacer en Corea
    // también cuenta como coreano (Yunjin es coreana-estadounidense aunque Wikidata solo diga EE. UU.).
    // Sin mayoría clara (LE SSERAFIM sin Yunjin: dos coreanas y dos japonesas) nadie es "de otro país".
    const from = (i: Idol) => (i.nationality ? new Set([...i.nationality, ...(i.birthCountry === 'KR' ? ['KR'] : [])]) : null);
    const count = new Map<string, number>();
    const known = list.filter((i) => from(i));
    for (const i of known) for (const c of from(i)!) count.set(c, (count.get(c) ?? 0) + 1);
    const [main, votes] = [...count].sort((a, b) => b[1] - a[1])[0] ?? [];
    if (main && list.length > 1 && votes! * 2 > known.length) {
      for (const i of list) {
        const cs = from(i);
        // con dos países, uno el del grupo, la respuesta depende de a quién se le pregunte
        i.foreign = cs ? (!cs.has(main) ? true : cs.size > 1 ? null : false) : null;
      }
    }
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

// Sin registro de Kpopping: las mujeres, los que no son coreanos y los nacidos desde 2000 no lo han hecho
function served(i: { birth: string | null; nationality?: string[] | null }, kp: 'served' | 'serving' | undefined,
  gender: 'f' | 'm' | null): boolean | null {
  if (kp) return true;
  if (gender === 'f') return false;
  if (gender !== 'm') return null;
  if (i.nationality && !i.nationality.includes('KR')) return false;
  return i.birth && Number(i.birth.slice(0, 4)) >= 2000 ? false : null;
}

// una posición actual responde "sí"; una que tuvo antes ("former visual") no se sabe cómo la contaría un fan
const pos = (re: RegExp) => (i: Idol): Answerable => {
  if (!i.positions) return null;
  if (i.positions.some((p) => re.test(p.role) && !/^former /.test(p.role))) return true;
  return i.positions.some((p) => re.test(p.role)) ? null : false;
};
const year = (d: string): number => Number(d.slice(0, 4));

const BIG4 = /^(SM|JYP|YG) Entertainment$|^(HYBE|Big Hit|Pledis|Source Music|Belift Lab|KOZ|ADOR)/i;
const GENERATIONS: [string, number, number][] = [
  ['primera', 1990, 2002], ['segunda', 2003, 2011], ['tercera', 2012, 2017], ['cuarta', 2018, 2022], ['quinta', 2023, 2030],
];
const QUARTERS: [number, number, number, string][] = [
  [1, 1, 3, 'enero y marzo'], [2, 4, 6, 'abril y junio'], [3, 7, 9, 'julio y septiembre'], [4, 10, 12, 'octubre y diciembre'],
];
const HANGUL = /^[\uac00-\ud7a3]+$/;
// signos por elemento; zodiacIndex da 0 = Aries … 11 = Piscis
const ZODIAC: [string, string, number[]][] = [
  ['fuego', 'Aries, Leo o Sagitario', [0, 4, 8]],
  ['tierra', 'Tauro, Virgo o Capricornio', [1, 5, 9]],
  ['aire', 'Géminis, Libra o Acuario', [2, 6, 10]],
  ['agua', 'Cáncer, Escorpio o Piscis', [3, 7, 11]],
];
// día en que empieza cada signo, desde Aries (21 de marzo)
const SIGN_START = [321, 420, 521, 621, 723, 823, 923, 1023, 1122, 1222, 120, 219];
function zodiacIndex(birth: string): number {
  const md = Number(birth.slice(5, 7)) * 100 + Number(birth.slice(8, 10));
  for (let k = 11; k >= 0; k--) {
    const start = SIGN_START[k];
    const next = SIGN_START[(k + 1) % 12];
    if (start < next ? md >= start && md < next : md >= start || md < next) return k;
  }
  return 0;
}
const MONTHS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// Qué tan seguido un fan normal sabe la respuesta. Lo que se ve en el escenario o en el perfil del grupo
// (chico o chica, cuántos son, posición, de dónde es) casi todos lo saben; dónde estudió, si toca un
// instrumento o cuánto mide, pocos. Las raras quedan para desempatar al final.
const KNOWN: [RegExp, number][] = [
  [/^(girl|group-|nat-|maknae|leader|solo|foreign|active|married)/, 1],
  [/^(rapper|main-rapper|vocal|main-vocal|dancer|main-dancer|visual|oldest|military|actor|big4|company-|subunit|prev-group)/, 0.85],
  [/^(debut-|gen-|born-\d)/, 0.8],
  [/^(music-win|wins-|born-h1|born-q|born-m|center|sibling|born-abroad|stage-name)/, 0.55],
  [/^(zodiac-|presenter|from-seoul|from-busan)/, 0.4],
  [/^(model|writer|mbti-|from-|tall-)/, 0.3],
  [/^(instrument|sopa|hanlim|university)/, 0.15],
];
const known = (id: string) => KNOWN.find(([re]) => re.test(id))?.[1] ?? 0.5;

export function buildQuestions(idols: Idol[], groups: Group[]): Question[] {
  const qs: Question[] = [];
  const add = (id: string, text: string, test: Question['test'], family: string | null = null) =>
    qs.push({ id, text, test, family, known: known(id) });

  // Sin preguntas por nombre de grupo ni de agencias chicas: "¿Está en STAYC?" es hacer trampa.
  // Solo rasgos que un fan conoce de su bias sin nombrarlo.
  add('active', '¿Su grupo sigue activo?', (i) => (i.groupInfo ? !i.groupInfo.disbanded : null));
  add('girl', '¿Es una chica?', (i) => (i.gender ? i.gender === 'f' : null));

  // agencias: solo las que tienen varios grupos; una agencia de un solo grupo delata al grupo
  const perCompany = new Map<string, number>();
  for (const g of groups) if (g.company) perCompany.set(g.company, (perCompany.get(g.company) ?? 0) + 1);
  for (const [c, n] of perCompany) {
    if (n < 4) continue;
    add(`company-${c}`, `¿Su agencia es ${c}?`, (i) => (i.groupInfo ? i.groupInfo.company === c : null), 'company');
  }
  add('big4', '¿Su agencia es una de las grandes: SM, JYP, YG o HYBE?', (i) => {
    const c = i.groupInfo?.company;
    return c ? BIG4.test(c) : null;
  });
  const years = (list: (string | null | undefined)[]) => {
    const ys = list.filter((d): d is string => Boolean(d)).map(year);
    return [Math.min(...ys) + 1, Math.max(...ys)];
  };
  // Quien debutó antes en otro grupo (Chaewon en IZ*ONE, 2018, antes que LE SSERAFIM, 2022) puede responder
  // por cualquiera de los dos debuts: entre uno y otro, la pregunta no cuenta.
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const earlier = (i: Idol): string | null => {
    const own = i.groupInfo?.debut;
    if (!own) return null;
    const ds = (i.otherGroups ?? []).map((id) => groupById.get(id)?.debut).filter((d): d is string => Boolean(d) && d! < own);
    return ds.length ? ds.sort()[0] : null;
  };
  const debutTest = (i: Idol, test: (y: number) => boolean): Answerable => {
    const own = i.groupInfo?.debut;
    if (!own) return null;
    const a = test(year(own));
    const first = earlier(i);
    return first && test(year(first)) !== a ? null : a;
  };
  const [d0, d1] = years(groups.map((g) => g.debut));
  for (let y = d0; y <= d1; y++) {
    // "en 2020 o antes" y no "antes de 2021": así no hay duda de si el año del medio cuenta
    add(`debut-${y}`, `¿Su grupo debutó en ${y - 1} o antes?`,
      (i) => debutTest(i, (d) => d < y), 'debut');
  }
  for (const [n, from, to] of GENERATIONS) {
    const span = to >= 2030 ? `debut desde ${from}` : `debut entre ${from} y ${to}`;
    add(`gen-${n}`, `¿Su grupo es de ${n} generación (${span})?`, (i) => debutTest(i, (d) => d >= from && d <= to), 'debut');
  }
  const [b0, b1] = years(idols.map((i) => i.birth));
  for (let y = b0; y <= b1; y++) {
    const line = String((y - 1) % 100).padStart(2, '0');
    add(`born-${y}`, `¿Es ${line} line o mayor? (nació en ${y - 1} o antes)`, (i) => (i.birth ? year(i.birth) < y : null), 'born');
  }
  const month = (i: Idol) => (i.birth ? Number(i.birth.slice(5, 7)) : null);
  // cumpleaños: semestre, trimestre, signo y mes comparten familia para no preguntar cinco veces por lo mismo
  add('born-h1', '¿Cumple años entre enero y junio?', (i) => (i.birth ? month(i)! <= 6 : null), 'month');
  for (const [k, from, to, text] of QUARTERS) {
    add(`born-q${k}`, `¿Cumple años entre ${text}?`, (i) => (i.birth ? month(i)! >= from && month(i)! <= to : null), 'month');
  }
  ZODIAC.forEach(([element, signs, months]) => {
    add(`zodiac-${element}`, `¿Es de un signo de ${element}: ${signs}?`, (i) => {
      if (!i.birth) return null;
      return months.includes(zodiacIndex(i.birth));
    }, 'month');
  });
  MONTHS.forEach((m, k) => {
    add(`born-m${k + 1}`, `¿Cumple años en ${m}?`, (i) => (i.birth ? month(i) === k + 1 : null), 'month');
  });

  for (const c of new Set(idols.flatMap((i) => i.nationality ?? []))) {
    // nació en Corea con otra nacionalidad (Yunjin, Giselle): "¿es de Corea?" depende de a quién se le pregunte
    add(`nat-${c}`, `¿Es de ${country(c)}?`, (i) =>
      i.nationality ? (i.nationality.includes(c) ? true : c === 'KR' && i.birthCountry === 'KR' ? null : false) : null, 'nat');
  }
  add('born-abroad', '¿Nació en un país distinto al de su nacionalidad?', (i) =>
    i.birthCountry && i.nationality ? !i.nationality.includes(i.birthCountry) : null);

  // Un "no" solo vale si en su grupo alguien tiene esa posición: si Kpopping no nombra a ningún visual
  // ni a ningún main vocalist del grupo, no sabemos quién lo es (STAYC tiene solo "vocalist" y "rapper").
  const covered = (re: RegExp) => {
    const test = pos(re);
    const groupsWith = new Set(idols.filter((i) => i.group && test(i) === true).map((i) => i.group!));
    return (i: Idol): Answerable => {
      const v = test(i);
      return v === false && !(i.group && groupsWith.has(i.group)) ? null : v;
    };
  };
  add('leader', '¿Es líder de su grupo?', covered(/^(former )?leader$/));
  add('main-vocal', '¿Es main vocalist?', covered(/^(former )?main vocal/));
  add('vocal', '¿Es main o lead vocalist?', covered(/^(former )?(main|lead) vocal/));
  add('rapper', '¿Rapea en su grupo?', covered(/rapper/));
  add('main-rapper', '¿Es main rapper?', covered(/^(former )?main rapper/));
  add('main-dancer', '¿Es main dancer?', covered(/^(former )?main dancer/));
  add('dancer', '¿Es main o lead dancer?', covered(/^(former )?(main|lead) dancer/));
  add('center', '¿Suele ser center en las coreografías?', covered(/^(former )?center/));
  add('visual', '¿Es visual del grupo?', covered(/^(former )?(visual|face of the group)/));
  add('maknae', '¿Es maknae, la persona más joven del grupo?', (i) => i.maknae);
  add('oldest', '¿Es la persona mayor del grupo?', (i) => i.oldest);
  // alturas: varios cortes en una familia, el motor elige el que mejor separe a los que quedan
  for (const cm of [160, 165, 170, 175, 180]) {
    add(`tall-${cm}`, `¿Mide ${cm} cm o más?`, (i) => (i.heightCm ? i.heightCm >= cm : null), 'height');
  }
  // Wikidata casi nunca registra las subunidades de grupos nuevos (tripleS tiene muchas): que no figure
  // solo cuenta como "no" si alguien lo confirmó a mano o el idol está bien documentado
  // hoy: un grupo anterior ya disuelto (IZ*ONE para Chaewon) va en la pregunta siguiente, no en esta
  const current = (i: Idol) => (i.otherGroups ?? []).filter((id) => {
    const g = groupById.get(id);
    return g && !g.disbanded && !(g.debut && i.groupInfo?.debut && g.debut < i.groupInfo.debut);
  });
  add('subunit', '¿Forma parte hoy de una subunidad o de otro grupo además del suyo?', (i) => {
    if (i.subunit === true || typeof i.subunit === 'string' || current(i).length || i.units?.length) return true;
    if (i.subunit === false || i.units || (i.links ?? 0) >= 10) return false;
    return null;
  });
  add('prev-group', '¿Debutó antes en otro grupo, como uno salido de un programa de supervivencia?', (i) => {
    if (earlier(i)) return true;
    return (i.links ?? 0) >= 10 ? false : null;
  });
  add('solo', '¿Ha lanzado música como solista?', (i) => i.solo);
  add('military', '¿Ya hizo el servicio militar o lo está haciendo?', (i) => i.military);

  // su grupo
  add('group-big', '¿Su grupo es grande, de 7 integrantes o más?', (i) => (i.groupSize ? i.groupSize >= 7 : null), 'size');
  add('group-huge', '¿Su grupo es enorme, de 12 integrantes o más?', (i) => (i.groupSize ? i.groupSize >= 12 : null), 'size');
  add('group-small', '¿Su grupo es chico, de 4 integrantes o menos?', (i) => (i.groupSize ? i.groupSize <= 4 : null), 'size');
  const wins = (i: Idol) => (typeof i.groupInfo?.wins === 'number' ? i.groupInfo.wins : null);
  add('music-win', '¿Su grupo ha ganado en algún programa musical, como Inkigayo o Music Bank?', (i) => {
    const w = wins(i);
    return w === null ? null : w > 0;
  }, 'wins');
  add('wins-10', '¿Su grupo ha ganado 10 o más veces en programas musicales?', (i) => {
    const w = wins(i);
    return w === null ? null : w >= 10;
  }, 'wins');
  add('foreign', '¿Es de un país distinto al de la mayoría de su grupo?', (i) => i.foreign);
  add('stage-name', '¿Su nombre artístico es distinto de su nombre real?', (i) => {
    const real = i.birthName?.replace(/\s/g, '');
    const stage = i.hangul?.replace(/\s/g, '');
    return real && stage && HANGUL.test(real) && HANGUL.test(stage) ? !real.includes(stage) : null;
  });

  // su carrera fuera del grupo
  const tr = (k: keyof Idol['traits']) => (i: Idol): Answerable => {
    const x = i.traits[k];
    return typeof x === 'boolean' ? x : null;
  };
  add('actor', '¿Ha actuado como personaje en un drama o una película?', tr('actor'));
  add('writer', '¿Compone o produce canciones?', tr('writer'));
  add('presenter', '¿Ha conducido algún programa de TV o de radio?', tr('presenter'));
  add('model', '¿Ha trabajado como modelo?', tr('model'));
  add('instrument', '¿Toca algún instrumento, como piano o guitarra?', tr('instrument'));
  add('sibling', '¿Tiene un hermano o hermana que también es famoso?', tr('sibling'));
  add('married', '¿Se ha casado?', tr('married'));

  // de dónde viene
  // nacer fuera de Corea también responde: no nació en Seúl
  const abroad = (i: Idol): Answerable => (i.birthCountry ? (i.birthCountry !== 'KR' ? false : null) : null);
  const region = (r: string) => (i: Idol): Answerable => (i.traits.region ? i.traits.region === r : abroad(i));
  add('from-seoul', '¿Nació en Seúl?', region('Seúl'), 'region');
  add('from-gyeonggi', '¿Nació en Gyeonggi, la provincia que rodea Seúl?', region('Gyeonggi'), 'region');
  add('from-busan', '¿Es de Busan?', region('Busan'), 'region');
  add('from-incheon', '¿Nació en Incheon?', region('Incheon'), 'region');
  add('from-daegu', '¿Nació en Daegu?', region('Daegu'), 'region');
  add('from-gwangju', '¿Nació en Gwangju?', region('Gwangju'), 'region');
  add('from-gyeongsang', '¿Nació en Gyeongsang, el sureste de Corea?', (i) =>
    i.traits.region ? /^Gyeongsang|^Busan$|^Daegu$|^Ulsan$/.test(i.traits.region) : abroad(i), 'region');
  add('sopa', '¿Estudió en SOPA, la escuela de artes escénicas de Seúl?', (i) =>
    i.traits.schools ? i.traits.schools.some((s) => /Artes Escénicas de Seúl|School of Performing Arts Seoul/i.test(s)) : null, 'school');
  add('hanlim', '¿Estudió en Hanlim, la escuela de artes?', (i) =>
    i.traits.schools ? i.traits.schools.some((s) => /Hanlim/i.test(s)) : null, 'school');
  add('university', '¿Fue a la universidad?', (i) => i.traits.university ?? null);
  // el MBTI es tema de conversación entre fans, pero no todos lo saben: cada letra por separado
  const MBTI: [number, string, string][] = [
    [0, 'E', '¿Su MBTI es extrovertido, con E?'],
    [1, 'N', '¿Su MBTI es intuitivo, con N?'],
    [2, 'F', '¿Su MBTI es de sentimiento, con F?'],
    [3, 'J', '¿Su MBTI es de juicio, con J?'],
  ];
  for (const [k, letter, text] of MBTI) {
    add(`mbti-${letter}`, text, (i) => (i.mbti ? i.mbti[k] === letter : null), 'mbti');
  }

  // el motor descarta las que no separan a nadie
  return qs;
}
