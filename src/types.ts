// Forma de public/data/idols.json y de los datos ya preparados para el juego.

export type CountryCode = string;

export interface PhotoCredit {
  author: string;
  license: string;
  url?: string;
}

export interface Photo {
  file: string;
  focusY?: number;
  credit?: PhotoCredit;
}

export interface Group {
  id: string;
  name: string;
  gender: 'f' | 'm' | null;
  debut: string | null;
  company: string | null;
  source?: string;
}

export interface IdolRecord {
  id: string;
  stage: string;
  hangul?: string;
  birthName?: string;
  group: string | null;
  birth: string | null;
  nationality: CountryCode[] | null;
  birthCountry: CountryCode | null;
  positions: string[] | null;
  heightCm: number | null;
  color: string | null;
  subunit: string | null;
  solo: boolean | null;
  photo: Photo | null;
}

export interface Dataset {
  version: number;
  notes?: string;
  groups: Group[];
  idols: IdolRecord[];
}

export interface Idol extends IdolRecord {
  groupInfo: Group | null;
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
