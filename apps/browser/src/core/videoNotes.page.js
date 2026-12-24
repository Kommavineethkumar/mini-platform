// The page side of Notes on a video (Labs, `labsVideoNotes`; docs/design/video-notes.md). It runs in the page itself, so it is plain
// JavaScript with no imports; core/videoNotesPage.ts sends its text and checks every answer.
//
// It says which long videos the page has and how they stand, and does at most one thing to one of them. It never presses anything and
// reads no words of the page. The one thing it can leave behind is the part being repeated, one listener on the video, which takes
// itself away when the Browser has not asked for it for a while.
((op) => {
  const MAX_FRAMES = 10, MAX_VIDEOS = 50, MAX_LISTED = 5, MIN_W = 120, MIN_H = 60;
  const num = (x) => (typeof x === "number" && Number.isFinite(x) ? x : -1);
  const box = (el) => { try { const r = el.getBoundingClientRect(); return { x: num(r.left), y: num(r.top), w: Math.max(0, num(r.width)), h: Math.max(0, num(r.height)) }; } catch { return { x: 0, y: 0, w: 0, h: 0 }; } };

  // The page's own videos, and those in frames of the same site. A frame of another site can't be looked into.
  const all = [];
  let away = null;
  const take = (doc, dx, dy) => { for (const v of doc.querySelectorAll("video")) { if (all.length >= MAX_VIDEOS) return; all.push({ v, dx, dy }); } };
  take(document, 0, 0);
  const frames = document.querySelectorAll("iframe");
  for (let i = 0; i < Math.min(frames.length, MAX_FRAMES); i++) {
    const f = frames[i], r = box(f);
    let inner = null;
    try { inner = f.contentDocument; } catch { /* another site's */ }
    const src = String(f.src || f.getAttribute("data-src") || "").slice(0, 600);
    // One of another site that didn't load leaves an empty page of this one in its place.
    let other = !inner;
    try { other = other || (/^https?:/.test(src) && new URL(src).origin !== location.origin); } catch { /* no address */ }
    if (inner) take(inner, r.x, r.y);
    if (other && r.w >= 300 && r.h >= 150 && (!away || r.w * r.h > away.size)) away = { size: r.w * r.h, src };
  }

  // A live stream has no end; the page's players also say so where their stream looks like it had one.
  let live = false;
  try { live = !!document.querySelector(".ytp-time-display.ytp-live"); } catch { /* no such player */ }
  const list = [];
  for (let n = 0; n < all.length && list.length < MAX_LISTED; n++) {
    const { v, dx, dy } = all[n], len = num(v.duration), r = box(v);
    if (len < op.min || live || r.w < MIN_W || r.h < MIN_H || (v.readyState >= 1 && !(v.videoWidth > 0))) continue;
    list.push({ v, n, x: r.x + dx, y: r.y + dy, w: r.w, h: r.h, len });
  }
  const say = (e) => ({ n: e.n, src: String(e.v.currentSrc || e.v.src || "").slice(0, 600), at: num(e.v.currentTime), len: e.len, on: !e.v.paused && !e.v.ended, rate: num(e.v.playbackRate) });

  // The one the person means: the one they were on, else the one that plays, else one that was begun, else the largest.
  let pick = list.find((e) => e.n === op.n && Math.abs(e.len - op.len) < 2) || null;
  const plays = list.filter((e) => !e.v.paused && !e.v.ended);
  if (plays.length === 1 && !op.stay) pick = plays[0];
  if (!pick) {
    const rank = (e) => (!e.v.paused && !e.v.ended ? 4 : e.v.currentTime > 0 ? 2 : 0);
    for (const e of list) if (!pick || rank(e) > rank(pick) || (rank(e) === rank(pick) && e.w * e.h > pick.w * pick.h)) pick = e;
  }

  const answer = () => ({ href: String(location.href).slice(0, 4000), title: String(document.title).slice(0, 300), list: list.map(say), pick: pick ? pick.n : -1, away: !list.length && away ? away.src : "", loop: !!(op.key && window[op.key]) });
  const out = { did: null };
  const v = pick?.v, end = pick ? pick.len : 0;
  // What is asked for one video is never done to another: an advert can take its place in the same player.
  const same = !!v && (op.n === undefined || (pick.n === op.n && Math.abs(pick.len - op.len) < 2));
  const loop = op.key ? window[op.key] : null;
  if (loop && (loop.v !== v || Math.abs(num(v?.duration) - loop.len) >= 2)) loop.stop();
  else if (loop) loop.until = Date.now() + op.keep;

  if (op.do === "unloop") { if (loop) loop.stop(); out.did = true; }
  else if (op.do && op.do !== "read") {
    if (!same) out.did = false;
    else if (op.do === "seek" || op.do === "skip") { v.currentTime = Math.max(0, Math.min(end - 0.2, op.do === "skip" ? v.currentTime + op.to : op.to)); out.did = true; }
    else if (op.do === "rate") {
      // The sound keeps its pitch, whatever the page chose.
      try { v.preservesPitch = true; v.webkitPreservesPitch = true; } catch { /* the engine's own way stays */ }
      v.playbackRate = op.to; out.did = true;
    }
    else if (op.do === "pause") { out.did = !v.paused; v.pause(); }
    else if (op.do === "play") { const p = v.play(); p?.catch?.(() => {}); out.did = true; }
    else if (op.do === "loop") {
      if (loop && window[op.key]) loop.stop();
      const a = op.a, b = Math.min(op.b, end - 0.3);
      const on = () => {
        if (Date.now() > it.until || Math.abs(num(v.duration) - it.len) >= 2) { it.stop(); return; }
        const t = v.currentTime;
        // Only when it plays past the end of the part: the person can still go elsewhere in the video.
        if (!v.seeking && t >= b && t < b + 2 + v.playbackRate) v.currentTime = a;
      };
      const it = { v, len: end, until: Date.now() + op.keep, stop: () => { v.removeEventListener("timeupdate", on); try { delete window[op.key]; } catch { window[op.key] = undefined; } } };
      Object.defineProperty(window, op.key, { value: it, configurable: true, writable: true, enumerable: false });
      v.addEventListener("timeupdate", on);
      if (v.currentTime < a || v.currentTime >= b) v.currentTime = a;
      out.did = true;
    }
    else if (op.do === "tracks") {
      out.did = [];
      for (const t of v.querySelectorAll("track")) {
        if (out.did.length >= 40) break;
        if (/^(subtitles|captions)$/.test(t.kind) && t.src) out.did.push({ lang: String(t.srclang || "").slice(0, 20), name: String(t.label || "").slice(0, 80), src: String(t.src).slice(0, 2000) });
      }
    }
    else if (op.do === "frame") {
      const place = { x: pick.x, y: pick.y, w: pick.w, h: pick.h, vw: num(window.innerWidth), vh: num(window.innerHeight) };
      // Protected video is left alone, also where the engine would hand over a black picture.
      if (v.mediaKeys || v.webkitKeys) out.did = { no: "protected" };
      else if (v.readyState < 2 || !v.videoWidth) out.did = { no: "wait" };
      else {
        try {
          const w = Math.min(op.wide, v.videoWidth), h = Math.max(1, Math.round((w * v.videoHeight) / v.videoWidth)), c = document.createElement("canvas");
          c.width = w; c.height = h;
          const g = c.getContext("2d");
          g.drawImage(v, 0, 0, w, h);
          let src = c.toDataURL("image/jpeg", 0.8);
          if (src.length > op.most) src = c.toDataURL("image/jpeg", 0.5);
          out.did = src.length > op.most ? { no: "large" } : { src, w, h };
        } catch { out.did = { no: "site", place }; }
      }
    }
  }
  return { ...answer(), did: out.did };
})
