/* Deterministic frame renderer for the promo film.
 * render.mjs loads this page, calls `await window.load(url)` once, then
 * `await window.seek(t)` for every frame and screenshots the 1920×1080 stage.
 * Everything is a pure function of t: no CSS transitions, no timers. */
(() => {
  const W = 1920, H = 1080;
  let TL = null;
  const images = new Map();
  const mounts = new Map(); // layer element -> { id, update }

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, p) => a + (b - a) * p;
  const easeInOut = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
  const easeOut = (p) => 1 - Math.pow(1 - p, 3);
  const ramp = (t, a, b) => clamp((t - a) / Math.max(1e-6, b - a), 0, 1); // 0→1 between a and b
  const fmtNum = (n) => Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");

  const el = (tag, cls, parent, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; (parent || document.body).appendChild(e); return e; };
  const svgEl = (tag, attrs, parent) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.appendChild(e); return e; };

  // ------------------------------------------------------------ loading
  window.load = async (url) => {
    TL = await (await fetch(url)).json();
    const base = url.replace(/[^/]*$/, "");
    const files = [...new Set(TL.scenes.filter((s) => s.type === "screen").map((s) => s.shot.file))];
    await Promise.all(files.map((f) => new Promise((res, rej) => { const im = new Image(); im.onload = () => { images.set(f, im); res(); }; im.onerror = () => rej(new Error("image " + f)); im.src = base + f; })));
    await document.fonts.load("800 100px Inter"); await document.fonts.load("600 37px Inter"); await document.fonts.load("500 24px Inter");
    await document.fonts.ready;
    return { scenes: TL.scenes.length, total: TL.total };
  };

  // ------------------------------------------------------------ camera helpers
  function cameraAt(scene, lt) {
    const k = scene.cam;
    if (lt <= k[0].at) return k[0].crop;
    for (let i = 0; i < k.length - 1; i++) {
      if (lt >= k[i].at && lt < k[i + 1].at) {
        // hold on the current crop, then glide to the next one during the last MOVE seconds
        // (a keyframe marked `drift` glides slowly over the whole interval instead)
        const span = k[i + 1].at - k[i].at, move = k[i + 1].drift ? span : Math.min(1.2, span);
        const p = easeInOut(ramp(lt, k[i + 1].at - move, k[i + 1].at));
        const a = k[i].crop, b = k[i + 1].crop;
        const cx = lerp(a.x + a.w / 2, b.x + b.w / 2, p), cy = lerp(a.y + a.h / 2, b.y + b.h / 2, p);
        const w = lerp(a.w, b.w, p), h = lerp(a.h, b.h, p);
        return { x: cx - w / 2, y: cy - h / 2, w, h };
      }
    }
    return k[k.length - 1].crop;
  }

  // ------------------------------------------------------------ screen scenes
  function mountScreen(layer, s) {
    const root = el("div", "screen", layer);
    const wrap = el("div", "shotWrap", root);
    wrap.style.width = s.shot.cssW + "px"; wrap.style.height = s.shot.cssH + "px";
    const im = images.get(s.shot.file).cloneNode();
    im.style.width = s.shot.cssW + "px"; im.style.height = s.shot.cssH + "px";
    wrap.appendChild(im);
    const svg = svgEl("svg", { width: s.shot.cssW, height: s.shot.cssH, viewBox: `0 0 ${s.shot.cssW} ${s.shot.cssH}` }, wrap);
    const dim = svgEl("path", { class: "hl-dim", "fill-rule": "evenodd" }, svg);
    const hlGroup = svgEl("g", {}, svg);
    const hls = s.highlights.map(() => ({ glow: svgEl("rect", { class: "hl-glow", rx: 6 }, hlGroup), box: svgEl("rect", { class: "hl-box", rx: 6 }, hlGroup) }));
    // cursor
    const cur = svgEl("g", {}, svg);
    const ripple = svgEl("circle", { r: 0, fill: "none", stroke: "#1e6fd9", "stroke-width": 2, opacity: 0 }, cur);
    const arrow = svgEl("path", { d: "M0 0 L0 17.5 L4.6 13.6 L7.6 20.4 L10.4 19.1 L7.5 12.5 L13.2 12.5 Z", fill: "#111", stroke: "#fff", "stroke-width": 1.4, "stroke-linejoin": "round", transform: "scale(1.15)" }, cur);
    cur.style.display = "none";
    let typedEl = null;
    if (s.typed) { typedEl = el("div", "typed", wrap); const b = s.typed.box; typedEl.style.left = b.x + "px"; typedEl.style.top = b.y + "px"; typedEl.style.width = b.w + "px"; typedEl.style.height = b.h + "px"; }

    const update = (lt) => {
      const c = cameraAt(s, lt);
      const S = W / c.w;
      wrap.style.transform = `scale(${S}) translate(${-c.x}px, ${-c.y}px)`;
      // highlights (0.3 s in/out)
      let d = ""; let anyDim = 0;
      s.highlights.forEach((h, i) => {
        const o = Math.min(ramp(lt, h.from, h.from + 0.3), 1 - ramp(lt, h.to - 0.25, h.to));
        const r = { x: h.box.x - h.pad, y: h.box.y - h.pad, w: h.box.w + 2 * h.pad, h: h.box.h + 2 * h.pad };
        for (const k of ["glow", "box"]) { const e = hls[i][k]; e.setAttribute("x", r.x); e.setAttribute("y", r.y); e.setAttribute("width", r.w); e.setAttribute("height", r.h); e.setAttribute("opacity", o); }
        if (o > 0) { anyDim = Math.max(anyDim, o); d += ` M${r.x} ${r.y} h${r.w} v${r.h} h${-r.w} Z`; }
      });
      if (anyDim > 0) { dim.setAttribute("d", `M0 0 H${s.shot.cssW} V${s.shot.cssH} H0 Z` + d); dim.setAttribute("opacity", anyDim); } else dim.setAttribute("opacity", 0);
      // cursor
      const ks = s.cursor;
      if (ks.length) {
        const first = ks[0], last = ks[ks.length - 1];
        const show = lt >= first.at - 1.1 && lt <= last.at + 1.6;
        cur.style.display = show ? "" : "none";
        if (show) {
          let x, y;
          if (lt < first.at) { const p = easeInOut(ramp(lt, first.at - 1.0, first.at)); x = lerp(first.x + 150, first.x, p); y = lerp(first.y + 110, first.y, p); }
          else {
            let a = first, b = null;
            for (let i = 0; i < ks.length; i++) { if (ks[i].at <= lt) a = ks[i]; else { b = ks[i]; break; } }
            if (b) { const p = easeInOut(ramp(lt, b.at - 0.9, b.at)); x = lerp(a.x, b.x, p); y = lerp(a.y, b.y, p); } else { x = a.x; y = a.y; }
          }
          let press = 1, rip = 0, ripO = 0;
          for (const k of ks) if (k.click && lt >= k.at && lt < k.at + 0.6) { const p = ramp(lt, k.at, k.at + 0.6); press = p < 0.25 ? 0.86 : 1; rip = 26 * easeOut(p); ripO = 1 - p; }
          const inv = 1 / S;
          cur.setAttribute("transform", `translate(${x} ${y}) scale(${inv * press})`);
          ripple.setAttribute("r", rip); ripple.setAttribute("opacity", ripO);
          arrow.setAttribute("opacity", Math.min(ramp(lt, first.at - 1.1, first.at - 0.8), 1 - ramp(lt, last.at + 1.2, last.at + 1.6)));
        }
      }
      if (typedEl) {
        const tp = s.typed; const p = ramp(lt, tp.from, tp.to);
        const n = Math.round(p * tp.text.length);
        const visible = lt <= tp.to + 0.35;
        typedEl.style.display = visible ? "" : "none";
        typedEl.textContent = tp.text.slice(0, n);
        if (visible && lt <= tp.to + 0.2) { const caret = el("span", "caret", typedEl); caret.style.opacity = Math.floor(lt * 3) % 2 ? 0.2 : 1; }
      }
    };
    return update;
  }

  // ------------------------------------------------------------ card scenes
  function cardBase(layer) {
    const root = el("div", "card", layer); el("div", "grid", root);
    const glow = el("div", "glow", root); glow.style.left = "1000px"; glow.style.top = "-300px";
    return root;
  }
  function mountTitle(layer, s) {
    const root = cardBase(layer);
    const bar = el("div", "bar", root); bar.style.left = "160px"; bar.style.top = "392px"; bar.style.width = "140px";
    const kicker = el("div", "kicker", root, s.kicker); kicker.style.left = "160px"; kicker.style.top = "430px";
    const title = el("div", "title", root, s.title); title.style.left = "150px"; title.style.top = "480px";
    const sub = el("div", "subtitle", root, s.sub); sub.style.left = "160px"; sub.style.top = "660px";
    const note = s.note ? el("div", "cardnote", root, s.note) : null;
    return (lt) => {
      bar.style.transform = `scaleX(${easeOut(ramp(lt, 0.05, 0.7))})`;
      const k = easeOut(ramp(lt, 0.15, 0.7)); kicker.style.opacity = k; kicker.style.transform = `translateY(${(1 - k) * 20}px)`;
      const t = easeOut(ramp(lt, 0.25, 0.95)); title.style.opacity = t; title.style.transform = `translateY(${(1 - t) * 50}px)`;
      const u = easeOut(ramp(lt, 0.55, 1.15)); sub.style.opacity = u; sub.style.transform = `translateY(${(1 - u) * 24}px)`;
      if (note) { const n = easeOut(ramp(lt, 0.9, 1.5)); note.style.opacity = n; note.style.transform = `translateY(${(1 - n) * 16}px)`; }
    };
  }
  function mountLogo(layer, s) {
    const root = cardBase(layer);
    const logo = el("img", "logo", root); logo.src = "assets/logo.png";
    const bar = el("div", "bar", root); bar.style.left = "760px"; bar.style.top = "712px"; bar.style.width = "400px";
    const dept = el("div", "dept", root, "Dolğu, Daşınma və Tərəzi Nəzarəti Departamenti");
    const c1 = s.cues[1] ? s.cues[1].start : 3;
    return (lt) => {
      const p = easeOut(ramp(lt, 0.2, 1.8)); logo.style.opacity = p; logo.style.transform = `translate(-50%, -50%) scale(${lerp(0.94, 1, p)})`;
      bar.style.transform = `scaleX(${easeOut(ramp(lt, 1.2, 2.0))})`;
      const d = easeOut(ramp(lt, c1 - 0.2, c1 + 0.5)); dept.style.opacity = d; dept.style.transform = `translateY(${(1 - d) * 24}px)`;
    };
  }
  function mountWords(layer, s) {
    const root = cardBase(layer);
    const widths = []; const nodes = s.words.map((w) => { const e = el("div", "word", root, w); return e; });
    // measure to centre the row
    root.style.visibility = "hidden"; document.body.offsetWidth;
    nodes.forEach((n) => widths.push(n.getBoundingClientRect().width)); root.style.visibility = "";
    const gap = 110; const total = widths.reduce((a, b) => a + b, 0) + gap * (nodes.length - 1);
    let x = (W - total) / 2; const dots = [];
    nodes.forEach((n, i) => { n.style.left = x + "px"; x += widths[i] + gap; if (i < nodes.length - 1) { const d = el("div", "dot", root); d.style.left = x - gap / 2 - 11 + "px"; dots.push(d); } });
    const tag = el("div", "tag", root, s.cues[1] ? s.cues[1].sub.replace(/\n/g, " ") : "");
    const c1 = s.cues[1] ? s.cues[1].start : 4;
    return (lt) => {
      nodes.forEach((n, i) => { const p = easeOut(ramp(lt, 0.3 + i * 0.5, 1.0 + i * 0.5)); n.style.opacity = p; n.style.transform = `translateY(${(1 - p) * 60}px)`; });
      dots.forEach((d, i) => { d.style.opacity = easeOut(ramp(lt, 0.9 + i * 0.5, 1.3 + i * 0.5)); });
      const q = easeOut(ramp(lt, c1 - 0.1, c1 + 0.6)); tag.style.opacity = q; tag.style.transform = `translateY(${(1 - q) * 20}px)`;
    };
  }
  function mountStats(layer, s) {
    const root = cardBase(layer);
    el("div", "banner", root, "TƏQDİMAT ÜÇÜN HESABLANMIŞ GÖSTƏRİCİ");
    el("div", "bannerSub", root, "Panelin ekranlarından oxunmuş cəmlər · " + (TL.film.captureDate || ""));
    const cards = s.stats.map((st, i) => {
      const c = el("div", "stat", root); c.style.left = (i % 2 ? 1000 : 160) + "px"; c.style.top = (i < 2 ? 300 : 590) + "px";
      el("div", "l", c, st.label); const v = el("div", "v", c, st.value); el("div", "u", c, st.unit); el("div", "s", c, "Mənbə: " + st.src);
      const m = /^([\d\s]+?)\s*([^\d\s].*)?$/.exec(st.value); const num = m ? Number(m[1].replace(/\s/g, "")) : null; const suffix = m && m[2] ? " " + m[2] : "";
      return { c, v, num, suffix, raw: st.value };
    });
    return (lt) => {
      cards.forEach((k, i) => {
        const t0 = 0.3 + i * 0.25; const p = easeOut(ramp(lt, t0, t0 + 0.6)); k.c.style.opacity = p; k.c.style.transform = `translateY(${(1 - p) * 40}px)`;
        if (k.num !== null) { const q = easeOut(ramp(lt, t0 + 0.2, t0 + 1.6)); k.v.textContent = fmtNum(k.num * q) + k.suffix; }
      });
    };
  }
  function mountPoints(layer, s) {
    const root = cardBase(layer);
    const kicker = el("div", "kicker", root, "Yekun"); kicker.style.left = "400px"; kicker.style.top = "200px";
    const items = s.points.map((p, i) => { const e = el("div", "point", root); e.style.top = 300 + i * 150 + "px"; el("i", "", e); el("span", "", e, p); return e; });
    return (lt) => {
      kicker.style.opacity = easeOut(ramp(lt, 0.1, 0.6));
      items.forEach((e, i) => { const at = s.cues[i] ? s.cues[i].start - 0.15 : 0.5 + i; const p = easeOut(ramp(lt, at, at + 0.55)); e.style.opacity = p; e.style.transform = `translateX(${(1 - p) * -40}px)`; });
    };
  }
  function mountEnd(layer, s) {
    const root = cardBase(layer);
    const logo = el("img", "logo", root); logo.src = "assets/logo.png"; logo.style.top = "430px";
    const line = el("div", "endline", root, "Bütün nəzarət — bir yerdə.");
    const note = el("div", "endnote", root, s.note || "");
    const white = el("div", "", root); white.style.cssText = "position:absolute;inset:0;background:#eaf0f8;opacity:0";
    const c0 = s.cues[0] ? s.cues[0].start : 1;
    return (lt) => {
      const p = easeOut(ramp(lt, 0.1, 1.2)); logo.style.opacity = p; logo.style.transform = `translate(-50%, -50%) scale(${lerp(0.96, 1, p)})`;
      const l = easeOut(ramp(lt, c0 + 1.2, c0 + 1.9)); line.style.opacity = l; line.style.transform = `translateY(${(1 - l) * 18}px)`;
      note.style.opacity = easeOut(ramp(lt, c0 + 0.3, c0 + 1.0));
      white.style.opacity = ramp(lt, s.dur - 1.0, s.dur - 0.05);
    };
  }

  const MOUNTERS = { screen: mountScreen, title: mountTitle, logo: mountLogo, words: mountWords, stats: mountStats, points: mountPoints, end: mountEnd };
  function mountInto(layer, scene) {
    const m = mounts.get(layer);
    if (m && m.id === scene.id) return m.update;
    layer.textContent = "";
    const update = MOUNTERS[scene.type](layer, scene);
    mounts.set(layer, { id: scene.id, update });
    return update;
  }

  // ------------------------------------------------------------ HUD
  const hud = { caption: document.getElementById("caption"), demo: document.getElementById("demo"), note: document.getElementById("note"), sub: document.getElementById("sub") };
  function renderHud(s, lt) {
    const inOut = (a, b) => Math.min(ramp(lt, a, b), 1 - ramp(lt, s.dur - 0.45, s.dur - 0.1));
    if (s.type === "screen" && s.caption) { hud.caption.textContent = s.caption; hud.caption.style.opacity = inOut(0.25, 0.65); } else hud.caption.style.opacity = 0;
    hud.demo.style.opacity = s.demo && s.type === "screen" ? inOut(0.25, 0.65) : 0;
    if (s.type === "screen" && s.note) { hud.note.textContent = s.note; hud.note.style.opacity = inOut(0.4, 0.9) * 0.95; } else hud.note.style.opacity = 0;
    let cue = null;
    for (const c of s.cues) if (lt >= c.start - 0.08 && lt <= c.end + 0.18) { cue = c; break; }
    hud.sub.classList.toggle("top", !!s.subTop);
    if (TL.film.subtitles === false) cue = null; // burned-in subtitles disabled for this film
    if (cue) { hud.sub.textContent = cue.sub; hud.sub.style.opacity = Math.min(ramp(lt, cue.start - 0.08, cue.start + 0.06), 1 - ramp(lt, cue.end + 0.06, cue.end + 0.18)); }
    else { hud.sub.textContent = ""; hud.sub.style.opacity = 0; }
  }

  // ------------------------------------------------------------ seek
  const layerPrev = document.getElementById("layerPrev"), layerCur = document.getElementById("layerCur");
  function render(t) {
    const scenes = TL.scenes;
    let i = scenes.findIndex((s) => t < s.t1); if (i < 0) i = scenes.length - 1;
    const s = scenes[i]; const lt = clamp(t - s.t0, 0, s.dur);
    const fading = i > 0 && s.transition === "fade" && lt < s.fade;
    if (fading) { const p = scenes[i - 1]; mountInto(layerPrev, p)(p.dur); layerPrev.style.display = ""; layerCur.style.opacity = easeInOut(lt / s.fade); }
    else { layerPrev.style.display = "none"; layerCur.style.opacity = 1; }
    mountInto(layerCur, s)(lt);
    renderHud(s, lt);
  }
  window.seek = (t) => new Promise((resolve) => {
    render(t);
    let done = false; const fin = () => { if (!done) { done = true; resolve(true); } };
    requestAnimationFrame(() => requestAnimationFrame(fin));
    setTimeout(fin, 120);
  });
  window.__tl = () => TL;
})();
