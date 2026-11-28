// Builds generated-artifacts/tanitim/timeline.json from scenes.mjs + the
// voice-over clips (vo/<scene>-<cue>.mp3) + the shot rectangles. Also writes
// the subtitles (SRT), the narrator text and the scene list (SCRIPT.md).
//
// Usage: node video/tanitim/timeline.mjs
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FILM, SCENES } from "./scenes.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const GEN = path.resolve(here, "../../generated-artifacts/tanitim");
const SHOTS = path.join(GEN, "shots");
const VO = path.join(GEN, "vo");
mkdirSync(GEN, { recursive: true });

const GAP = 0.34;          // pause between cues of one scene
const DEFAULT_LEAD = 0.6;  // silence before the first cue of a scene
const DEFAULT_TAIL = 0.8;  // hold after the last cue
const FADE = 0.5;

function probeDuration(file) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]).toString().trim();
  return Number(out);
}
function pngSize(file) {
  const out = execFileSync("ffprobe", ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", file]).toString().trim();
  const [w, h] = out.split(",").map(Number);
  return { w, h };
}
const estimate = (text) => Math.max(1.2, text.length / 15.5 + 0.6);

// ---------------------------------------------------------------- shots & boxes
const shotCache = new Map();
function loadShot(name, full) {
  const key = `${name}${full ? ".full" : ""}`;
  if (shotCache.has(key)) return shotCache.get(key);
  const png = path.join(SHOTS, `${key}.png`);
  if (!existsSync(png)) throw new Error(`missing shot ${png} — run capture.mjs`);
  const rects = JSON.parse(readFileSync(path.join(SHOTS, `${name}.json`), "utf8"));
  const px = pngSize(png);
  const info = { key, file: `shots/${key}.png`, rects, cssW: px.w / 2, cssH: px.h / 2 };
  shotCache.set(key, info);
  return info;
}
function union(a, b) {
  if (!a) return b; if (!b) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
function resolveBox(shot, box) {
  if (Array.isArray(box)) return box.map((b) => resolveBox(shot, b)).reduce(union, null);
  if (typeof box === "string") {
    const r = shot.rects[box];
    if (!r) throw new Error(`shot ${shot.key}: no element [data-testid="${box}"]`);
    return { ...r };
  }
  if (box.text !== undefined) {
    const hits = shot.rects.__leaf.filter((l) => (box.exact === false ? l.t.includes(box.text) : l.t === box.text));
    const hit = hits[box.nth ?? 0];
    if (!hit) throw new Error(`shot ${shot.key}: no text leaf "${box.text}"`);
    return { x: hit.x, y: hit.y, w: hit.w, h: hit.h };
  }
  if (box.tr !== undefined) {
    const hit = shot.rects.__trs.find((r) => r.t.includes(box.tr));
    if (!hit) throw new Error(`shot ${shot.key}: no table row containing "${box.tr}"`);
    return { x: hit.x, y: hit.y, w: hit.w, h: hit.h };
  }
  return { x: box.x, y: box.y, w: box.w, h: box.h ?? Math.round((box.w * 9) / 16) };
}
function cropFrom(shot, spec) {
  const aspect = FILM.width / FILM.height;
  let r;
  if (spec === "full") r = { x: 0, y: 0, w: shot.cssW, h: shot.cssW / aspect };
  else if (spec.box !== undefined) {
    const b = resolveBox(shot, spec.box);
    const pad = spec.pad ?? 40;
    let w = Math.max(spec.minW ?? 0, b.w + pad * 2, (b.h + pad * 2) * aspect);
    w = Math.min(w, shot.cssW);
    r = { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - w / aspect / 2, w, h: w / aspect };
  } else {
    const w = Math.min(spec.w, shot.cssW);
    r = { x: spec.x, y: spec.y, w, h: w / aspect };
  }
  r.x = Math.max(0, Math.min(r.x, shot.cssW - r.w));
  r.y = Math.max(0, Math.min(r.y, shot.cssH - r.h));
  return { x: +r.x.toFixed(2), y: +r.y.toFixed(2), w: +r.w.toFixed(2), h: +r.h.toFixed(2) };
}

// ---------------------------------------------------------------- timing
const warnings = [];
let t = 0;
const scenes = [];
for (const s of SCENES) {
  const lead = s.lead ?? DEFAULT_LEAD, tail = s.tail ?? DEFAULT_TAIL;
  const cues = [];
  let cursor = lead;
  s.cues.forEach((c, i) => {
    const file = path.join(VO, `${s.id}-${i}.mp3`);
    let dur, voFile = null;
    if (existsSync(file)) { dur = probeDuration(file); voFile = `vo/${s.id}-${i}.mp3`; }
    else { dur = estimate(c.vo); warnings.push(`no voice clip for ${s.id}-${i} (estimated ${dur.toFixed(1)}s)`); }
    cues.push({ i, vo: c.vo, sub: c.sub ?? c.vo, start: +cursor.toFixed(3), end: +(cursor + dur).toFixed(3), dur: +dur.toFixed(3), file: voFile });
    cursor += dur + GAP;
  });
  let dur = cursor - GAP + tail;
  if (s.minDur && dur < s.minDur) dur = s.minDur;
  dur = Math.round(dur * FILM.fps) / FILM.fps;
  const ref = (v) => {
    if (typeof v === "number") return v;
    const m = /^(c|e)(\d+)(?:([+-])([\d.]+))?$/.exec(v);
    if (m) { const cue = cues[Number(m[2])]; if (!cue) throw new Error(`${s.id}: no cue ${m[2]}`); const base = m[1] === "c" ? cue.start : cue.end; return base + (m[3] ? (m[3] === "-" ? -1 : 1) * Number(m[4]) : 0); }
    const e = /^end(?:([+-])([\d.]+))?$/.exec(v);
    if (e) return dur + (e[1] ? (e[1] === "-" ? -1 : 1) * Number(e[2]) : 0);
    throw new Error(`${s.id}: bad time ref ${v}`);
  };
  const out = { id: s.id, section: s.section, type: s.type, t0: +t.toFixed(3), t1: +(t + dur).toFixed(3), dur, cues, caption: s.caption ?? null, note: s.note ?? null, demo: !!s.demo, transition: s.transition ?? "fade", fade: FADE };
  for (const k of ["kicker", "title", "sub", "words", "points", "stats", "subTop"]) if (s[k] !== undefined) out[k] = s[k];
  if (s.type === "screen") {
    const shot = loadShot(s.shot, !!s.full);
    out.shot = { file: shot.file, cssW: shot.cssW, cssH: shot.cssH };
    out.cam = (s.cam ?? [{ at: 0, crop: "full" }]).map((k) => ({ at: +ref(k.at).toFixed(3), crop: cropFrom(shot, k.crop), drift: !!k.drift })).sort((a, b) => a.at - b.at);
    out.highlights = (s.highlights ?? []).flatMap((h) => {
      const base = { from: +ref(h.from).toFixed(3), to: +ref(h.to).toFixed(3), box: resolveBox(shot, h.box), pad: h.pad ?? 6 };
      if (h.then) { // switch target mid-way
        const at = ref(h.then.at);
        return [{ ...base, to: +at.toFixed(3) }, { ...base, from: +at.toFixed(3), box: resolveBox(shot, h.then.box), pad: h.then.pad ?? base.pad }];
      }
      return [base];
    });
    out.cursor = (s.cursor ?? []).map((c) => { const b = c.box ? resolveBox(shot, c.box) : { x: c.xy[0], y: c.xy[1], w: 0, h: 0 }; return { at: +ref(c.at).toFixed(3), x: +(b.x + b.w / 2).toFixed(1), y: +(b.y + b.h / 2).toFixed(1), click: !!c.click }; });
    if (s.typed) out.typed = { box: resolveBox(shot, s.typed.box), text: s.typed.text, from: ref(s.typed.from), to: ref(s.typed.to) };
  }
  scenes.push(out);
  t += dur;
}
const total = +t.toFixed(3);
const timeline = { film: FILM, total, scenes, builtAt: new Date().toISOString() };
writeFileSync(path.join(GEN, "timeline.json"), JSON.stringify(timeline));

// ---------------------------------------------------------------- SRT
const ts = (sec) => { const ms = Math.round(sec * 1000); const h = Math.floor(ms / 3600000), m = Math.floor((ms % 3600000) / 60000), s2 = Math.floor((ms % 60000) / 1000), r = ms % 1000; return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s2).padStart(2, "0")},${String(r).padStart(3, "0")}`; };
let n = 0; const srt = [];
for (const s of scenes) for (const c of s.cues) { n++; srt.push(`${n}\n${ts(s.t0 + c.start)} --> ${ts(s.t0 + c.end + 0.15)}\n${c.sub}\n`); }
writeFileSync(path.join(GEN, "seabreeze-tanitim.az.srt"), srt.join("\n"));

// ---------------------------------------------------------------- SCRIPT.md
const mmss = (sec) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
const sectionNames = { A: "Kinematik giriş", B: "Sistemə ümumi baxış", C: "Daşınma şöbəsi", D: "Tərəzi şöbəsi", E: "Nəqliyyat şöbəsi (nümunə rejimi)", F: "Rəhbərlik üçün ümumi nəzarət", G: "Yekun və loqo" };
const md = [`# ${FILM.title} — ssenari və səhnə siyahısı`, "", `Ümumi müddət: **${mmss(total)}** (${total.toFixed(1)} s). Çəkiliş tarixi: ${FILM.captureDate}. Kadr: ${FILM.width}×${FILM.height}, ${FILM.fps} fps.`, ""];
let lastSection = "";
md.push("## Səhnələr və vaxtlar", "", "| Vaxt | Səhnə | Ekran | Başlıq | Müddət |", "|---|---|---|---|---|");
for (const s of scenes) {
  if (s.section !== lastSection) { lastSection = s.section; md.push(`| | **${s.section}. ${sectionNames[s.section]}** | | | |`); }
  const screen = s.type === "screen" ? s.shot.file.replace("shots/", "").replace(".png", "") : s.type;
  md.push(`| ${mmss(s.t0)} | ${s.id} | ${screen} | ${s.caption ?? s.title ?? "—"} | ${s.dur.toFixed(1)} s |`);
}
md.push("", "## Diktor mətni", "");
lastSection = "";
for (const s of scenes) {
  if (s.section !== lastSection) { lastSection = s.section; md.push(`### ${s.section}. ${sectionNames[s.section]}`, ""); }
  md.push(`**${s.id} — ${s.caption ?? s.title ?? s.type}** (${mmss(s.t0)}${s.note ? `; ${s.note}` : ""})`, "");
  for (const c of s.cues) md.push(`- ${c.sub.replace(/\n/g, " ")}`);
  md.push("");
}
if (warnings.length) md.push("## Xəbərdarlıqlar", "", ...warnings.map((w) => `- ${w}`), "");
writeFileSync(path.join(GEN, "SCRIPT.md"), md.join("\n"));

// narrator text only (what was sent to the voice)
writeFileSync(path.join(GEN, "diktor-metni.txt"), scenes.map((s) => `[${s.id}] ${s.caption ?? s.title ?? s.type}\n` + s.cues.map((c) => c.vo).join("\n")).join("\n\n") + "\n");

console.log(`timeline: ${scenes.length} scenes, ${n} cues, total ${mmss(total)} (${total.toFixed(1)} s)`);
for (const sec of Object.keys(sectionNames)) { const d = scenes.filter((s) => s.section === sec).reduce((a, s) => a + s.dur, 0); console.log(`  ${sec}. ${sectionNames[sec]}: ${d.toFixed(1)} s`); }
if (warnings.length) console.log(`warnings: ${warnings.length} (first: ${warnings[0]})`);
