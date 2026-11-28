// Builds the soundtrack (voice-over clips at their timeline positions + music
// bed ducked under speech) and muxes it with the rendered video.
//
// Usage:
//   node video/tanitim/mix.mjs                       → render/audio.m4a only
//   node video/tanitim/mix.mjs --video render/video.mp4 --out generated-artifacts/tanitim/seabreeze-tanitim.mp4
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const GEN = path.resolve(here, "../../generated-artifacts/tanitim");
const args = Object.fromEntries(process.argv.slice(2).map((a, i, all) => (a.startsWith("--") ? [a.slice(2), all[i + 1] && !all[i + 1].startsWith("--") ? all[i + 1] : true] : null)).filter(Boolean));
const tl = JSON.parse(readFileSync(path.join(GEN, "timeline.json"), "utf8"));
const total = tl.total;
const MUSIC = path.join(GEN, "music", "bed.mp3");
const AUDIO = path.join(GEN, "render", "audio.m4a");

const musicDur = Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", MUSIC]).toString());
const loops = Math.ceil((total + 8) / (musicDur - 6));

// ---- inputs: every voice clip once, the music bed `loops` times
const inputs = []; const graph = []; const voLabels = [];
for (const s of tl.scenes) for (const c of s.cues) {
  if (!c.file) throw new Error(`missing voice clip for ${s.id}-${c.i}`);
  const idx = inputs.push(path.join(GEN, c.file)) - 1;
  const at = Math.round((s.t0 + c.start) * 1000);
  graph.push(`[${idx}:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${at}|${at}[v${idx}]`);
  voLabels.push(`[v${idx}]`);
}
const musicIdx = [];
for (let i = 0; i < loops; i++) musicIdx.push(inputs.push(MUSIC) - 1);

// voice bus: sum of clips (they never overlap), normalised to -16 LUFS, split for the side-chain
graph.push(`${voLabels.join("")}amix=inputs=${voLabels.length}:normalize=0:dropout_transition=0,apad=whole_dur=${total},atrim=0:${total},loudnorm=I=-16:TP=-1.5:LRA=9,asplit=2[vo][vosc]`);
// music bed: loop with 6 s crossfades, trim to the film, fade in/out, -21 dB under the voice
let m = `[${musicIdx[0]}:a]aresample=48000,aformat=channel_layouts=stereo[m0]`; graph.push(m);
for (let i = 1; i < musicIdx.length; i++) { graph.push(`[${musicIdx[i]}:a]aresample=48000,aformat=channel_layouts=stereo[mi${i}]`); graph.push(`[m${i - 1}][mi${i}]acrossfade=d=6:c1=tri:c2=tri[m${i}]`); }
graph.push(`[m${musicIdx.length - 1}]atrim=0:${total},afade=t=in:d=2.5,afade=t=out:st=${(total - 8).toFixed(2)}:d=6,loudnorm=I=-18:TP=-2:LRA=7,volume=-9dB[music]`);
// duck the music under speech (side-chain compressor keyed by the voice bus)
graph.push(`[music][vosc]sidechaincompress=threshold=0.03:ratio=3:attack=30:release=800:makeup=1:level_sc=1[ducked]`);
graph.push(`[vo][ducked]amix=inputs=2:normalize=0:dropout_transition=0,alimiter=limit=0.89:attack=5:release=60,apad=whole_dur=${total},atrim=0:${total},aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[out]`);

const script = path.join(GEN, "render", "mix-filter.txt");
writeFileSync(script, graph.join(";\n"));
const cmd = ["-y", "-hide_banner", "-loglevel", "error", ...inputs.flatMap((f) => ["-i", f]), "-filter_complex_script", script, "-map", "[out]", "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", AUDIO];
console.log(`mixing ${voLabels.length} voice clips + music ×${loops} → ${path.relative(process.cwd(), AUDIO)}`);
execFileSync("ffmpeg", cmd, { stdio: "inherit" });
const pick = (txt) => (txt.split("\n").filter((l) => /^\s+(I|LRA|Peak):/.test(l)).map((l) => l.trim()).join(" | "));
console.log("whole mix:", pick(String(execFileSync("sh", ["-c", `ffmpeg -hide_banner -nostats -i "${AUDIO}" -af ebur128=framelog=quiet -f null - 2>&1`]))));
for (const [label, ss, t] of [["music only, title gap (C0)", tl.scenes.find((x) => x.id === "C0").t0 + 2.6, 1.3], ["music only, title gap (E0)", tl.scenes.find((x) => x.id === "E0").t0 + 2.4, 1.9], ["music only, end card tail", total - 3.5, 3]]) console.log(label + ":", pick(String(execFileSync("sh", ["-c", `ffmpeg -hide_banner -nostats -ss ${ss} -t ${t} -i "${AUDIO}" -af ebur128=framelog=quiet -f null - 2>&1`]))));
const s0 = tl.scenes.find((x) => x.id === "C2"); const c = s0.cues[1];
console.log("speech (C2-1):", pick(String(execFileSync("sh", ["-c", `ffmpeg -hide_banner -nostats -ss ${s0.t0 + c.start} -t ${c.dur} -i "${AUDIO}" -af ebur128=framelog=quiet -f null - 2>&1`]))));

if (args.video) {
  const out = args.out ?? path.join(GEN, "seabreeze-tanitim.mp4");
  const video = path.resolve(args.video);
  if (!existsSync(video)) throw new Error(`no video ${video}`);
  execFileSync("ffmpeg", ["-y", "-hide_banner", "-loglevel", "error", "-i", video, "-i", AUDIO, "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "copy", "-shortest", "-movflags", "+faststart", out], { stdio: "inherit" });
  console.log("muxed", out);
}
