# Adivina tu bias — brief

## Qué es

Un juego web de preguntas: la persona piensa en su idol favorito (su *bias*), responde preguntas de sí/no y el juego descarta candidatos hasta adivinarlo. Es un juego de fans hecho por fans, en español.

## Para quién

Fans de K-pop hispanohablantes, de 14 a 30 años, sobre todo desde el celular, en ratos libres. Conocen el vocabulario fan (bias, maknae, photocard, binder, toploader, posiciones) y no necesitan que se lo expliquen.

## Dirección visual: binder de photocards (mixed media)

El juego se ve como el binder de photocards de una fan sobre su escritorio: fundas de plástico, washi tape, stickers, papel rasgado y notas escritas a mano. Cada respuesta **tacha photocards** con marcador rojo; el bolsillo vacío con "?" es el lugar de tu bias. La eliminación de candidatos, que es la mecánica del juego, es también la animación principal.

Las fotos de los idols se muestran **en halftone** (puntos de impresión), como fotocopias pegadas en el binder. Mientras no haya foto con licencia libre, se usa una silueta generada con el mismo halftone.

### Seis decisiones

1. **Usuario y tarea:** fan en el celular (vista principal 390 px; también escritorio 1280 px) que quiere ver si el juego adivina a su bias en menos de 20 preguntas.
2. **Protagonista y acción:** en el juego, la tarjeta de la pregunta y sus 5 stickers de respuesta; el binder es el protagonista visual. En el inicio, el botón "Empezar". Deshacer y reiniciar quedan como acciones secundarias de texto.
3. **Base y desvío:** se respeta la estructura conocida del género (pregunta grande, respuestas fijas, contador). El desvío: en vez de un personaje que "piensa", se ve el binder tachándose, porque así funciona la eliminación y porque es un objeto que la audiencia reconoce.
4. **Dirección:** el escritorio de una fan coleccionista, con colores vivos, un poco desordenado y hecho a mano.
5. **Tipo, color, imagen:**
   - Hubot Sans (ancho 75–125, peso 700–900) para títulos, preguntas y botones.
   - Mona Sans 400–600 para textos.
   - Patrick Hand para las notas a mano: tiene acentos y ñ. Gaegu se descartó porque no los tiene.
   - Colores:

     | Nombre | Hex | Uso |
     |---|---|---|
     | Escritorio cereza | `#D7263D` | Fondo |
     | Página | `#FFFFFF` | Binder y tarjetas |
     | Tinta | `#1A1A1A` | Texto y puntos del halftone |
     | Cinta amarilla | `#FFE14D` | Título y washi tape |
     | Marcador | `#E0122F` | Las X que tachan |
     | Stickers | `#7CE0B8` menta, `#FFB4C8` rosa, `#C9B8FF` lila | Respuestas |

     Cada photocard se tiñe con el **color representativo** del idol.
   - Imagen: fotos CC BY / CC BY-SA de Wikimedia Commons pasadas a halftone en el navegador (canvas); si no hay foto, silueta en halftone.
6. **Movimiento y estados:**
   - Al entrar, las photocards caen en sus fundas una tras otra.
   - Al responder, las que no encajan reciben una X con un pequeño rebote y, si hay más candidatos, la página del binder se renueva.
   - Al adivinar, la photocard sale del binder, se agranda y gira para revelarse.
   - Estados: inicio, pregunta, adivinanza, acierto, fallo ("¿quién era?"), sin datos o error de carga.
   - Con "reducir movimiento" activado, todo aparece sin animación.

## Datos

Una ficha por idol en `public/data/idols.json`:

| Campo | Fuente |
|---|---|
| Nombre artístico, nombre real, grupo, fecha de nacimiento, nacionalidad | Wikidata (CC0) o perfiles públicos, escritos por nosotros |
| Maknae, persona mayor, nacida antes de X | Calculado a partir de las fechas |
| Posiciones, líder, center, visual | `positions.json`: cada posición cita un artículo de prensa coreana que la menciona. Las que no tienen fuente quedan como borrador y el juego no las usa. Si un idol no tiene ninguna, se usan las de su perfil en Kpopping |
| Altura, MBTI, ciudad natal, popularidad, servicio militar | `kpopping.json`, del export público de Kpopping. Wikidata manda cuando tiene el dato |
| Debut oficial del grupo, victorias en programas musicales | `kpopping.json`. El debut de Kpopping reemplaza al de Wikidata, que a veces es el año en que se formó el grupo (tripleS: 2022 en Wikidata, debut en 2023) |
| Subunidad, solo | Llenado a mano |
| Color representativo | Perfiles públicos |
| Foto | Wikimedia Commons, solo CC0 / CC BY / CC BY-SA, con autor y licencia guardados para los créditos |

