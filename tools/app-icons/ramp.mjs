// The Jelly tone ramp: one hue (an OKLCH angle, 0 to 360) in, four hex tones out, with the contrast checks they pass.
const LIGHT_BG = "#ececf0";
const DARK_BG = "#1c1c1e";
const STEPS = { light: [0.88, 0.11], mid: [0.72, 0.19], deep: [0.5, 0.17], shade: [0.36, 0.12] };
const ORANGE = { light: "#FFE489", mid: "#FC9E3D", deep: "#D9480F", shade: "#8F2D0A" };

function toLinear(l, c, h) {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
    -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
    -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
  ];
}
const inGamut = (rgb) => rgb.every((v) => v >= -0.0005 && v <= 1.0005);
const encode = (v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const hex2 = (v) => Math.round(Math.min(1, Math.max(0, encode(v))) * 255).toString(16).padStart(2, "0");

function oklchHex(l, c, h) {
  let lo = 0;
  let hi = c;
  if (!inGamut(toLinear(l, c, h))) {
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(toLinear(l, mid, h))) lo = mid;
      else hi = mid;
    }
    c = lo;
  }
  return `#${toLinear(l, c, h).map(hex2).join("")}`.toUpperCase();
}

function luminance(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

/** WCAG contrast ratio between two hex colours. */
export function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** The light, mid, deep and shade tones for a hue. The word "orange" gives the fixed Mini orange. */
export function ramp(hue) {
  if (hue === "orange") return { ...ORANGE };
  return Object.fromEntries(Object.entries(STEPS).map(([k, [l, c]]) => [k, oklchHex(l, c, hue)]));
}

/** Plain sentences for each contrast rule the tones miss; empty when they pass. */
export function toneProblems(t) {
  const out = [];
  if (contrast(t.deep, LIGHT_BG) < 3) out.push(`deep ${t.deep} is under 3:1 on the light background`);
  if (contrast(t.mid, DARK_BG) < 3) out.push(`mid ${t.mid} is under 3:1 on the dark background`);
  if (contrast(t.mid, LIGHT_BG) < 1.6) out.push(`mid ${t.mid} is under 1.6:1 on the light background`);
  return out;
}

/** One printable line: the tones for a hue and how they score on the light and dark backgrounds. */
export function describe(hue) {
  const t = ramp(hue);
  const c = (a, b) => contrast(a, b).toFixed(2);
  const scores = `deep/light ${c(t.deep, LIGHT_BG)}  mid/dark ${c(t.mid, DARK_BG)}  mid/light ${c(t.mid, LIGHT_BG)}`;
  const problems = toneProblems(t);
  return [`light ${t.light}  mid ${t.mid}  deep ${t.deep}  shade ${t.shade}`, scores, problems.join("; ") || "contrast ok"];
}
