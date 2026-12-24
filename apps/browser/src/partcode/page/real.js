// The page side of "which file and line did this come from": a page built from other files (Vite, webpack) runs served files, and a
// served file's own source map says the real ones. Asked of the page's own server only. Used by "Open the code for this part"
// (part.js) and by the errors of a page on this computer (../../sites/page/site.js).
//
// Loaded as text (`?raw`) and evaluated: the whole file is one expression, a function from a place in a served file
// ({url, line, col}, from 1) to a promise of {file, base?, line, col}, or of null when nobody says.
(() => {
  const MAP_MAX = 12_000_000;
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  /** Where `line`:`col` of the served file (from 1) comes from, by the map's own arithmetic: {source, line, col} or null. */
  const mapped = (map, line, col) => {
    if (!map || typeof map.mappings !== "string" || !Array.isArray(map.sources)) return null;
    let src = 0, sl = 0, sc = 0, at = 0, best = null;
    const s = map.mappings;
    const vlq = () => {
      let r = 0, shift = 0, d;
      do { d = B64.indexOf(s[at++]); r += (d & 31) * 2 ** shift; shift += 5; } while (d & 32);
      return r % 2 ? -((r - 1) / 2) : r / 2;
    };
    for (let l = 1; l <= line && at <= s.length; l++) {
      let gen = 0;
      while (at < s.length && s[at] !== ";") {
        if (s[at] === ",") { at++; continue; }
        gen += vlq();
        if (at < s.length && s[at] !== "," && s[at] !== ";") {
          src += vlq(); sl += vlq(); sc += vlq();
          if (at < s.length && s[at] !== "," && s[at] !== ";") vlq();
          if (l === line && (!best || gen <= col - 1)) best = { source: src, line: sl + 1, col: sc + 1 };
        }
      }
      at++;
    }
    return best && typeof map.sources[best.source] === "string" ? { source: map.sources[best.source], root: map.sourceRoot || "", line: best.line, col: best.col } : null;
  };
  const real = async (f) => {
    const url = new URL(f.url);
    if (url.origin !== location.origin) return null;
    const text = await (await fetch(url.href, { cache: "force-cache", credentials: "same-origin" })).text();
    if (text.length > MAP_MAX) return null;
    const i = text.lastIndexOf("sourceMappingURL=");
    if (i < 0) return { file: url.pathname, line: f.line, col: f.col };
    const ref = /^[^\s*'"]+/.exec(text.slice(i + 17))?.[0] ?? "";
    let map;
    if (ref.startsWith("data:")) {
      const comma = ref.indexOf(","), body = ref.slice(comma + 1);
      map = JSON.parse(/;base64$/.test(ref.slice(0, comma)) ? new TextDecoder().decode(Uint8Array.from(atob(body), (c) => c.charCodeAt(0))) : decodeURIComponent(body));
    } else {
      const m = new URL(ref, url);
      if (m.origin !== location.origin) return null;
      map = await (await fetch(m.href, { credentials: "same-origin" })).json();
    }
    // An index map is one map per piece: the piece that starts last before the place.
    if (Array.isArray(map.sections)) {
      const s = map.sections.filter((x) => x.map && (x.offset.line < f.line - 1 || (x.offset.line === f.line - 1 && x.offset.column <= f.col - 1))).pop();
      if (!s) return null;
      const m = mapped(s.map, f.line - s.offset.line, f.line - 1 === s.offset.line ? f.col - s.offset.column : f.col);
      return m && { file: m.root + m.source, base: url.pathname, line: m.line, col: m.col };
    }
    const m = mapped(map, f.line, f.col);
    return m && { file: m.root + m.source, base: url.pathname, line: m.line, col: m.col };
  };
  return real;
})()