- Un dato que no sabemos se guarda como `null`: el juego no lo usa para descartar a nadie.
- No se copian textos ni imágenes de dbkpop ni de kprofiles.

**Catálogo:** todos los grupos de K-pop de Wikidata con sus integrantes actuales (unos 490 grupos y 1.760 idols), traídos con `pnpm sync`.

### Catálogo completo

`pnpm sync` consulta Wikidata y suma a `idols.json` los grupos con género K-pop y sus integrantes actuales (sin fecha de salida):

- Nunca pisa un dato que ya está. Lo escrito a mano (alturas, colores, subunidades, fotos) se respeta; solo completa lo que falta.
- Actualiza `links`, la cantidad de artículos de Wikipedia sobre el grupo y el idol. El motor lo usa como peso inicial: un idol conocido parte más probable que uno de un grupo chico.
- Si un idol está en varios grupos (NCT, NCT 127, NCT Dream…), el grupo principal es el más conocido y el resto va en `otherGroups`.
- Usa el nombre artístico: si Wikidata trae el nombre completo ("Kang Seul-gi"), toma el de pila de los alias ("Seulgi").
- Descarta a quien no tenga ocupación musical ni sea de un país con escena idol (youtubers vinculados por error) y los grupos virtuales como K/DA.
- Avisa, sin borrar, de los idols que dejaron de figurar como integrantes.
- `pnpm sync --dry` muestra qué cambiaría.

Wikidata se atrasa con los grupos nuevos (no tiene ninguna de las 16 subunidades de tripleS). Por eso las subunidades vienen de **MusicBrainz** (datos CC0, con API y muy al día en K-pop): `pnpm units` sigue el ID de MusicBrainz que Wikidata guarda de cada grupo e idol, así que no depende de cómo esté escrito el nombre. Se guarda en `units.json`. Si el grupo tiene subunidades en MusicBrainz y el idol no está en ninguna, cuenta como "no".

No usamos dbkpop: no publica licencia ni API, no registra subunidades y sus fotos no son libres.

**Kpopping:** cada mes publica gratis un "Public database export" (SQLite) en https://kpopping.com/devs/downloads. Es distinto del Developer Pack de Kpopping+, que es de pago y tiene su propia licencia, y que no usamos. Del export público tomamos solo lo que el juego pregunta: posiciones, altura, MBTI, región de nacimiento, escuelas, servicio militar, cantidad de fans que lo tienen de bias y género; y de los grupos, el debut oficial y las victorias en programas musicales. Los créditos dicen "Data provided by Kpopping" con la versión del export.

- El archivo está detrás de una verificación de Cloudflare: hay que bajarlo desde el navegador a Descargas. `pnpm kpopping` toma el más reciente de ahí (o una ruta como argumento) y escribe `kpopping.json`. Si no lo encuentra, deja el anterior.
- Kpopping no guarda IDs de Wikidata: se cruza por cumpleaños más nombre, o por nombre dentro del grupo (un 90 % de nuestros idols).
- Si dos fichas nuestras caen en el mismo perfil de Kpopping, Wikidata tiene a esa persona repetida: el juego deja la más documentada.

Después de sincronizar, `pnpm photos` trae las fotos que falten. Las dos tareas se pueden correr cada semana.

### Posiciones con fuente

Ninguna API libre trae posiciones, así que `public/data/positions.json` se arma a mano, con el ID de Wikidata del idol como clave:

```json
"Q60467634": { "who": "Seungmin (Stray Kids)", "roles": [
  { "role": "main vocalist", "source": "https://…", "outlet": "Ilgan Sports" }
] }
```

- Solo cuentan las posiciones con `source`. Un idol sin ninguna queda como "no sabemos".
- Fuentes válidas: prensa (Naver, Yonhap, medios de espectáculos), anuncios de debut y perfiles oficiales. Namu wiki, blogs, fandom y kprofiles no.
- La carta revelada muestra las posiciones, cada una enlazada a su artículo.
- `pnpm photos` nunca toca este archivo.

