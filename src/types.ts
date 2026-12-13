// Forma de public/data/idols.json y de los datos ya preparados para el juego.

export type CountryCode = string;

export interface PhotoCredit {
  author: string;
  license: string;
  licenseUrl: string | null;
  // página del archivo en Wikimedia Commons
  url: string;
}

// Lo escribe scripts/photos.ts; no se edita a mano.
export interface Photo {
  file: string;
  // título del archivo en Commons, p. ej. "File:Nayeon in November 2025.png"
  source: string;
  // photoPick con el que se recortó; si cambia, el script vuelve a recortar
  pick?: string;
  credit: PhotoCredit;
}

export type PhotoCrop = 'attention' | 'entropy' | 'north' | 'center';

// Ajustes manuales para scripts/photos.ts
export interface PhotoPick {
  // usar este archivo de Commons en vez del que indica Wikidata
  file?: string;
  // la foto disponible no muestra la cara (un logo, un escenario a oscuras): mejor la silueta
  none?: boolean;
  // cómo recortar al formato de photocard; por defecto 'attention' (la zona con más detalle)
  crop?: PhotoCrop;
  // acercar: 2 = la mitad del encuadre máximo
  zoom?: number;
  // dónde está la cara, en fracción del ancho y alto de la foto original: [0.5, 0.3]
  focus?: [number, number];
}

export interface Group {
  id: string;
  name: string;
  gender: 'f' | 'm' | null;
  debut: string | null;
  company: string | null;
  wikidata: string | null;
  // fecha de disolución; null = sigue activo (o no lo sabemos)
  disbanded?: string | null;
  // artículos de Wikipedia sobre el grupo, en todos los idiomas: mide qué tan conocido es
  links?: number;
  // victorias en programas musicales según Kpopping; null o ausente = no se sabe
  wins?: number | null;
}

export interface IdolRecord {
  id: string;
  wikidata: string | null;
  stage: string;
  hangul?: string;
  birthName?: string;
  // grupo principal (el más conocido); otherGroups: subunidades y otros grupos en los que está hoy
  // null = solista: no está hoy en ningún grupo (IU, o Chuu después de LOONA)
  group: string | null;
  otherGroups?: string[];
  // grupos de los que salió; solo los que están en el juego
  pastGroups?: string[];
  birth: string | null;
  nationality: CountryCode[] | null;
  birthCountry: CountryCode | null;
  heightCm: number | null;
  color: string | null;
  // nombre de la subunidad; true = está en una pero no sabemos cuál; false = ninguna; null = no se sabe
  subunit: string | boolean | null;
  solo: boolean | null;
  // artículos de Wikipedia sobre el idol, en todos los idiomas
  links?: number;
  photo: Photo | null;
  photoPick?: PhotoPick;
}

export interface Dataset {
  version: number;
  notes?: string;
  groups: Group[];
  idols: IdolRecord[];
}

// Forma de public/data/positions.json, con el ID de Wikidata del idol como clave.
export interface PositionClaim {
  // en inglés y en minúsculas, como lo usa la prensa: 'main vocalist', 'lead dancer', 'leader'…
  role: string;
  // artículo que menciona la posición; null = borrador sin confirmar, el juego no lo usa
  source: string | null;
  outlet?: string;
}

// rasgos de fan desde Wikidata (scripts/traits.ts). null: no se sabe
export interface Traits {
  actor?: boolean | null;
  writer?: boolean | null;
  presenter?: boolean | null;
  model?: boolean | null;
  instrument?: boolean | null;
  sibling?: boolean | null;
  married?: boolean | null;
  birthCity?: string;
  // región de Corea del Sur donde nació (Seúl, Busan, Gyeonggi…)
  region?: string;
  schools?: string[];
  university?: boolean;
  blood?: 'A' | 'B' | 'O' | 'AB';
}

export interface TraitsFile {
  source: string;
  generated: string;
  idols: Record<string, Traits>;
}

