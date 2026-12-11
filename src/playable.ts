// Qué idols de idols.json entran al juego. Lo usan el juego y scripts/photos.ts.

import type { Dataset, IdolRecord, KpoppingFile } from './types.ts';

// Un solista entra si en Kpopping tiene al menos tantos fans como el idol típico de un grupo: así quedan
// fuera productores y actores con fama en el K-pop. Los integrantes de grupos entran todos.
export function playable(data: Dataset, kpopping: KpoppingFile | null): IdolRecord[] {
  const bias = (i: IdolRecord) => kpopping?.idols[i.wikidata ?? i.id]?.bias;
  const groupBias = data.idols.filter((i) => i.group && bias(i) !== undefined).map((i) => bias(i)!).sort((a, b) => a - b);
  const typical = groupBias[groupBias.length >> 1] ?? 0;
  return data.idols.filter((i) => i.group || (bias(i) ?? -1) >= typical);
}