Cuando el juego no sabe un dato, la respuesta pesa como para un idol cualquiera con el dato conocido (la proporción de "sí" en el resto). Si el dato desconocido no pesara nada, un idol sin posiciones le ganaría a uno con un "sí" confirmado.

### Fotos por lotes

`pnpm photos` trae todas las fotos de una vez, sin buscarlas a mano:

1. Encuentra el ID de Wikidata de cada idol (miembros del grupo con su misma fecha de nacimiento). El grupo necesita su `wikidata`.
2. Pide la imagen principal de todos los idols en una sola consulta a Wikidata.
3. Pide a Wikimedia Commons licencia, autor y miniatura, de 50 en 50, y descarta lo que no sea libre.
4. Recorta al formato de photocard, pasa a gris y guarda `public/photos/<id>.webp` (20–40 kB). Los originales quedan en `.cache` para volver a recortar sin descargar.
5. Escribe `photo` con el crédito en `idols.json` y arma `.cache/photos/photos-sheet.png` para revisar todos los recortes de un vistazo.

Solo descarga lo nuevo o lo que cambió. Si una cara queda chica o cortada, se corrige con `photoPick` en el JSON: `{ "zoom": 2.2, "focus": [0.5, 0.3] }`, o `{ "file": "File:…" }` para usar otra foto de Commons.

## Cómo adivina

- Las respuestas son: Sí, Probablemente, No sé, Probablemente no, No.
- Cada respuesta multiplica el peso de cada idol según lo probable que sea esa respuesta si fuera su bias. Así, un error de la persona no elimina al idol correcto para siempre.
- La siguiente pregunta es la que divide el peso restante lo más cerca posible de 50/50.
- Nunca pregunta por el nombre de un grupo ("¿Está en STAYC?") ni por agencias con menos de 4 grupos: sería hacer trampa. Solo rasgos que un fan conoce de su bias: chica o chico, generación y año de debut, agencia grande, nacionalidad, año y mes de nacimiento, si es líder, maknae o la mayor, posiciones, subunidades, solista.
- Las preguntas tienen que sentirse como adivinar a una persona, no como leer su ficha: si actúa, si compone, si fue modelo, si toca un instrumento, si nació en Seúl o en Busan, si estudió en SOPA o Hanlim, si fue a la universidad, si hizo el servicio militar, su MBTI letra por letra, cuánto mide, su signo, si su grupo es grande, si su grupo ha ganado en programas musicales, si es de otro país que la mayoría. El motor les da ventaja (×1,6) sobre las fechas cuando dividen casi igual de bien; el MBTI va con menos prioridad (×0,7) porque no todos lo saben.
- No se pregunta el tipo de sangre: pocos fans lo saben.
- Posiciones: un "no" solo cuenta si alguien de su grupo tiene esa posición en los datos (si Kpopping no nombra a ningún visual del grupo, "¿Es visual?" queda sin respuesta). Las posiciones con años ya terminados ("visual (2009-2014)", "co-leader 2023-2024") pasan a "former" y no cuentan ni como sí ni como no.
- Cada pregunta se sortea entre las que separan casi igual de bien (al principio, las que llegan al 55 % de la mejor; después, al 80 %), así que cada partida empieza distinto.
- El motor tolera errores: un "sí" o un "no" equivocado baja mucho al bias, pero no lo saca del juego.
- Estos rasgos vienen de Wikidata con `pnpm traits` (también corre dentro de `pnpm sync`) y se guardan en `traits.json`. Wikidata no dice "no actúa": que no figure cuenta como "no" solo si el idol tiene 10 artículos de Wikipedia o más; si no, queda como desconocido.
- Cada idol parte con un peso según qué tan conocido es: cuántos fans de Kpopping lo tienen de bias, elevado a 0,6 para que los menos conocidos no queden en cero. Los que no están en Kpopping se estiman en la misma escala con los artículos de Wikipedia del grupo y del idol.
- El juego arriesga cuando un idol concentra más del 80 % del peso, o al llegar a 20 preguntas.
- Si falla, ese idol sale de la lista y el juego sigue.

## Fuera de la versión 1

Cuentas de usuario, ranking y aprendizaje compartido entre jugadores.

## Stack

Vite 8 con TypeScript 7 (modo estricto) sin framework, GSAP para las animaciones y canvas para el halftone. Fuentes empaquetadas con Fontsource. Gestor de paquetes: pnpm. Es un sitio estático, sin backend.
