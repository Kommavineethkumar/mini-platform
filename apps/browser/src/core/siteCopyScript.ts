// The page script that copies the parts of a card as the site draws them (Labs, `labs.sitecards`; docs/design/live-cards.md): boxes,
// words, computed styles and small pictures, as the plain data of `@mini/types/pageCopy`. It only reads. Everything it answers is
// checked again by `readPageCopy`. What someone types is left out, as in the scripts beside it, and so is anything the page hides.
//
// A picture is taken only when the page itself may read its pixels (its own, or shared with it): nothing is loaded for a copy.
import { COPY_LIMITS, COPY_STYLES, INHERITED, SHAPE_ATTRS, SHAPES } from "@mini/types/pageCopy";
import { COMMON, FIND } from "./siteCardScript";
import type { CardPart } from "./siteCards";

/** Copy `parts` from the open page: one entry for each, null when the part is gone or draws nothing. `parts` must have passed `cardOf`. */
export function copyPartsScript(parts: readonly Pick<CardPart, "find">[]): string {
  return `(function(parts){
  try {${COMMON}
  ${FIND}
  var PLAIN = ${JSON.stringify(COPY_STYLES)}, NAMES = Object.keys(PLAIN), TAKEN = {};
  ${JSON.stringify(INHERITED)}.forEach(function(n){ TAKEN[n] = true; });
  var SHAPES = ${JSON.stringify(SHAPES)}, ATTRS = ${JSON.stringify(SHAPE_ATTRS)};
  var solid = function(c){ return c && c !== "transparent" && !/^rgba\\(.*,\\s*0\\)$/.test(c); };
  var copy = function(el){
    var styles = [], known = {}, nodes = 0, text = 0, images = 0;
    var styleOf = function(cs, up){
      var out = {}, key = "";
      for (var i = 0; i < NAMES.length; i++) {
        var n = NAMES[i], v = cs.getPropertyValue(n);
        if (!v || v === PLAIN[n] || v.length > 600 || /url\\(/i.test(v)) continue;
        if (up && TAKEN[n] && v === up.getPropertyValue(n)) continue;
        if (/^border-(top|right|bottom|left)-color$/.test(n) && cs.getPropertyValue(n.replace("color", "width")) === "0px") continue;
        out[n] = v; key += n + ":" + v + ";";
      }
      if (known[key] === undefined) { if (styles.length >= ${COPY_LIMITS.styles}) return -1; known[key] = styles.push(out) - 1; }
      return known[key];
    };
    var words = function(v){ var t = String(v).replace(/[\\t\\n\\r ]+/g, " ").slice(0, Math.max(0, ${COPY_LIMITS.text} - text)); text += t.length; return t; };
    var picture = function(im){
      if (images >= ${COPY_LIMITS.images}) return null;
      try {
        var r = im.getBoundingClientRect(), k = Math.min(2, window.devicePixelRatio || 1), w = Math.round(Math.min(r.width * k, 640)), h = Math.round(w * r.height / r.width);
        if (!(w > 0) || !(h > 0) || h > 1200) return null;
        var c = document.createElement("canvas"); c.width = w; c.height = h;
        var g = c.getContext("2d"), iw = im.naturalWidth || im.videoWidth || im.width, ih = im.naturalHeight || im.videoHeight || im.height;
        if (!iw || !ih) return null;
        var cover = getComputedStyle(im).objectFit === "cover", s = cover ? Math.max(w / iw, h / ih) : Math.min(w / iw, h / ih);
        if (cover || getComputedStyle(im).objectFit === "contain") g.drawImage(im, (w - iw * s) / 2, (h - ih * s) / 2, iw * s, ih * s); else g.drawImage(im, 0, 0, w, h);
        var d = c.toDataURL("image/png");
        if (d.length > ${COPY_LIMITS.image}) d = c.toDataURL("image/jpeg", 0.8);
        if (d.length > ${COPY_LIMITS.image} || d.length < 30) return null;
        images++; return d;
      } catch (e) { return null; }
    };
    var shapesOf = function(n, depth){
      var out = [];
      for (var c = n.firstElementChild; c && out.length < 60 && depth < 6; c = c.nextElementSibling) {
        if (SHAPES.indexOf(c.localName) < 0) continue;
        var a = {};
        for (var i = 0; i < ATTRS.length; i++) { var v = c.getAttribute(ATTRS[i]); if (v && v.length <= 4000) a[ATTRS[i]] = v; }
        if (c.localName === "g") { var inner = shapesOf(c, depth + 1); for (var q = 0; q < inner.length && out.length < 60; q++) { for (var m in a) if (m !== "transform" && inner[q].a[m] === undefined) inner[q].a[m] = a[m]; if (a.transform) inner[q].a.transform = a.transform + (inner[q].a.transform ? " " + inner[q].a.transform : ""); out.push(inner[q]); } }
        else out.push({ t: c.localName, a: a });
      }
      return out;
    };
    var before = function(n, which, cs){
      var p = getComputedStyle(n, which), v = p.content;
      if (!v || v === "none" || v === "normal" || !/^"([^"\\\\]|\\\\.)*"$/.test(v)) return null;
      var said = ""; try { said = JSON.parse(v); } catch (e) { return null; }
      if (nodes++ > ${COPY_LIMITS.nodes}) return null;
      return { s: styleOf(p, cs), c: said ? [words(said)] : [] };
    };
    var box = function(n, up, depth){
      if (depth > ${COPY_LIMITS.depth} || nodes >= ${COPY_LIMITS.nodes} || n.matches(HIDDEN) || n.matches(TYPED)) return null;
      var cs = getComputedStyle(n);
      if (cs.display === "none" || cs.visibility === "hidden" || cs.visibility === "collapse") return null;
      nodes++;
      var out = { s: styleOf(cs, up) }, tag = n.localName;
      if (tag === "img" || tag === "canvas" || tag === "video") { var d = picture(n); if (d) out.img = d; else out.c = []; return out; }
      if (tag === "svg") { out.svg = shapesOf(n, 0); out.vb = n.getAttribute("viewBox") || "0 0 " + (parseFloat(cs.width) || 24) + " " + (parseFloat(cs.height) || 24); return out; }
      var kids = [], b = before(n, "::before", cs); if (b) kids.push(b);
      if (cs.display === "contents") delete out.s;
      for (var k = n.firstChild; k && nodes < ${COPY_LIMITS.nodes}; k = k.nextSibling) {
        if (k.nodeType === 3) { if (/[^\\s]/.test(k.nodeValue) || kids.length) { var t = words(k.nodeValue); if (t) kids.push(t); } }
        else if (k.nodeType === 1) { var x = box(k, cs, depth + 1); if (x) kids.push(x); }
      }
      var a = before(n, "::after", cs); if (a) kids.push(a);
      out.c = kids;
      return out;
    };
    var r = el.getBoundingClientRect(), bg = "";
    if (!(r.width > 0) || !(r.height > 0)) return null;
    for (var a = el; a && a.nodeType === 1 && !bg; a = a.parentElement) { var c = getComputedStyle(a).backgroundColor; if (solid(c)) bg = c; }
    var root = box(el, null, 0);
    return root && { w: Math.min(r.width, ${COPY_LIMITS.side}), h: Math.min(r.height, ${COPY_LIMITS.side}), bg: bg || "rgb(255, 255, 255)" /* style-ok: the browser's own page colour */, styles: styles, root: root };
  };
  return parts.map(function(p){ var el = find(p.find); if (!el || typed(el)) return null; try { return copy(el); } catch (e) { return null; } });
  } catch (e) { return null; }
})(${JSON.stringify(parts.map((p) => ({ find: p.find }))).replace(/</g, "\\u003c")})`;
}
