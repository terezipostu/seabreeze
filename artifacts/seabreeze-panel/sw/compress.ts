import { brotliCompressSync, constants, gzipSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

// Precompute only text bundles. No compression CPU or buffers on the request path.
export function compressAssets(dir: string): Plugin {
  return {
    name: "sb-compressed-assets",
    apply: "build",
    writeBundle(_output, files) {
      for (const file of Object.values(files)) {
        if (!/^assets\/[^/]+\.(js|css)$/.test(file.fileName)) continue;
        const data = Buffer.from(file.type === "chunk" ? file.code : file.source);
        if (data.length < 1024) continue;
        const dest = path.join(dir, file.fileName);
        writeFileSync(dest + ".br", brotliCompressSync(data, {
          params: { [constants.BROTLI_PARAM_QUALITY]: 11 },
        }));
        writeFileSync(dest + ".gz", gzipSync(data, { level: 9 }));
      }
    },
  };
}
