import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { STRINGS, langPath, type Lang } from './src/i18n.ts';

// Las redes no ejecutan JavaScript: para que el link muestre la vista previa en cada idioma,
// /en/ y /pt/ son copias de index.html con la cabecera ya traducida. El juego es el mismo.
const SITE = 'https://adivina-tu-bias.vercel.app';
const LANGS: Lang[] = ['es', 'en', 'pt'];
const LOCALE: Record<Lang, string> = { es: 'es_ES', en: 'en_US', pt: 'pt_BR' };
const IMAGE: Record<Lang, string> = { es: 'og.png', en: 'og-en.png', pt: 'og-pt.png' };

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

function localized(html: string, lang: Lang): string {
  const T = STRINGS[lang];
  const url = SITE + langPath(lang);
  const meta = (key: string, value: string) => {
    const re = new RegExp(`(<meta (?:name|property)="${key}" content=")[^"]*(">)`);
    if (!re.test(html)) throw new Error(`index.html no tiene <meta ${key}>`);
    html = html.replace(re, `$1${attr(value)}$2`);
  };
  html = html.replace(/<html lang="[^"]*">/, `<html lang="${lang}">`).replace(/<title>[^<]*<\/title>/, `<title>${attr(T.title)}</title>`);
  meta('description', T.description);
  meta('og:url', url);
  meta('og:title', T.ogTitle);
  meta('og:description', T.ogDescription);
  meta('og:image', `${SITE}/${IMAGE[lang]}`);
  meta('og:locale', LOCALE[lang]);
  // la misma página en los otros idiomas, para Google
  const links = [`<link rel="canonical" href="${url}">`,
    ...LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${SITE}${langPath(l)}">`),
    `<link rel="alternate" hreflang="x-default" href="${SITE}/">`];
  return html.replace('</head>', `${links.join('\n')}\n</head>`);
}

function languagePages(): Plugin {
  return {
    name: 'language-pages',
    transformIndexHtml: {
      order: 'pre',
      handler: (html, ctx) => localized(html, (ctx.path.match(/^\/(en|pt)\//)?.[1] as Lang | undefined) ?? 'es'),
    },
    // en desarrollo, /en/ y /pt/ sirven el mismo index.html con su cabecera
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const lang = req.url?.match(/^\/(en|pt)\/(?:\?.*)?$/)?.[1] as Lang | undefined;
        if (!lang) return next();
        const raw = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
        res.setHeader('Content-Type', 'text/html');
        res.end(await server.transformIndexHtml(`/${lang}/`, raw));
      });
    },
    // después de escribir dist/index.html, sus copias en dist/en/ y dist/pt/
    writeBundle(options) {
      const dir = options.dir ?? 'dist';
      // sin los <link> de la versión en español: cada copia pone los suyos
      const html = readFileSync(`${dir}/index.html`, 'utf8').replace(/<link rel="(?:canonical|alternate)"[^>]*>\n?/g, '');
      for (const lang of LANGS.filter((l) => l !== 'es')) {
        mkdirSync(`${dir}/${lang}`, { recursive: true });
        writeFileSync(`${dir}/${lang}/index.html`, localized(html, lang));
      }
    },
  };
}

export default defineConfig({ plugins: [languagePages()] });
