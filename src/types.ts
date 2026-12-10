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
}

export interface IdolRecord {
  id: string;
  wikidata: string | null;
  stage: string;
  hangul?: string;
  birthName?: string;
  group: string | null;
  birth: string | null;
  nationality: CountryCode[] | null;
  birthCountry: CountryCode | null;
  heightCm: number | null;
  color: string | null;
  subunit: string | null;
  solo: boolean | null;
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

export interface PositionsFile {
  version: number;
  notes?: string;
  idols: Record<string, { who: string; roles: PositionClaim[] }>;
}

export interface Idol extends IdolRecord {
  groupInfo: Group | null;
  // solo las posiciones con fuente; null si no hay ninguna (no descarta a nadie)
  positions: PositionClaim[] | null;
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
}

export type AnswerKey = 'si' | 'prob' | 'nose' | 'probno' | 'no';
