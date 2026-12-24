// The page side of Dark websites (Labs, `labsDarkPages`; docs/design/dark-pages.md). It runs in the page itself, so it is plain
// JavaScript with no imports; core/darkPage.ts sends its text and checks every answer.
//
// It asks the page first: one that is dark already is left alone. Otherwise the page's own colours are turned where they are
// written, in its style sheets, so its hover colours, its order of rules and everything it adds later keep working. Lightness is
// turned and hue is kept; colours that are a brand's stay themselves. What style sheets do not say (pictures with dark ink, old
// attributes, words that ended up on a colour that stayed) is put right by looking at the drawn page, in short slices. Where the
// page's style sheets may not be read, one filter over the page does the job and turns pictures back.
// Nothing in the page is removed and nothing leaves it: only colours and a few words of state come back.
((key, opt) => {
  if (window[key]) return true;

  // ------------------------------------------------------------------ colour

  const NAMES = new Map("alicebluef0f8ff,antiquewhitefaebd7,aqua00ffff,aquamarine7fffd4,azuref0ffff,beigef5f5dc,bisqueffe4c4,black000000,blanchedalmondffebcd,blue0000ff,blueviolet8a2be2,browna52a2a,burlywooddeb887,cadetblue5f9ea0,chartreuse7fff00,chocolated2691e,coralff7f50,cornflowerblue6495ed,cornsilkfff8dc,crimsondc143c,cyan00ffff,darkblue00008b,darkcyan008b8b,darkgoldenrodb8860b,darkgraya9a9a9,darkgreen006400,darkgreya9a9a9,darkkhakibdb76b,darkmagenta8b008b,darkolivegreen556b2f,darkorangeff8c00,darkorchid9932cc,darkred8b0000,darksalmone9967a,darkseagreen8fbc8f,darkslateblue483d8b,darkslategray2f4f4f,darkslategrey2f4f4f,darkturquoise00ced1,darkviolet9400d3,deeppinkff1493,deepskyblue00bfff,dimgray696969,dimgrey696969,dodgerblue1e90ff,firebrickb22222,floralwhitefffaf0,forestgreen228b22,fuchsiaff00ff,gainsborodcdcdc,ghostwhitef8f8ff,goldffd700,goldenroddaa520,gray808080,green008000,greenyellowadff2f,grey808080,honeydewf0fff0,hotpinkff69b4,indianredcd5c5c,indigo4b0082,ivoryfffff0,khakif0e68c,lavendere6e6fa,lavenderblushfff0f5,lawngreen7cfc00,lemonchiffonfffacd,lightblueadd8e6,lightcoralf08080,lightcyane0ffff,lightgoldenrodyellowfafad2,lightgrayd3d3d3,lightgreen90ee90,lightgreyd3d3d3,lightpinkffb6c1,lightsalmonffa07a,lightseagreen20b2aa,lightskyblue87cefa,lightslategray778899,lightslategrey778899,lightsteelblueb0c4de,lightyellowffffe0,lime00ff00,limegreen32cd32,linenfaf0e6,magentaff00ff,maroon800000,mediumaquamarine66cdaa,mediumblue0000cd,mediumorchidba55d3,mediumpurple9370db,mediumseagreen3cb371,mediumslateblue7b68ee,mediumspringgreen00fa9a,mediumturquoise48d1cc,mediumvioletredc71585,midnightblue191970,mintcreamf5fffa,mistyroseffe4e1,moccasinffe4b5,navajowhiteffdead,navy000080,oldlacefdf5e6,olive808000,olivedrab6b8e23,orangeffa500,orangeredff4500,orchidda70d6,palegoldenrodeee8aa,palegreen98fb98,paleturquoiseafeeee,palevioletreddb7093,papayawhipffefd5,peachpuffffdab9,perucd853f,pinkffc0cb,plumdda0dd,powderblueb0e0e6,purple800080,rebeccapurple663399,redff0000,rosybrownbc8f8f,royalblue4169e1,saddlebrown8b4513,salmonfa8072,sandybrownf4a460,seagreen2e8b57,seashellfff5ee,siennaa0522d,silverc0c0c0,skyblue87ceeb,slateblue6a5acd,slategray708090,slategrey708090,snowfffafa,springgreen00ff7f,steelblue4682b4,tand2b48c,teal008080,thistled8bfd8,tomatoff6347,turquoise40e0d0,violetee82ee,wheatf5deb3,whiteffffff,whitesmokef5f5f5,yellowffff00,yellowgreen9acd32".split(",").map((s) => [s.slice(0, -6), s.slice(-6)]));
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const fromLinear = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

  /** sRGB (0 to 1) as OKLab lightness, chroma and hue. */
  function toLch(c) {
    const r = toLinear(c.r), g = toLinear(c.g), b = toLinear(c.b);
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
    return { L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, C: Math.hypot(A, B), h: Math.atan2(B, A) };
  }
  function toRgbRaw(L, C, h) {
    const A = C * Math.cos(h), B = C * Math.sin(h);
    const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
    return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  }
  /** Back to sRGB. A colour the screen cannot show gives up colourfulness, never its lightness or its hue. */
  function fromLch(L, C, h, a) {
    let lo = 0, hi = C, v = toRgbRaw(L, C, h);
    const fits = (x) => x.every((n) => n >= -0.0005 && n <= 1.0005);
    if (!fits(v)) {
      for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2; if (fits(toRgbRaw(L, mid, h))) lo = mid; else hi = mid; }
      v = toRgbRaw(L, lo, h);
    }
    const [r, g, b] = v.map((n) => fromLinear(clamp(n, 0, 1)));
    return { r, g, b, a };
  }

  const number = (s, whole) => (s.endsWith("%") ? (parseFloat(s) / 100) * whole : parseFloat(s));
  const angle = (s) => parseFloat(s) * (s.endsWith("turn") ? 360 : s.endsWith("grad") ? 0.9 : s.endsWith("rad") ? 180 / Math.PI : 1);
  function fromHsl(h, s, l, a) {
    const f = (n) => { const k = (((n + h / 30) % 12) + 12) % 12; return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)); };
    return { r: f(0), g: f(8), b: f(4), a };
  }
  /** One colour as CSS writes it, or null: anything else (a system colour, `currentcolor`, a newer form) is left alone. */
  function parse(text) {
    const s = String(text).trim().toLowerCase();
    if (s.charAt(0) === "#") {
      const x = s.slice(1);
      if (!/^(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(x)) return null;
      const full = x.length < 6 ? x.replace(/./g, "$&$&") : x, n = (i) => parseInt(full.slice(i, i + 2), 16) / 255;
      return { r: n(0), g: n(2), b: n(4), a: full.length > 6 ? n(6) : 1 };
    }
    const named = NAMES.get(s);
    if (named) return parse(`#${named}`);
    const m = /^(rgb|hsl|oklch|oklab|color)a?\(([^()]*)\)$/.exec(s);
    if (!m) return null;
    const p = m[2].split(/[\s,/]+/).filter(Boolean);
    if (m[1] === "color") { if (p.shift() !== "srgb") return null; }
    if (p.length < 3 || p.length > 4 || p.some((x) => !/^-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?(?:%|deg|turn|g?rad)?$/.test(x))) return null;
    const a = p[3] === undefined ? 1 : clamp(number(p[3], 1), 0, 1);
    const unit = (v) => clamp(v, 0, 1);
    if (m[1] === "rgb") return { r: unit(number(p[0], 255) / 255), g: unit(number(p[1], 255) / 255), b: unit(number(p[2], 255) / 255), a };
    if (m[1] === "color") return { r: unit(number(p[0], 1)), g: unit(number(p[1], 1)), b: unit(number(p[2], 1)), a };
    if (m[1] === "hsl") return fromHsl(angle(p[0]), unit(parseFloat(p[1]) / 100), unit(parseFloat(p[2]) / 100), a);
    if (m[1] === "oklch") return fromLch(unit(number(p[0], 1)), Math.max(0, number(p[1], 0.4)), (angle(p[2]) * Math.PI) / 180, a);
    const A = number(p[1], 0.4), B = number(p[2], 0.4);
    return fromLch(unit(number(p[0], 1)), Math.hypot(A, B), Math.atan2(B, A), a);
  }
  const byte = (v) => Math.round(clamp(v, 0, 1) * 255);
  /** Written the way a page's drawn style says it, so a colour made here is known again when it is read back. */
  function write(c) {
    const rgb = `${byte(c.r)}, ${byte(c.g)}, ${byte(c.b)}`, a = Math.round(c.a * 1000) / 1000;
    return a >= 1 ? `rgb(${rgb})` : `rgba(${rgb}, ${a})`;
  }
  const nameOf = (c) => `${byte(c.r)},${byte(c.g)},${byte(c.b)},${Math.round(c.a * 50)}`;
  const over = (top, under) => ({ r: top.r * top.a + under.r * (1 - top.a), g: top.g * top.a + under.g * (1 - top.a), b: top.b * top.a + under.b * (1 - top.a), a: 1 });
  const light = (c) => 0.2126 * toLinear(c.r) + 0.7152 * toLinear(c.g) + 0.0722 * toLinear(c.b);
  function contrast(a, b) { const x = light(a), y = light(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }

  // ---- what each colour becomes. "b" a ground, "g" a step of a gradient, "t" words and drawn icons, "e" an edge, "s" a shadow.

  const WHITE = { r: 1, g: 1, b: 1, a: 1 };
  const groundL = clamp(toLch(opt.ground).L, 0.14, 0.26);
  /** How light the page's own ground is. On a grey page its white cards stay the lighter ones. */
  let paperL = 1;
  /** A brand's colour: colourful enough that a person would name it. */
  const vivid = (x) => x.C >= 0.095;

  function turnGround(c, x) {
    if (vivid(x)) return x.L > 0.82 ? fromLch(0.82, x.C, x.h, c.a) : c;
    const deep = Math.min(x.C * 0.7, 0.04);
    let L = groundL + 0.3 * Math.max(0, paperL - x.L);
    if (paperL < 0.985 && x.L > paperL) L = groundL + (0.05 * (x.L - paperL)) / (1 - paperL);
    return L >= x.L ? c : fromLch(L, deep, x.h, c.a);
  }
  function turnWords(c, x) {
    const L = 0.96 - 0.44 * x.L;
    return L <= x.L ? c : fromLch(L, x.C, x.h, c.a);
  }
  function turnEdge(c, x) {
    if (vivid(x)) return x.L < 0.5 || x.L > 0.78 ? fromLch(clamp(x.L, 0.5, 0.78), x.C, x.h, c.a) : c;
    if (c.a < 0.5) return x.L < 0.5 ? { r: 1, g: 1, b: 1, a: Math.min(0.4, c.a * 1.25) } : c;
    return fromLch(0.6 - 0.3 * x.L, Math.min(x.C, 0.03), x.h, c.a);
  }
  function turnColour(c, role) {
    if (c.a === 0) return c;
    const x = toLch(c);
    if (role === "t") return turnWords(c, x);
    if (role === "e") return turnEdge(c, x);
    if (role === "s") return vivid(x) ? c : x.L > 0.5 ? turnGround(c, x) : { r: 0, g: 0, b: 0, a: Math.min(0.5, c.a * 1.5) };
    // A thin wash of black (a hover, a well) shows on light; the same wash of white shows on dark.
    if (role === "b" && c.a <= 0.25 && x.L < 0.4 && !vivid(x)) return { r: 1, g: 1, b: 1, a: c.a * 1.2 };
    // A thin wash of white belongs to a part that was dark already.
    if (role === "b" && c.a <= 0.3 && x.L > 0.6 && !vivid(x)) return c;
    return turnGround(c, x);
  }

  /** Colours made here, by role, with the colour they came from: never turned twice, and known again on the drawn page. */
  const made = { b: new Map(), g: new Map(), t: new Map(), e: new Map(), s: new Map() };
  const isMade = (c, role) => made[role].has(nameOf(c));
  function turned(text, role) {
    const c = parse(text);
    if (!c || isMade(c, role)) return null;
    const out = turnColour(c, role);
    if (out === c) return null;
    const s = write(out), back = parse(s);
    if (made[role].size < 4000) made[role].set(nameOf(back), c);
    return s;
  }

  // ------------------------------------------------------------------ values

  const OURS = "--mini-dark-";
  const COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|oklch|oklab|color)a?\([^()]*\)|(?<![-\w#.])[a-z]{3,20}(?![-\w(])/gi;
  const said = new Map();
  /** The page's own names for colours: where each is given, and what it is used for. */
  const names = new Map();
  let plan = [];

  /** The end of the bracket that opens at `at`. */
  function closes(s, at) {
    for (let i = at, depth = 0; i < s.length; i++) {
      const ch = s.charAt(i);
      if (ch === "(") depth++;
      else if (ch === ")" && --depth === 0) return i;
    }
    return -1;
  }
  /** Dark ink inside a drawing that is written into the style sheet itself (the arrow of a select, a tick). */
  const inkIn = (url) => (/^url\(["']?data:image\/svg\+xml(?!;base64)/i.test(url)
    ? url.replace(/((?:fill|stroke)(?:=|:)\s*(?:%22|%27|["'])?)((?:%23|#)[0-9a-f]{3,6}\b|[a-z]{3,20}\b|rgba?\([^()]*\))/gi, (all, before, ink) => {
      const next = turned(ink.replace("%23", "#"), "t"), c = next && parse(next);
      return c ? `${before}${ink.startsWith("#") ? "#" : "%23"}${[c.r, c.g, c.b].map((v) => byte(v).toString(16).padStart(2, "0")).join("")}` : all;
    })
    : url);

  /** One value with its colours turned for one use. The same text when there is nothing in it to turn. */
  function turnText(value, role, deep = 0) {
    if (value.length > 20000 || deep > 8) return value;
    const id = `${role}${value}`, had = said.get(id);
    if (had !== undefined) return had;
    let out = "", rest = value;
    for (let guard = 0; guard < 400; guard++) {
      const m = /\b(var|url)\(/i.exec(rest);
      if (!m) break;
      const open = m.index + m[0].length - 1, end = closes(rest, open);
      if (end < 0) break;
      out += plain(rest.slice(0, m.index), role);
      const whole = rest.slice(m.index, end + 1);
      if (m[1].toLowerCase() === "url") out += role === "b" || role === "g" ? inkIn(whole) : whole;
      else {
        const inner = /^\s*(--[-\w]+)\s*(?:,([\s\S]*))?$/.exec(rest.slice(open + 1, end));
        if (!inner || inner[1].startsWith(OURS)) out += whole;
        else {
          wanted(inner[1], role);
          const spare = inner[2] === undefined ? "" : `,${turnText(inner[2], role, deep + 1)}`;
          out += `var(${OURS}${role}${inner[1]}, var(${inner[1]}${spare}))`;
        }
      }
      rest = rest.slice(end + 1);
    }
    out += plain(rest, role);
    if (said.size < 20000) said.set(id, out);
    return out;
  }
  const plain = (s, role) => (s.length < 3 ? s : s.replace(COLOUR, (word) => turned(word, role) ?? word));

  /** A colour given as bare numbers, to be used inside `rgb()`, `hsl()` or `oklch()`: written back in the same form. */
  function turnNumbers(value, role) {
    const n = "-?(?:\\d+\\.?\\d*|\\.\\d+)", v = value.trim();
    const forms = { hsl: `^(${n})(?:deg)?[\\s,]+(${n})%[\\s,]+(${n})%$`, oklch: `^(${n}%)\\s+(${n})\\s+(${n})(?:deg)?$`, rgb: `^(${n})[\\s,]+(${n})[\\s,]+(${n})$` };
    const form = Object.keys(forms).find((f) => new RegExp(forms[f]).test(v)), m = form && new RegExp(forms[form]).exec(v);
    if (!m) return null;
    const c = parse(form === "hsl" ? `hsl(${m[1]} ${m[2]}% ${m[3]}%)` : `${form}(${m[1]} ${m[2]} ${m[3]})`);
    if (!c) return null;
    const s = turned(write(c), role), out = s && parse(s);
    if (!out) return null;
    const by = v.includes(",") ? ", " : " ";
    if (form === "rgb") return [out.r, out.g, out.b].map(byte).join(by);
    if (form === "oklch") { const x = toLch(out); return `${(x.L * 100).toFixed(2)}% ${x.C.toFixed(4)} ${((x.h * 180) / Math.PI).toFixed(2)}`; }
    const hi = Math.max(out.r, out.g, out.b), lo = Math.min(out.r, out.g, out.b), d = hi - lo, l = (hi + lo) / 2;
    const h = !d ? 0 : hi === out.r ? ((out.g - out.b) / d) % 6 : hi === out.g ? (out.b - out.r) / d + 2 : (out.r - out.g) / d + 4;
    return [`${(h * 60).toFixed(1)}`, `${(d ? (100 * d) / (1 - Math.abs(2 * l - 1)) : 0).toFixed(1)}%`, `${(l * 100).toFixed(1)}%`].join(by);
  }

  function entry(name) {
    const had = names.get(name), n = had ?? { uses: new Set(), given: [] };
    if (!had) names.set(name, n);
    return n;
  }
  /** A name is used for a role: everywhere it is given, its turned twin is given too. */
  function wanted(name, role) {
    const n = entry(name);
    if (n.uses.has(role)) return;
    n.uses.add(role);
    for (const g of n.given) twin(name, role, g);
  }
  function twin(name, role, g) {
    const value = turnNumbers(g.value, role) ?? turnText(g.value, role);
    plan.push([g.style, `${OURS}${role}${name}`, value, g.rank, null]);
  }
  function given(name, style, value, rank) {
    if (name.startsWith(OURS) || !value || value.length > 5000) return;
    const n = entry(name);
    const g = { style, value, rank };
    if (n.given.length < 2000) n.given.push(g);
    for (const role of n.uses) twin(name, role, g);
  }

  // ------------------------------------------------------------------ declarations

  const ROLE = new Map([
    ["color", "t"], ["-webkit-text-fill-color", "t"], ["-webkit-text-stroke-color", "t"], ["caret-color", "t"], ["text-decoration-color", "t"], ["-webkit-text-decoration-color", "t"],
    ["fill", "t"], ["stroke", "t"], ["stop-color", "g"], ["background-color", "b"], ["background-image", "g"], ["-webkit-mask-image", ""], ["scrollbar-color", "e"],
    ["border-top-color", "e"], ["border-right-color", "e"], ["border-bottom-color", "e"], ["border-left-color", "e"], ["border-block-start-color", "e"], ["border-block-end-color", "e"],
    ["border-inline-start-color", "e"], ["border-inline-end-color", "e"], ["outline-color", "e"], ["column-rule-color", "e"], ["box-shadow", "s"], ["-webkit-box-shadow", "s"], ["text-shadow", "s"],
  ]);
  /** With a `var()` inside, a short form has no long ones to read: it is turned whole. */
  const SHORT = [
    ["background", "b", /^background/], ["border", "e", /^border-(?!radius|.*radius|image|collapse|spacing)/], ["border-color", "e", /^border-.*color$/], ["border-top", "e", /^border-top-(?!.*radius)/],
    ["border-right", "e", /^border-right-/], ["border-bottom", "e", /^border-bottom-(?!.*radius)/], ["border-left", "e", /^border-left-/], ["border-inline", "e", /^border-inline-/], ["border-block", "e", /^border-block-/],
    ["border-inline-color", "e", /^border-inline-.*color$/], ["border-block-color", "e", /^border-block-.*color$/],
    ["outline", "e", /^outline-/], ["text-decoration", "t", /^text-decoration/], ["column-rule", "e", /^column-rule/],
  ];
  /** A shadow with no blur and no offset is an edge drawn another way. */
  const RING = /(?:^|\s)(?:0(?:px)?\s+){3}-?[\d.]+px/;
  function turnShadow(value) {
    const layers = [];
    for (let i = 0, from = 0, depth = 0; i <= value.length; i++) {
      const ch = value.charAt(i);
      if (ch === "(") depth++;
      else if (ch === ")") depth--;
      else if (i === value.length || (ch === "," && !depth)) { layers.push(value.slice(from, i)); from = i + 1; }
    }
    return layers.map((l) => turnText(l, RING.test(l) ? "e" : "s")).join(",");
  }
  const editing = (el) => !!el.isContentEditable;

  /** Every colour in one block of declarations, planned but not yet written. */
  function planStyle(style) {
    const n = Math.min(style.length, 600);
    let short = false;
    let clipped;
    /** Words drawn by their background: its colours are the words' then. */
    const clip = () => (clipped ??= /text/.test(style.getPropertyValue("-webkit-background-clip") || style.getPropertyValue("background-clip") || ""));
    for (let i = 0; i < n; i++) {
      const p = style[i];
      if (p.charAt(0) === "-" && p.charAt(1) === "-") { given(p, style, style.getPropertyValue(p), style.getPropertyPriority(p)); continue; }
      const role = ROLE.get(p);
      if (p === "color-scheme") { const v = style.getPropertyValue(p); if (/light/.test(v)) plan.push([style, p, "dark", style.getPropertyPriority(p), v]); continue; }
      const v = style.getPropertyValue(p);
      if (!v) { short = true; continue; }
      if (!role || v === "none" || v === "initial" || v === "inherit" || v === "currentcolor" || v === "transparent") continue;
      const use = (role === "b" || role === "g") && clip() ? "t" : role;
      const next = p.endsWith("box-shadow") ? turnShadow(v) : turnText(v, use);
      if (next !== v) plan.push([style, p, next, style.getPropertyPriority(p), v]);
    }
    if (short) for (const [p, role, covers] of SHORT) {
      const v = style.getPropertyValue(p);
      if (!v?.includes("var(")) continue;
      const next = turnText(v, p === "background" && clip() ? "t" : role);
      if (next !== v) plan.push([style, p, next, style.getPropertyPriority(p), v, covers]);
    }
  }

  /** Every colour that was changed: where, what the page had there and what it has now, so each can be put back by itself. */
  const log = [];
  let writing = false;
  const setAll = (style, list) => { for (const [q, w, r] of list) style.setProperty(q, w, r); };
  function commit() {
    if (!plan.length) return 0;
    const todo = plan;
    plan = [];
    writing = true;
    try {
      for (const [style, p, v, rank, was, covers] of todo) {
        try {
          // Writing a short form also takes the long ones that came after it: they go back on top.
          const later = [];
          if (covers) for (let i = 0; i < style.length; i++) { const q = style[i], w = style.getPropertyValue(q); if (w && q !== p && covers.test(q)) later.push([q, w, style.getPropertyPriority(q)]); }
          style.setProperty(p, v, rank);
          setAll(style, later);
          log.push({ style, p, rank, was, now: v, later });
        } catch { /* a value this engine does not take: the page's own stays */ }
      }
    } finally { writing = false; }
    if (observer) heard(observer.takeRecords(), true);
    return todo.length;
  }

  // ------------------------------------------------------------------ style sheets

  const seen = new WeakSet(), counted = new WeakMap();
  const MAX_RULES = 80000, MAX_ROOTS = 400;
  let rules = 0, closed = 0, roots = new Set();
  const printOnly = (m) => !!m && /\bprint\b/i.test(m) && !/\b(?:screen|all)\b|not\s+print/i.test(m);

  function* sheetsOf(root) {
    const lists = [root.styleSheets, root.adoptedStyleSheets];
    for (const list of lists) if (list) for (let i = 0; i < Math.min(list.length, 1000); i++) if (list[i] !== sheet) yield list[i];
  }
  function rulesOf(s) { try { return s.cssRules; } catch { return null; } }
  function* walkRules(list, deep = 0) {
    if (!list || deep > 12) return;
    for (let i = 0; i < list.length && rules < MAX_RULES; i++) {
      const r = list[i];
      if (r.styleSheet) { if (!printOnly(r.media?.mediaText)) yield* walkSheet(r.styleSheet, deep + 1); continue; }
      if (!seen.has(r)) {
        seen.add(r);
        rules++;
        // A font has no colours and a printed page keeps its own.
        if (r.style && r.type !== 5 && r.type !== 6) planStyle(r.style);
        if ((rules & 15) === 0) yield;
      }
      if (r.cssRules && !printOnly(r.media?.mediaText)) yield* walkRules(r.cssRules, deep + 1);
    }
  }
  function* walkSheet(s, deep = 0) {
    if (!s || s === sheet || printOnly(s.media?.mediaText)) return;
    const list = rulesOf(s);
    if (!list) { if (!seen.has(s)) { seen.add(s); if (!s.disabled) closed++; } return; }
    if (counted.get(s) === list.length && seen.has(s)) return;
    counted.set(s, list.length);
    seen.add(s);
    yield* walkRules(list, deep);
  }
  function* walkAll() {
    for (const root of [document, ...roots]) for (const s of sheetsOf(root)) yield* walkSheet(s);
  }
  function* walkInline(root) {
    if (!root.querySelectorAll) return;
    const list = root.querySelectorAll("[style]");
    if (root.style && root.hasAttribute?.("style")) planInline(root);
    for (let i = 0; i < Math.min(list.length, 20000); i++) { planInline(list[i]); if ((i & 15) === 15) yield; }
  }

  /** Attributes with nothing to turn, so a moving element costs one look. */
  const dull = new Set();
  const INLINE = /color|background|border|shadow|fill|stroke|outline|--/i;
  function planInline(el) {
    const text = el.getAttribute("style");
    if (!text || text.length > 20000 || dull.has(text)) return;
    if (!INLINE.test(text)) { if (dull.size < 4000) dull.add(text); return; }
    // Words being written are the person's: the element is not touched, the colour is turned from outside.
    if (editing(el)) { fromOutside(el, text); return; }
    const before = plan.length;
    planStyle(el.style);
    if (plan.length === before && dull.size < 4000) dull.add(text);
  }
  const outside = [];
  function fromOutside(el, text) {
    if (outside.length > 200 || dull.has(text)) return;
    dull.add(text);
    const body = [];
    for (const [p, role] of [["color", "t"], ["background-color", "b"], ["border-top-color", "e"], ["border-right-color", "e"], ["border-bottom-color", "e"], ["border-left-color", "e"]]) {
      const v = el.style.getPropertyValue(p), next = v && turnText(v, role);
      if (next && next !== v) body.push(`${p}:${next}!important`);
    }
    if (body.length) { const rule = `[style=${JSON.stringify(text)}]{${body.join(";")}}`; outside.push(rule); add(rule); }
  }

  // ------------------------------------------------------------------ our own sheet

  let sheet = null, styleEl = null;
  const MARK = "data-mini-dark";
  const own = [];
  function openSheet() {
    try {
      sheet = new CSSStyleSheet();
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch {
      styleEl = document.createElement("style");
      (document.head || document.documentElement).appendChild(styleEl);
      sheet = styleEl.sheet;
    }
  }
  /** The page may replace the list ours is in. */
  function keepSheet() {
    if (!sheet || paused) return;
    if (styleEl) { if (!styleEl.isConnected) { (document.head || document.documentElement).appendChild(styleEl); sheet = styleEl.sheet; own.forEach((r) => { put(r); }); } return; }
    for (const root of [document, ...roots]) if (!Array.prototype.includes.call(root.adoptedStyleSheets, sheet)) try { root.adoptedStyleSheets = [...root.adoptedStyleSheets, sheet]; } catch { /* closed to us */ }
  }
  const put = (rule) => { try { sheet.insertRule(rule, sheet.cssRules.length); return true; } catch { return false; } };
  function add(rule) { if (paused || put(rule)) own.push(rule); }
  function clearSheet() { own.length = 0; while (sheet?.cssRules.length) sheet.deleteRule(0); }

  /** Mini's ground, laid over the page while it is judged and turned. It changes nothing the page says about itself. */
  const VEIL = `:root::after{content:""!important;display:block!important;position:fixed!important;inset:0!important;width:auto!important;height:auto!important;margin:0!important;opacity:1!important;transform:none!important;z-index:2147483647!important;background:${write(opt.ground)}!important;pointer-events:none!important;animation:none!important;transition:none!important}`;
  /** The change is there at once: a page that fades its colours would otherwise slide from light to dark before one's eyes. */
  function still() {
    try { for (const a of document.getAnimations()) if (/color|background|fill|stroke|shadow/.test(a.transitionProperty || "")) a.finish(); } catch { /* an engine without the list: the page's own fade shows */ }
  }
  let veiled = false;
  function rewrite(list) { clearSheet(); for (const r of list) add(r); }

  // ------------------------------------------------------------------ is it dark already

  const sees = (q) => { try { return window.matchMedia(q).matches; } catch { return false; } };
  const styleOf = (el) => window.getComputedStyle(el);
  const solid = (el) => { const c = parse(styleOf(el).backgroundColor); return c && c.a > 0.5 ? over(c, WHITE) : null; };
  function schemeIsDark() {
    const s = styleOf(document.documentElement).colorScheme || "";
    const meta = document.querySelector?.('meta[name="color-scheme"]')?.getAttribute("content") || "";
    const says = /dark/.test(s) ? s : s === "" || s === "normal" ? meta : "";
    return /dark/.test(says) && (!/light/.test(says) || sees("(prefers-color-scheme: dark)"));
  }
  /** The colour behind the whole page, as the page has it now. */
  function paper() { return solid(document.documentElement) || (document.body && solid(document.body)) || (schemeIsDark() ? { r: 0.1, g: 0.1, b: 0.1, a: 1 } : WHITE); }
  /** The colour drawn at a point: the first ground that is not see-through. Null over a picture. */
  function drawnAt(x, y, base) {
    let el = document.elementFromPoint(x, y);
    for (let i = 0; el && i < 60; i++, el = el.parentElement || el.getRootNode?.().host) {
      if (/^(?:img|video|canvas|iframe|picture)$/.test(el.localName)) return null;
      const s = styleOf(el), c = parse(s.backgroundColor);
      if (c && c.a > 0.5) return over(c, base);
      if (/url\(/.test(s.backgroundImage) && el !== document.body && el !== document.documentElement) return null;
    }
    return base;
  }
  function darkAlready() {
    const base = paper(), dark = (c) => toLch(c).L < 0.45;
    if (!document.elementFromPoint || !innerWidth || !innerHeight) return dark(base);
    let yes = 0, no = 0;
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
      const c = drawnAt(((i + 0.5) / 7) * innerWidth, ((j + 0.5) / 7) * innerHeight, base);
      if (c) { if (dark(c)) yes++; else no++; }
    }
    return dark(base) ? yes >= no : yes > 2.5 * no;
  }

  // ------------------------------------------------------------------ putting right what is drawn

  const tokens = new Map(), back = new WeakMap();
  let fixes = 0, looked = 0, wordsFixed = 0;
  // Looking and changing never take turns: what is found waits for the end of the slice, so the page works its styles out once.
  let marks = [], markRules = [];
  function token(kind, value) {
    const id = `${kind}${value}`;
    const had = tokens.get(id);
    if (had) return had;
    if (tokens.size > 800) return null;
    const t = `${kind}${tokens.size}`;
    tokens.set(id, t);
    markRules.push(`[${MARK}~="${t}"]{${kind === "b" ? "background-color" : "color"}:${value}!important}`);
    return t;
  }
  function mark(el, t) {
    if (!t || editing(el)) return;
    marks.push([el, t]);
  }
  function flush() {
    if (!marks.length && !markRules.length) return;
    markRules.forEach(add);
    for (const [el, t] of marks) {
      const now = el.getAttribute(MARK);
      if (now?.split(" ").includes(t)) continue;
      el.setAttribute(MARK, now ? `${now} ${t}` : t);
      fixes++;
    }
    marks = [];
    markRules = [];
  }

  const PLATE = write(fromLch(0.9, 0, 0, 1));
  const LIFT = "invert(1) hue-rotate(180deg)";
  const TURN = "invert(1) contrast(.82) hue-rotate(180deg)", BACK = "hue-rotate(180deg) contrast(1.2195) invert(1)";
  const FIX_RULES = [
    `[${MARK}~="lift"]{filter:${LIFT}!important}`,
    `[${MARK}~="plate"]{background-color:${PLATE}!important}`,
    `[${MARK}~="ring"]{background-color:${PLATE}!important;border-radius:4px!important;box-shadow:0 0 0 4px ${PLATE}!important}`,
    `[${MARK}~="bare"]{background-image:none!important}`,
  ];

  const SKIP = /^(?:script|style|link|meta|title|head|template|noscript|br|source|track|param|base)$/;
  const SHAPES = "path,circle,rect,polygon,ellipse,line,polyline,text,use";
  const wordsIn = (el) => { for (let n = el.firstChild, i = 0; n && i < 50; n = n.nextSibling, i++) if (n.nodeType === 3 && /\S/.test(n.data)) return true; return false; };
  const root0 = () => {
    const c = paper(), was = made.b.get(nameOf(c));
    return { c, was: was ? over(was, WHITE) : WHITE, kind: toLch(c).L < 0.45 ? "turned" : "own" };
  };
  let floor = null;

  /** One element: what is behind it, and whether its words, its ground and its picture can still be seen. */
  function look(el) {
    const tag = el.localName;
    if (SKIP.test(tag)) return false;
    floor ??= root0();
    const under = back.get(el.parentElement || el.getRootNode?.().host) || floor;
    const s = styleOf(el), bg = parse(s.backgroundColor), img = s.backgroundImage;
    let here = under;
    looked++;
    const marked = el.getAttribute(MARK) || "";
    if (/plate|ring/.test(marked)) return false;
    if (tag === "img" && bg && bg.a > 0.5) {
      // Its site already gave this picture a ground to be seen on: that ground stays, a little softer.
      if (made.b.has(nameOf(bg))) mark(el, "plate");
      return false;
    }
    if (bg && bg.a > 0.02) {
      const was = made.b.get(nameOf(bg)), x = toLch(over(bg, under.c));
      if (was) here = { c: over(bg, under.c), was: over(was, under.was), kind: "turned" };
      else if (bg.a > 0.3 && toLch(bg).L > 0.55 && !vivid(toLch(bg))) {
        // Still light: said by an attribute, or by a style sheet that may not be read.
        const next = turnColour(bg, "b"), text = write(next);
        made.b.set(nameOf(parse(text)), bg);
        mark(el, token("b", text));
        here = { c: over(next, under.c), was: over(bg, under.was), kind: "turned" };
      } else here = { c: over(bg, under.c), was: over(bg, under.was), kind: x.L < 0.45 && under.kind === "turned" && bg.a < 0.5 ? "turned" : "own" };
    }
    if (img && img !== "none") {
      if (/url\(/.test(img)) {
        const small = el.offsetWidth <= 64 && el.offsetHeight <= 64;
        if (small && !el.firstElementChild && !wordsIn(el)) { if (here.kind === "turned" && !(bg && bg.a > 0.02) && /\.(?:svg|png|gif)\b|data:image\/(?:svg|png|gif)/i.test(img) && !/svg\+xml(?!;base64)/i.test(img)) mark(el, "lift"); }
        else if (/^repeat|repeat-[xy]/.test(s.backgroundRepeat) && !/cover|contain|%/.test(s.backgroundSize) && here.kind === "turned") mark(el, "bare");
        else if (!small && !/data:image\/svg/.test(img)) here = { ...here, kind: "picture" };
      } else {
        const first = /rgba?\([^()]*\)/.exec(img), c = first && parse(first[0]);
        if (c && c.a > 0.5 && !/text/.test(s.webkitBackgroundClip || s.backgroundClip || "")) { const was = made.g.get(nameOf(c)); here = { c: over(c, here.c), was: over(was || c, here.was), kind: was ? "turned" : "own" }; }
      }
    }
    back.set(el, here);
    if (tag === "img") { if (el.complete && el.naturalWidth) picture(el, here); return false; }
    if (tag === "canvas") { drawing(el, here, s); return false; }
    if (tag === "iframe") { if (here.kind === "turned" && !/fixed|absolute/.test(s.position) && !(bg && bg.a > 0.02)) mark(el, "plate"); return false; }
    if (tag === "svg") { drawn(el, here); return false; }
    if (tag === "video" || tag === "audio" || tag === "object" || tag === "embed") return false;
    if (wordsIn(el) || /^(?:input|textarea|select|button)$/.test(tag)) words(el, here, s);
    return true;
  }

  function words(el, here, s) {
    const c = parse(s.color);
    if (!c || c.a < 0.05 || /text/.test(s.webkitBackgroundClip || s.backgroundClip || "")) return;
    const was = made.t.get(nameOf(c));
    // Over a photo nothing was turned, so the page's own colour is the one that reads.
    if (here.kind === "picture") { if (was) { wordsFixed++; mark(el, token("t", write(was))); } return; }
    const now = contrast(over(c, here.c), here.c);
    if (now >= 4.5) return;
    // Never fainter than the page had it, and 4.5 to 1 wherever the page had that.
    const need = here.kind === "turned" ? 4.5 : Math.min(4.5, contrast(over(was || c, here.was), here.was));
    if (now >= need - 0.05) return;
    let best = was && contrast(over(was, here.c), here.c) >= need ? was : null;
    if (!best) {
      const x = toLch(was || c), up = light(here.c) < 0.18;
      for (let L = x.L; !best && L >= 0 && L <= 1; L += up ? 0.04 : -0.04) { const t = fromLch(L, x.C, x.h, 1); if (contrast(t, here.c) >= need) best = t; }
      best ||= up ? WHITE : { r: 0, g: 0, b: 0, a: 1 };
    }
    wordsFixed++;
    const text = write(best);
    if (!made.t.has(nameOf(best)) && best !== was) made.t.set(nameOf(best), was || c);
    mark(el, token("t", text));
  }

  /** What a picture is made of: see-through parts and dark ink. Null where the page itself may not read its dots. */
  let board = null, pictures = 0;
  function dots(source) {
    if (pictures++ > 400) return null;
    try {
      board ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      board.canvas.width = 24;
      board.canvas.height = 24;
      board.drawImage(source, 0, 0, 24, 24);
      const d = board.getImageData(0, 0, 24, 24).data;
      let clear = 0, ink = 0, dark = 0, colour = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 40) { clear++; continue; }
        const x = toLch({ r: d[i] / 255, g: d[i + 1] / 255, b: d[i + 2] / 255 });
        ink++;
        if (x.L < 0.5) dark++;
        if (x.C > 0.06) colour++;
      }
      return { clear: clear / 576, dark: ink ? dark / ink : 0, colour: ink ? colour / ink : 0, ink };
    } catch { board = null; return null; }
  }
  function picture(el, here) {
    if (here.kind !== "turned") return;
    const src = el.currentSrc || el.src || "";
    if (/\.jpe?g\b|^data:image\/jpe?g/i.test(src)) return;
    const d = dots(el);
    if (d) {
      if (d.clear < 0.06 || d.dark < 0.12 || !d.ink) return;
      mark(el, d.colour < 0.08 && d.dark > 0.6 ? "lift" : "ring");
    // Not ours to read: a plate behind it shows only where the picture is see-through.
    } else if (/\.(?:svg|png|gif|webp)\b|image\/(?:svg|png|gif|webp)|format=(?:png|webp)/i.test(src) || !/\.\w{3,4}(?:$|\?)/.test(src)) mark(el, "plate");
  }
  function drawing(el, here, s) {
    if (here.kind !== "turned" || /fixed|absolute/.test(s.position) || s.pointerEvents === "none") return;
    const d = el.width && el.height ? dots(el) : null;
    if (d?.ink && d.clear > 0.06 && d.dark > 0.02) mark(el, "plate");
    else if (!d?.ink && !later.has(el)) later.set(el, 0);
  }
  function drawn(el, here) {
    if (here.kind === "picture") return;
    const shapes = el.querySelectorAll(SHAPES), n = Math.min(shapes.length, 40);
    let all = 0, lost = 0;
    for (let i = 0; i < n; i++) {
      if (shapes[i].closest("defs,clipPath,mask")) continue;
      const s = styleOf(shapes[i]);
      for (const v of [s.fill, s.stroke]) { const c = parse(v); if (c && c.a > 0.05) { all++; if (contrast(over(c, here.c), here.c) < 2 && toLch(c).L < 0.55) lost++; } }
    }
    if (!all || !lost) return;
    if (lost === all || (lost / all > 0.3 && el.clientWidth <= 64)) mark(el, "lift");
    else if (lost / all > 0.3 && here.kind === "turned") mark(el, "ring");
  }

  // ------------------------------------------------------------------ the filter, where style sheets can't be read

  const MEDIA = "img,video,canvas,iframe,embed,object,svg image";
  const FILTER_RULES = [
    `:root{filter:${TURN}!important;background-color:#fff}`,
    `:is(${MEDIA}){filter:${BACK}!important}`,
    `[${MARK}~="back"]{filter:${BACK}!important}`,
    `[${MARK}~="back"] :is(${MEDIA},[${MARK}~="back"]){filter:none!important}`,
  ];
  /** Dark parts and photos set as a background are turned back whole: they were right as they were. */
  function lookFilter(el) {
    if (SKIP.test(el.localName) || /^(?:img|video|canvas|iframe|svg|object|embed)$/.test(el.localName)) return false;
    const s = styleOf(el), bg = parse(s.backgroundColor);
    looked++;
    const photo = /url\(/.test(s.backgroundImage) && !/svg/.test(s.backgroundImage) && el.offsetWidth > 64 && !/^repeat/.test(s.backgroundRepeat);
    const page = el === document.body || el === document.documentElement;
    const x = bg && bg.a > 0.6 ? toLch(bg) : null;
    if (!page && (photo || (x && (x.L < 0.42 || (vivid(x) && x.L < 0.72))))) { mark(el, "back"); return false; }
    return true;
  }

  // ------------------------------------------------------------------ work in short slices

  let mode = "wait", paused = false, longest = 0, spent = 0, stale = false;
  const took = {};
  const note = (what, t0) => { const ms = clock() - t0; longest = Math.max(longest, ms); spent += ms; took[what] = Math.max(took[what] || 0, Math.round(ms)); };
  const jobs = [];
  let running = false, timer = 0;
  const later = new Map();
  const clock = () => performance.now();
  const post = (() => {
    let fn = null;
    try { const ch = new MessageChannel(); ch.port1.onmessage = () => fn?.(); return (f) => { fn = f; ch.port2.postMessage(0); }; } catch { return (f) => { setTimeout(f, 0); }; }
  })();
  function slice(ms) {
    const t0 = clock();
    while (jobs.length && clock() - t0 < ms) {
      const job = jobs[0];
      let r;
      try { do r = job.steps.next(); while (!r.done && clock() - t0 < ms); } catch { r = { done: true }; }
      if (r.done) { jobs.splice(jobs.indexOf(job), 1); try { job.then?.(); } catch { /* the page is as it is */ } }
    }
    flush();
    note("slice", t0);
  }
  function pump() {
    running = false;
    if (paused || mode === "off") return;
    // Behind the ground there is nothing to press yet: longer turns, sooner done.
    slice(veiled ? opt.slice * 3 : opt.slice);
    if (jobs.length) run();
  }
  function run() { if (!running) { running = true; post(pump); } }
  function job(steps, then, first) { const j = { steps, then }; if (first) jobs.unshift(j); else jobs.push(j); run(); }

  function* lookUnder(top) {
    const each = mode === "filter" ? lookFilter : look;
    let el = top, n = 0;
    while (el && n < 60000) {
      if (el.shadowRoot) enter(el.shadowRoot);
      let go = false;
      try { go = el.isConnected && each(el); } catch { /* skip it */ }
      if ((++n & 7) === 0) yield;
      let next = go ? el.firstElementChild : null;
      while (!next && el && el !== top) { next = el.nextElementSibling; if (!next) el = el.parentElement; }
      if (!next && el === top) return;
      el = next;
    }
  }
  function enter(root) {
    if (roots.has(root) || roots.size >= MAX_ROOTS) return;
    roots.add(root);
    if (observer) observer.observe(root, WATCH);
    keepSheet();
    if (mode === "colours") {
      job((function* () { for (const s of sheetsOf(root)) yield* walkSheet(s); yield* walkInline(root); })(), () => { commit(); for (const el of root.children) job(lookUnder(el)); }, true);
    } else for (const el of root.children) job(lookUnder(el));
  }

  // ------------------------------------------------------------------ the page goes on

  const WATCH = { subtree: true, childList: true, attributes: true, attributeFilter: ["style", "class", "bgcolor", "color", "disabled", "media"] };
  let observer = null, lastCount = 0;
  const restless = new WeakMap();
  /** An element that rewrites its own colours over and over is left to it. */
  function tooOften(el) { const now = Date.now(), c = restless.get(el), n = c && now - c.at < 4000 ? c.n + 1 : 1; restless.set(el, { n, at: c && now - c.at < 4000 ? c.at : now }); return n > 40; }

  function newSheets() {
    // Until the page has been turned once, everything there is waits for that one change.
    if (mode !== "colours" || !observer) return;
    job(walkAll(), () => { if (commit()) stale = true; }, true);
  }
  function heard(records, ours) {
    if (ours || writing || paused || mode === "off" || mode === "own" || mode === "wait") return;
    let sheets = false;
    const fresh = [], t0 = clock();
    for (const r of records) {
      const t = r.target;
      if (r.type === "childList") {
        if (t.localName === "style") sheets = true;
        for (const n of r.addedNodes) {
          if (n.nodeType !== 1) continue;
          if (n.localName === "style" || n.localName === "link" || n.querySelector?.("style")) sheets = true;
          fresh.push(n);
        }
      } else if (t.localName === "style" || t.localName === "link") sheets = true;
      else if (r.attributeName === "style") { if (mode === "colours" && clock() - t0 < 8 && !tooOften(t)) { planInline(t); if (t === document.documentElement || t === document.body) floor = null; } }
      else if (!tooOften(t)) {
        // Another class may mean other colours: what was put right here is looked at again.
        writing = true;
        const old = t.hasAttribute(MARK) ? [t] : [];
        old.push(...Array.prototype.slice.call(t.querySelectorAll(`[${MARK}]`), 0, 200));
        for (const el of old) el.removeAttribute(MARK);
        writing = false;
        if (t === document.documentElement || t === document.body) floor = null;
        fresh.push(t);
      }
    }
    if (mode === "colours") {
      if (!sheets && fresh.length && document.styleSheets.length !== lastCount) sheets = true;
      lastCount = document.styleSheets.length;
      // Before anything is drawn: new style sheets and new inline colours, as far as a short moment goes.
      if (sheets || fresh.length) {
        const it = (function* () { yield* walkAll(); for (const n of fresh) yield* walkInline(n); })();
        let r;
        do r = it.next(); while (!r.done && clock() - t0 < 10);
        if (!r.done) job(it, commit, true);
      }
      commit();
    }
    keepSheet();
    for (const n of fresh.slice(0, 500)) if (n.isConnected) job(lookUnder(n));
    note("heard", t0);
  }

  function onLoad(e) {
    const t = e.target;
    if (paused || !t || (mode !== "colours" && mode !== "filter")) return;
    if (t.localName === "link") newSheets();
    else if (t.localName === "img" && mode === "colours") { const under = back.get(t) || back.get(t.parentElement); if (under) try { picture(t, under); flush(); } catch { /* as it is */ } }
  }

  // ------------------------------------------------------------------ start, and what the Browser asks

  const began = clock();
  let since = 0, checks = 0, shown = 0, waiting = null;
  /** Enough of the page to judge: a body with something in it, and its style sheets. Until they are in, nothing it says about colour holds. */
  function readable() {
    if (!document.body) return false;
    if (document.readyState === "complete") return true;
    if (document.readyState === "loading" && !document.body.firstElementChild) return false;
    since ||= clock();
    if (clock() - since > 1500) return true;
    for (const l of document.querySelectorAll('link[rel~="stylesheet"]')) if (!l.sheet && !l.disabled && !printOnly(l.media)) return false;
    return true;
  }
  function settle(next) { mode = next; veiled = false; }

  function decide() {
    if (mode !== "wait") return;
    if (!readable()) { timer = setTimeout(decide, document.visibilityState === "hidden" ? 100 : 12); return; }
    const t0 = clock();
    if (sees("(forced-colors: active)") || document.designMode === "on") { rewrite([]); settle("own"); return; }
    const isDark = darkAlready();
    if (isDark) { rewrite([]); settle("own"); return; }
    note("ask", t0);
    begin();
  }
  function begin() {
    const p = paper(), x = toLch(p);
    paperL = x.C < 0.05 && x.L > 0.75 ? x.L : 1;
    const bare = !solid(document.documentElement) && !solid(document.body);
    mode = "colours";
    lastCount = document.styleSheets.length;
    const turn = () => {
      if (mode !== "colours") return;
      if (paused) { waiting = turn; return; }
      const t0 = clock();
      commit();
      note("commit", t0);
      // Its forms, its scroll bars and whatever it leaves to the browser go dark as the browser draws them.
      const base = [":root{color-scheme:dark!important}", `:where(html){background-color:${bare ? write(opt.ground) : "transparent"}}`, ":where(mark){background-color:rgb(230, 200, 60);color:rgb(20, 20, 20)}", ...FIX_RULES, ...outside];
      if (bare) made.b.set(nameOf(opt.ground), WHITE);
      rewrite([...base, ...(veiled ? [VEIL] : [])]);
      floor = null;
      still();
      if (closed && stillLight()) { toFilter(); return; }
      const it = lookUnder(document.body);
      let r;
      do r = it.next(); while (!r.done && clock() - t0 < opt.slice * 1.5);
      flush();
      drop(VEIL);
      veiled = false;
      shown = clock() - began;
      note("turn", t0);
      if (!r.done) job(it);
      listen();
    };
    // The change itself has a turn of its own, so the page's one long breath is as short as it can be.
    job((function* () { yield* walkAll(); yield* walkInline(document); })(), () => { setTimeout(turn, 0); });
  }
  function drop(rule) {
    const i = own.indexOf(rule);
    if (i < 0) return;
    own.splice(i, 1);
    if (!paused) sheet.deleteRule(i);
  }
  /** After the turn, is the page still light where it is looked at? Then its colours are in style sheets that may not be read. */
  function stillLight() {
    let bad = 0, all = 0;
    const under = floor ?? root0(), list = document.body.querySelectorAll("*"), step = Math.max(1, Math.floor(list.length / 300));
    if (toLch(paper()).L > 0.6) return true;
    for (let i = 0; i < list.length; i += step) {
      const el = list[i];
      if (SKIP.test(el.localName)) continue;
      const s = styleOf(el), bg = parse(s.backgroundColor), ink = parse(s.color);
      const lamp = bg && bg.a > 0.5 && toLch(bg).L > 0.6 && !vivid(toLch(bg));
      if (!lamp && !wordsIn(el)) continue;
      all++;
      if (lamp || (ink && ink.a > 0.3 && !(bg && bg.a > 0.5) && contrast(ink, under.c) < 3)) bad++;
    }
    return all > 0 && bad / all > 0.15;
  }
  function toFilter() {
    undo();
    mode = "filter";
    rewrite([...FILTER_RULES]);
    const t0 = clock(), it = lookUnder(document.body);
    let r;
    do r = it.next(); while (!r.done && clock() - t0 < opt.slice * 1.5);
    flush();
    veiled = false;
    if (!r.done) job(it);
    listen();
  }

  function listen() {
    if (observer) return;
    try {
      observer = new MutationObserver((l) => { heard(l); });
      observer.observe(document.documentElement, WATCH);
      for (const r of roots) observer.observe(r, WATCH);
    } catch { observer = null; }
    // What arrived between the judging and now.
    if (mode === "colours") { newSheets(); job(walkInline(document), commit); }
  }
  /** Drawings that were still empty, style sheets added without a word, a page that turned out to be something else. */
  function again() {
    if (paused) return;
    checks++;
    if (mode === "own" && checks < 4) {
      if (!sees("(forced-colors: active)") && document.body && !darkAlready()) { begin(); }
    } else if (mode === "colours" && observer) {
      newSheets();
      floor = null;
      if (closed && stillLight()) { toFilter(); return; }
      if (stale) { stale = false; job(lookUnder(document.body)); }
      for (const [el, n] of later) { const under = back.get(el); if (n > 3 || !el.isConnected) later.delete(el); else { later.set(el, n + 1); if (under) try { drawing(el, under, styleOf(el)); } catch { /* as it is */ } } }
      flush();
    } else if (mode === "filter") job(lookUnder(document.body));
  }

  /** Put colours back, last first, or in again. Where the page has written something else since, the page's stays. */
  function swap(list, from, to) {
    // The engine writes a value its own way: ask it how, on a style that is nobody's.
    const spare = document.createElement("i").style, own = new Map();
    const asWritten = (p, v) => {
      const id = `${p}:${v}`;
      let w = own.get(id);
      if (w === undefined) { spare.setProperty(p, v); w = spare.getPropertyValue(p); own.set(id, w); spare.removeProperty(p); }
      return w;
    };
    writing = true;
    for (const e of list) {
      try {
        if (e.style.getPropertyValue(e.p) !== (e[from] === null ? "" : asWritten(e.p, e[from]))) continue;
        if (e[to] === null) e.style.removeProperty(e.p); else e.style.setProperty(e.p, e[to], e.rank);
        setAll(e.style, e.later);
      } catch { /* gone */ }
    }
    writing = false;
    if (observer) observer.takeRecords();
  }
  const undo = () => { swap([...log].reverse(), "now", "was"); };
  const redo = () => { swap(log, "was", "now"); };
  /** On paper the page is as its site made it: everything comes off for the printer and goes back after. */
  function pause() {
    if (paused || (mode !== "colours" && mode !== "filter")) return;
    paused = true;
    while (sheet?.cssRules.length) sheet.deleteRule(0);
    if (mode === "colours") undo();
  }
  function resume() {
    if (!paused) return;
    paused = false;
    own.forEach(put);
    if (mode === "colours") redo();
    const go = waiting;
    waiting = null;
    go?.();
    run();
  }

  const hears = [["beforeprint", pause, window], ["afterprint", resume, window], ["load", onLoad, document]];
  for (const [name, fn, on] of hears) on.addEventListener(name, fn, { capture: true, passive: true });
  const soon = [];
  const afterLoad = () => { for (const ms of [0, 700, 2500]) soon.push(setTimeout(again, ms)); };
  if (document.readyState === "complete") afterLoad(); else window.addEventListener("load", afterLoad, { once: true });

  const api = {
    state: () => ({ mode: paused ? "paper" : mode, rules, closed, looked, fixes, words: wordsFixed, longest: Math.round(longest), took: { ...took }, spent: Math.round(spent), ready: Math.round(began), shown: Math.round(shown) }),
    pause: () => { pause(); return true; },
    resume: () => { resume(); return true; },
    /** The page as its site made it, and nothing of this left in it. */
    stop: () => {
      clearTimeout(timer);
      soon.forEach(clearTimeout);
      window.removeEventListener("load", afterLoad);
      if (observer) observer.disconnect();
      for (const [name, fn, on] of hears) on.removeEventListener(name, fn, { capture: true });
      jobs.length = 0;
      if (mode === "colours" && !paused) undo();
      mode = "off";
      still();
      for (const root of [document, ...roots]) {
        for (const el of root.querySelectorAll(`[${MARK}]`)) el.removeAttribute(MARK);
        try { if (!styleEl) root.adoptedStyleSheets = Array.prototype.filter.call(root.adoptedStyleSheets, (s) => s !== sheet); } catch { /* none */ }
      }
      styleEl?.remove();
      delete window[key];
      return true;
    },
    ...(opt.test ? { parse, turnColour, turnText, turnNumbers, contrast, write, toLch, paper: (L) => { paperL = L; } } : {}),
  };
  openSheet();
  Object.defineProperty(window, key, { value: api, configurable: true, enumerable: false, writable: false });
  // Before the page has drawn anything, Mini's own dark ground stands in for it.
  if (typeof window.__miniDarkStart === "function" || document.readyState === "loading" || (performance.getEntriesByType?.("paint").length === 0 && document.visibilityState === "visible")) { veiled = true; add(VEIL); }
  decide();
  return true;
})
