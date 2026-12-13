import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';

/** Files this large are left to the network: one slow file must not keep a whole version from being stored. */
const MAX_FILE_BYTES = 4 * 1024 * 1024;

function walk(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? walk(path.join(dir, entry.name), rel) : [rel];
  });
}

/**
 * The address prefixes other sections of the project are published under
 * (the API, the promo video…), read from their own settings so a section
 * added later is left alone without anybody remembering this file.
 */
function otherSections(artifactsDir: string, self: string): string[] {
  const found = new Set<string>(['api']);
  for (const entry of readdirSync(artifactsDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === self) continue;
    const file = path.join(artifactsDir, entry.name, '.replit-artifact', 'artifact.toml');
    if (!existsSync(file)) continue;
    const toml = readFileSync(file, 'utf8');
    const lists = [...toml.matchAll(/^\s*paths\s*=\s*\[([^\]]*)\]/gm)].map((m) => m[1] ?? '');
    const single = [...toml.matchAll(/^\s*previewPath\s*=\s*"([^"]*)"/gm)].map((m) => `"${m[1] ?? ''}"`);
    for (const chunk of [...lists, ...single]) {
      for (const m of chunk.matchAll(/"([^"]*)"/g)) {
        const prefix = (m[1] ?? '').replace(/^\/+|\/+$/g, '');
        if (prefix) found.add(prefix);
      }
    }
  }
  return [...found].sort();
}

/**
 * Writes `sw.js` next to the built panel: the list of the build's files and
 * a version made of the build time and their contents. Production build only
 * — the development server has no service worker.
 */
export function serviceWorker(options: { outDir: string; template: string; artifactDir: string }): Plugin {
  return {
    name: 'sb-service-worker',
    apply: 'build',
    closeBundle() {
      const { outDir, template, artifactDir } = options;
      // A failed build leaves nothing to list.
      if (!existsSync(path.join(outDir, 'index.html'))) return;
      const files = walk(outDir)
        .filter((file) => file !== 'sw.js' && !/\.(map|br|gz)$/.test(file))
        .filter((file) => statSync(path.join(outDir, file)).size <= MAX_FILE_BYTES)
        .sort();
      const hash = createHash('sha256');
      for (const file of files) hash.update(file).update(readFileSync(path.join(outDir, file)));
      const version = `${Date.now().toString(36)}-${hash.digest('hex').slice(0, 12)}`;
      const skip = otherSections(path.dirname(artifactDir), path.basename(artifactDir));
      const source = readFileSync(template, 'utf8')
        .replace('"__VERSION__"', JSON.stringify(version))
        .replace('"__FILES__"', JSON.stringify(files))
        .replace('"__SKIP__"', JSON.stringify(skip));
      writeFileSync(path.join(outDir, 'sw.js'), source);
      this.info(`service worker ${version}: ${files.length} files, leaves alone: ${skip.join(', ')}`);
    },
  };
}
