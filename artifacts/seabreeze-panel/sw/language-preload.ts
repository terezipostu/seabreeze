import type { Plugin } from 'vite';
import { DEPARTMENT_PREFIX } from '../src/lib/entry-hint';
import { DEPARTMENT_KEY } from '../src/lib/stored-department';

// Multiple chunks are named "app". Resolve the entry from its source module
// and follow only static imports. Other departments and forms stay lazy.
const homes = {
  scale: ['/src/pages/home.tsx', '/'],
  hauling: ['/src/dasinma/app.tsx', DEPARTMENT_PREFIX.hauling],
  transport: ['/src/neqliyyat/app.tsx', DEPARTMENT_PREFIX.transport],
  warehouse: ['/src/anbar/app.tsx', DEPARTMENT_PREFIX.warehouse],
} as const;

/** Let the browser start the selected dictionary alongside the app entry.
 * Keep import() in charge of execution, language changes and error recovery. */
export function languagePreload(): Plugin {
  let base: string;
  return {
    name: 'sb-language-preload',
    apply: 'build',
    configResolved(config) { base = config.base; },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        const landing: Record<string, { path: string; files: string[] }> = {};
        let session: string | undefined;
        const files: Record<string, string> = {};
        for (const file of Object.values(bundle ?? {})) {
          if (file.type === 'asset') {
            if (/\/inter-latin-wght-normal-.*\.woff2$/.test(file.fileName)) files.latin = base + file.fileName;
            if (/\/inter-latin-ext-wght-normal-.*\.woff2$/.test(file.fileName)) files.ext = base + file.fileName;
            if (/\/inter-cyrillic-wght-normal-.*\.woff2$/.test(file.fileName)) files.cyrillic = base + file.fileName;
            if (/\/seabreeze-logo-alpha-.*\.png$/.test(file.fileName)) files.logo = base + file.fileName;
            continue;
          }
          if (file.name === 'login') files.login = base + file.fileName;
          if (file.name === 'SignedIn') files.shell = base + file.fileName;
          if (file.name === 'language-picker') files.picker = base + file.fileName;
          if (file.name === 'early-session') session = base + file.fileName;
          if (file.name === 'lang-az') files.az = base + file.fileName;
          if (file.name === 'lang-ru') files.ru = base + file.fileName;
        }
        if (!files.az || !files.ru) return;
        if (session && bundle) {
          const entry = Object.values(bundle).find(file => file.type === 'chunk' && file.isEntry);
          const common = new Set(entry?.type === 'chunk' ? [entry.fileName, ...entry.imports] : []);
          for (const [key, [source, path]] of Object.entries(homes)) {
            const page = Object.values(bundle).find(file => file.type === 'chunk' &&
              Object.keys(file.modules ?? {}).some(id => id.replaceAll('\\', '/').endsWith(source)));
            if (!page) continue;
            const urls = new Set<string>();
            function visit(name: string) {
              const chunk = bundle?.[name];
              const url = base + name;
              if (common.has(name) || urls.has(url) || chunk?.type !== 'chunk') return;
              urls.add(url);
              for (const dependency of chunk.imports) visit(dependency);
            }
            visit(page.fileName);
            landing[key] = { path, files: [...urls] };
          }
        }
        const urls = JSON.stringify({ ...files, landing }).replaceAll('<', '\\u003c');
        // The main entry imports the same URL. The module runs only once.
        return [...(session ? [{
          tag: 'script', injectTo: 'head-prepend' as const,
          attrs: { type: 'module', async: true, crossorigin: true, fetchpriority: "high", src: session },
        }] : []), {
          tag: 'script',
          injectTo: 'head-prepend',
          children: `(() => {
            const urls = ${urls};
            let lang = "az";
            try { if (localStorage.getItem("sb.lang") === "ru") lang = "ru"; } catch {}
            const requested = new Set();
            const preload = (href, priority = "low") => {
              if (!href || requested.has(href)) return;
              requested.add(href);
              const link = document.createElement("link");
              link.rel = "modulepreload";
              link.crossOrigin = "anonymous";
              link.fetchPriority = priority;
              link.href = href;
              document.head.append(link);
            };
            preload(urls[lang], "auto");
            if (${!!session}) {
              document.addEventListener("sb:prepare-home", ({ detail }) => {
                const home = urls.landing[detail];
                if (!home?.files || document.hidden || !navigator.onLine) return;
                for (const file of home.files) preload(file);
              });
            }
            try {
              const picker = sessionStorage.getItem("sb.preloadPicker") === "1";
              if (picker) sessionStorage.removeItem("sb.preloadPicker");
              const connection = navigator.connection;
              const base = ${JSON.stringify(base).replaceAll('<', '\\u003c')};
              if (!location.pathname.startsWith(base) || document.hidden || !navigator.onLine ||
                  connection?.saveData || connection?.effectiveType?.endsWith("2g")) return;
              // Warm the two text subsets for the active language; never wait
              // on them for first paint. Reuse the exact hashed Vite assets.
              for (const href of [urls.latin, lang === "ru" ? urls.cyrillic : urls.ext, urls.logo]) {
                if (!href || /^(bot-form\\/|podratci)/.test(location.pathname.slice(base.length))) continue;
                const link = document.createElement("link");
                link.rel = "preload";
                link.as = href === urls.logo ? "image" : "font";
                if (link.as === "font") { link.crossOrigin = "anonymous"; link.type = "font/woff2"; }
                link.href = href;
                document.head.append(link);
              }
              const path = ("/" + location.pathname.slice(base.length)).replace(/\\/$/, "") || "/";
              const department = sessionStorage.getItem(${JSON.stringify(DEPARTMENT_KEY)});
              const page = department && urls.landing[department];
              if (picker && !department && path === "/") {
                preload(urls.shell);
                preload(urls.picker);
              } else if (${!!session}) {
                document.addEventListener("sb:entry-request", () => {
                  if (document.hidden || !navigator.onLine) return;
                  if (page && page.path === path) {
                    for (const file of page.files) preload(file);
                  } else if (!department && path === "/") {
                    preload(urls.login);
                    preload(urls.picker);
                  }
                }, { once: true });
              }
            } catch {}
          })();`,
        }];
      },
    },
  };
}
