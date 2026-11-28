// Writes generated-artifacts/tanitim/vo/manifest.json — the list of narration
// cues (id + text) the voice-over step must produce. A cue whose text changed
// since its clip was made is flagged `stale` so only that clip is regenerated.
// Usage: node video/tanitim/vo-manifest.mjs
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SCENES } from "./scenes.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const VO = path.resolve(here, "../../generated-artifacts/tanitim/vo");
mkdirSync(VO, { recursive: true });

const cues = [];
for (const s of SCENES) s.cues.forEach((c, i) => {
  const id = `${s.id}-${i}`;
  const hash = createHash("sha1").update(c.vo).digest("hex").slice(0, 10);
  const meta = path.join(VO, `${id}.json`);
  const have = existsSync(path.join(VO, `${id}.mp3`)) && existsSync(meta) ? JSON.parse(readFileSync(meta, "utf8")) : null;
  cues.push({ id, text: c.vo, hash, stale: !have || have.hash !== hash });
});
writeFileSync(path.join(VO, "manifest.json"), JSON.stringify({ cues }, null, 1));
const stale = cues.filter((c) => c.stale);
console.log(`${cues.length} cues, ${stale.length} to generate, ${cues.reduce((a, c) => a + c.text.length, 0)} chars`);