// subunidades desde MusicBrainz (scripts/units.ts), por QID
export interface UnitsFile {
  source: string;
  generated: string;
  groups: Record<string, string[]>;
  idols: Record<string, string[]>;
}

// perfil de fan desde el export público de Kpopping (scripts/kpopping.ts), por QID
export interface KpoppingIdol {
  // perfil en kpopping.com: crédito y lugar para corregir el dato
  url: string;
  // posiciones en su grupo, en inglés y en minúsculas: 'main vocalist', 'leader'…
  roles?: string[];
  birth?: string;
  gender?: 'f' | 'm';
  heightCm?: number;
  blood?: 'A' | 'B' | 'O' | 'AB';
  mbti?: string;
  // región de Corea del Sur deducida de su ciudad natal, con los mismos nombres que Traits.region
  region?: string;
  schools?: string[];
  // servicio militar: ya lo terminó o lo está haciendo
  military?: 'served' | 'serving';
  // debut como idol, en su primer grupo o como solista
  debut?: string;
  // agencia con la que tiene contrato hoy
  company?: string;
  // cuántos usuarios de Kpopping lo tienen de bias
  bias: number;
  // nombre artístico, solo cuando el nuestro es su nombre completo ("Kim Hyunjin" → "HyunJin")
  stage?: string;
  // otros nombres por los que lo buscan los fans ("Olivia Hye")
  names?: string[];
}

export interface KpoppingGroup {
  url: string;
  // debut oficial (Wikidata a veces da el año en que se formó el grupo)
  debut?: string;
  // primera victoria en un programa musical
  firstWin?: string;
  // victorias en programas musicales registradas en Kpopping
  wins: number;
}

export interface KpoppingFile {
  source: string;
  release: string;
  generated: string;
  idols: Record<string, KpoppingIdol>;
  // por QID del grupo
  groups: Record<string, KpoppingGroup>;
  // QIDs repetidos en Wikidata (la misma persona dos veces): el juego los saca
  duplicates: string[];
}

export interface PositionsFile {
  version: number;
  notes?: string;
  idols: Record<string, { who: string; roles: PositionClaim[] }>;
}

export interface Idol extends IdolRecord {
  groupInfo: Group | null;
  // otros nombres para el buscador
  aliases: string[];
  /** nombre del grupo anterior más conocido de un solista (Chuu: Loona) */
  formerGroup: string | null;
  // del idol (Kpopping) o, si no se sabe, de su grupo; los grupos mixtos no dicen nada
  gender: 'f' | 'm' | null;
  // tipo MBTI de cuatro letras, p. ej. 'ENFP'
  mbti: string | null;
  // hizo o está haciendo el servicio militar
  military: boolean | null;
  // posiciones con fuente de prensa (positions.json) o, si no hay, las de su perfil en Kpopping;
  // null si no hay ninguna (no descarta a nadie)
  positions: PositionClaim[] | null;
  traits: Traits;
  // subunidades según MusicBrainz; [] si su grupo está ahí y no figura en ninguna; null si no se sabe
  units: string[] | null;
  // integrantes actuales de su grupo principal
  groupSize: number | null;
  // de un país distinto al de la mayoría de su grupo
  foreign: boolean | null;
  // peso inicial: los idols más conocidos parten con más probabilidad
  prior: number;
  maknae: boolean | null;
  oldest: boolean | null;
}

// true / false, o null cuando no sabemos el dato (no descarta a nadie)
export type Answerable = boolean | null;

export interface Question {
  id: string;
  text: string;
  test: (idol: Idol) => Answerable;
  family: string | null;
  // qué tan probable es que un fan sepa la respuesta (0–1): pesa al elegir la siguiente pregunta,
  // porque un "No sé" o una respuesta al azar es un turno perdido
  known: number;
}

export type AnswerKey = 'si' | 'prob' | 'nose' | 'probno' | 'no';
