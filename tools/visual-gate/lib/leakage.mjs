// Check 9, theme leakage, resolved from recorded data (report.mjs): which colours a pack's visible elements use, the
// pack's own token values, and Classic's token values for the same scheme.
const norm = (c) => { const m = String(c).match(/[\d.]+/g); if (!m) return String(c); const [r, g, b, a = "1"] = m; return Number(a) < 0.5 ? null : `${Math.round(r)},${Math.round(g)},${Math.round(b)}`; };
const tokenSet = (t) => new Set(Object.values(t || {}).map(norm).filter(Boolean));

/** Elements in a non-Classic pack painted with a Classic-only colour, or a pure #fff/#000 panel the pack does not define. */
export function leakage({ pack, classicTokens, packTokens, palette }) {
  if (pack === "classic") return [];
  const C = tokenSet(classicTokens), P = tokenSet(packTokens);
  const classicOnly = new Set([...C].filter((c) => !P.has(c)));
  const out = [];
  for (const e of palette || []) {
    const c = norm(e.color); if (!c) continue;
    if (e.prop === "bg" && e.area >= 1500 && classicOnly.has(c) && !/^(255,255,255|0,0,0)$/.test(c)) out.push({ check: 9, rule: "classic-colour-in-pack", sev: "S2", sig: e.sig, sel: e.sel, rect: e.rect, msg: `${e.prop} rgb(${c}) is a Classic token value the ${pack} pack does not use`, data: { color: e.color, prop: e.prop } });
    else if (e.prop === "fg" && classicOnly.has(c) && !/^(255,255,255|0,0,0)$/.test(c)) out.push({ check: 9, rule: "classic-colour-in-pack", sev: "S3", sig: e.sig, sel: e.sel, rect: e.rect, msg: `text colour rgb(${c}) is a Classic token value the ${pack} pack does not use`, data: { color: e.color, prop: e.prop } });
    if (e.prop === "bg" && e.area >= 4000 && /^(255,255,255|0,0,0)$/.test(c) && !P.has(c)) out.push({ check: 9, rule: "pure-panel-in-tinted-pack", sev: "S2", sig: e.sig, sel: e.sel, rect: e.rect, msg: `pure rgb(${c}) panel (${e.area}px²) in ${pack}, which defines no such token`, data: { color: e.color } });
  }
  return out;
}

/** Elements with the same literal colour in light and dark although the pack's tokens differ between the schemes. */
export function schemeStuck({ pack, lightTokens, darkTokens, lightPalette, darkPalette }) {
  const L = tokenSet(lightTokens), D = tokenSet(darkTokens);
  const groundDiffers = norm(lightTokens?.["--ground"] || lightTokens?.["--bg"] || "") !== norm(darkTokens?.["--ground"] || darkTokens?.["--bg"] || "");
  if (!groundDiffers) return [];
  const dark = new Map(); for (const e of darkPalette || []) dark.set(`${e.prop}|${e.sig}`, e);
  const out = [];
  for (const e of lightPalette || []) {
    const d = dark.get(`${e.prop}|${e.sig}`); if (!d) continue;
    const a = norm(e.color), b = norm(d.color); if (!a || a !== b) continue;
    if (D.has(b) && L.has(a)) continue; // a token both schemes share on purpose (e.g. an accent)
    if (e.prop === "bg" && e.area < 1500) continue;
    out.push({ check: 9, rule: "no-scheme-response", sev: "S2", sig: e.sig, sel: e.sel, rect: d.rect, msg: `${e.prop} stays rgb(${a}) in light and dark (${pack}); not a token of the dark scheme`, data: { color: e.color, prop: e.prop } });
  }
  return out;
}
