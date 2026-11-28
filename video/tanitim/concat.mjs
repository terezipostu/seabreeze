// Joins the shard files produced by `render.mjs --shard i/n` into one
// video-only master (render/video.mp4) without re-encoding, and checks that
// the frame count matches the timeline.
// Usage: node video/tanitim/concat.mjs [n=4]
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const GEN = path.resolve(here, "../../generated-artifacts/tanitim");
const R = path.join(GEN, "render");
const n = Number(process.argv[2] ?? 4);
const tl = JSON.parse(readFileSync(path.join(GEN, "timeline.json"), "utf8"));
const expected = Math.round(tl.total * tl.film.fps);

const parts = Array.from({ length: n }, (_, i) => path.join(R, `part-${i}.mp4`));
for (const p of parts) if (!existsSync(p)) throw new Error(`missing ${p}`);
const frames = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-count_packets", "-select_streams", "v:0", "-show_entries", "stream=nb_read_packets", "-of", "csv=p=0", f]).toString());
const got = parts.map(frames);
console.log("shard frames:", got.join(" + "), "=", got.reduce((a, b) => a + b, 0), "expected", expected);
if (got.reduce((a, b) => a + b, 0) !== expected) throw new Error("frame count mismatch — re-render the short shard");

const list = path.join(R, "concat.txt");
writeFileSync(list, parts.map((p) => `file '${p}'`).join("\n") + "\n");
const out = path.join(R, "video.mp4");
execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out], { stdio: "inherit" });
console.log("master:", out, frames(out), "frames");
