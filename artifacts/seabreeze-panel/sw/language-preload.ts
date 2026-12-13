import type { Plugin } from 'vite';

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
        let session: string | undefined;
        const files: Record<string, string> = {};
        for (const file of Object.values(bundle ?? {})) {
          if (file.type !== 'chunk') continue;
          if (file.name === 'SignedIn') files.shell = base + file.fileName;
          if (file.name === 'language-picker') files.picker = base + file.fileName;
          if (file.name === 'early-session') session = base + file.fileName;
          if (file.name === 'lang-az') files.az = base + file.fileName;
          if (file.name === 'lang-ru') files.ru = base + file.fileName;
        }
        if (!files.az || !files.ru) return;
        const urls = JSON.stringify(files).replaceAll('<', '\\u003c');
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
            const preload = (href) => {
              if (!href) return;
              const link = document.createElement("link");
              link.rel = "modulepreload";
              link.crossOrigin = "anonymous";
              link.href = href;
              document.head.append(link);
            };
            preload(urls[lang]);
            try {
              if (sessionStorage.getItem("sb.preloadPicker") !== "1") return;
              sessionStorage.removeItem("sb.preloadPicker");
              const connection = navigator.connection;
              if (location.pathname !== ${JSON.stringify(base).replaceAll('<', '\\u003c')} || document.hidden ||
                  !navigator.onLine || connection?.saveData || connection?.effectiveType?.endsWith("2g")) return;
              preload(urls.shell);
              preload(urls.picker);
            } catch {}
          })();`,
        }];
      },
    },
  };
}
