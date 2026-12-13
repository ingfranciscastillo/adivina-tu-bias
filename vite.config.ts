import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { STRINGS, cluesPath, dailyPath, langPath, type Lang } from './src/i18n.ts';

// Las redes no ejecutan JavaScript: para que el link muestre la vista previa en cada idioma,
// /en/ y /pt/ son copias de index.html con la cabecera ya traducida. El juego es el mismo.
// Lo mismo con los juegos diarios: diario/index.html (copias en /en/daily/ y /pt/diario/) y pistas/index.html
// (/en/clues/ y /pt/pistas/).
const SITE = 'https://adivina-tu-bias.vercel.app';
const LANGS: Lang[] = ['es', 'en', 'pt'];
const LOCALE: Record<Lang, string> = { es: 'es_ES', en: 'en_US', pt: 'pt_BR' };
interface Page {
  // archivo fuente, relativo a la raíz
  src: string;
  path: (lang: Lang) => string;
  head: (lang: Lang) => { title: string; description: string; ogTitle: string; ogDescription: string; image: string };
}
const PAGES: Page[] = [
  { src: 'index.html', path: langPath, head: (l) => ({ ...STRINGS[l], image: { es: 'og.png', en: 'og-en.png', pt: 'og-pt.png' }[l] }) },
  { src: 'diario/index.html', path: dailyPath, head: (l) => ({ ...STRINGS[l].daily, image: { es: 'og-diario.png', en: 'og-daily-en.png', pt: 'og-diario-pt.png' }[l] }) },
  { src: 'pistas/index.html', path: cluesPath, head: (l) => ({ ...STRINGS[l].clues, image: { es: 'og-pistas.png', en: 'og-clues-en.png', pt: 'og-pistas-pt.png' }[l] }) },
];
const pageOf = (url: string) => PAGES.find((p) => LANGS.some((l) => p.path(l) === url));

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function localized(html: string, page: Page, lang: Lang): string {
  const head = page.head(lang);
  const url = SITE + page.path(lang);
  const meta = (key: string, value: string) => {
    const re = new RegExp(`(<meta (?:name|property)="${key}" content=")[^"]*(">)`);
    if (!re.test(html)) throw new Error(`${page.src} no tiene <meta ${key}>`);
    html = html.replace(re, `$1${attr(value)}$2`);
  };
  html = html.replace(/<html lang="[^"]*">/, `<html lang="${lang}">`).replace(/<title>[^<]*<\/title>/, `<title>${attr(head.title)}</title>`);
  meta('description', head.description);
  meta('og:url', url);
  meta('og:title', head.ogTitle);
  meta('og:description', head.ogDescription);
  meta('og:image', `${SITE}/${head.image}`);
  meta('og:locale', LOCALE[lang]);
  // la misma página en los otros idiomas, para Google
  const links = [`<link rel="canonical" href="${url}">`,
    ...LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE}${page.path(l)}">`),
    `<link rel="alternate" hreflang="x-default" href="${SITE}${page.path('es')}">`];
  return html.replace('</head>', `${links.join('\n')}\n</head>`);
}

function languagePages(): Plugin {
  return {
    name: 'language-pages',
    transformIndexHtml: {
      order: 'pre',
      handler: (html, ctx) => {
        const page = pageOf(ctx.path.replace(/index\.html$/, '')) ?? PAGES[0];
        const lang = (ctx.path.match(/^\/(en|pt)\//)?.[1] as Lang | undefined) ?? 'es';
        return localized(html, page, lang);
      },
    },
    // en desarrollo, /en/… y /pt/… sirven su archivo con la cabecera de su idioma
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = (req.url ?? '').replace(/\?.*$/, '');
        const page = url.startsWith('/en/') || url.startsWith('/pt/') ? pageOf(url) : undefined;
        if (!page) return next();
        const raw = readFileSync(new URL(`./${page.src}`, import.meta.url), 'utf8');
        res.setHeader('Content-Type', 'text/html');
        res.end(await server.transformIndexHtml(url, raw));
      });
    },
    // después de escribir el HTML en español, sus copias en las carpetas de los otros idiomas
    writeBundle(options) {
      const dir = options.dir ?? 'dist';
      for (const page of PAGES) {
        // sin los <link> de la versión en español: cada copia pone los suyos
        const html = readFileSync(`${dir}/${page.src}`, 'utf8').replace(/<link rel="(?:canonical|alternate)"[^>]*>\n?/g, '');
        for (const lang of LANGS.filter((l) => l !== 'es')) {
          const out = `${dir}${page.path(lang)}`;
          mkdirSync(out, { recursive: true });
          writeFileSync(`${out}index.html`, localized(html, page, lang));
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [languagePages()],
  build: { rollupOptions: { input: { main: 'index.html', diario: 'diario/index.html', pistas: 'pistas/index.html' } } },
});
