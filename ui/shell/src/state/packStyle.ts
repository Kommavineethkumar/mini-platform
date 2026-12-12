// A theme pack's stylesheet (tier 3, ui/mock/THEME-FORMAT.md): a small, closed dialect of CSS. A pack never reaches the
// page as written. Its text is read rule by rule, every selector is rebuilt from published part and state names, every
// declaration is checked against a list of properties, and only the rebuilt text is applied. Anything outside the
// dialect is an error with its rule number, so a pack that is accepted does all it says.
//
// What the dialect cannot say, on purpose: no at-rules, no url(), no escapes, no selector that is not a published part,
// and none of the properties that could hide or move a part (display, visibility, opacity, position, transform,
// pointer-events, size) or remove a focus ring (outline). That is the guard the Layout editor already keeps: the way
// back to the app list, the palette and Settings cannot be hidden by a theme.
// Leaf module: no store, no DOM.

/** The parts a pack may draw, with the shell selector each stands for. The names are the contract; the classes are not. */
export const PACK_PARTS: Readonly<Record<string, string>> = {
  sidebar: ".sidebar",
  app: ".sidebar .app-btn",
  item: ".sidebar .sb-item",
  topbar: ".topband",
  pane: ".pane",
  // No `.pane` before it: with one pane on screen the head is drawn in the top bar, not in the pane.
  "pane-head": ".phead",
  palette: ".palette",
  "palette-item": ".palette .pal-item",
  // First look's card (frame/FirstLook.tsx): its arrow takes the card's background, and the badge tint and the focus ring
  // take the card's text colour, so a note restyled here stays one piece.
  note: ".flk",
  "note-badge": ".flk .flk-badge",
  "note-button": ".flk .flk-btn",
  // Rehearsal's getting-started list (frame/Rehearse.tsx) and the see-through ghosts it lays over the screen.
  welcome: ".rh-list",
  "welcome-step": ".rh-list .rh-step",
  ghost: ".rh-ghost",
};

/** The states a part can be in, per part: what `[data-state~="…"]` becomes. A state a part does not have is an error. */
export const PACK_STATES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  // A pinned app marks itself with aria-pressed, an app in the Stacks row with aria-current (frame/Sidebar.tsx).
  // `working` is the app's own report that it is busy (its island entry of kind "working"); the shell marks it data-working.
  app: { current: ':is([aria-pressed="true"],[aria-current="true"])', working: "[data-working]" },
  item: { current: ".sel" },
  pane: { current: '[data-focus="1"]', working: "[data-working]" },
  "palette-item": { current: '[aria-selected="true"]' },
  "welcome-step": { current: '[aria-current="step"]', done: "[data-done]" },
};

const PSEUDOS = [":hover", ":active", ":focus-visible"] as const;

/** The properties a pack may set. Paint, type and inner spacing only. */
export const PACK_PROPS: ReadonlySet<string> = new Set([
  "color", "background", "background-color", "box-shadow",
  "border", "border-top", "border-right", "border-bottom", "border-left", "border-color", "border-width", "border-style", "border-radius",
  "font-family", "font-size", "font-weight", "font-style", "letter-spacing", "text-transform", "text-decoration", "text-underline-offset",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left", "padding-inline", "padding-block", "gap",
  "transition",
]);

export const PACK_STYLE_MAX = 8 * 1024;
export const PACK_RULES_MAX = 60;
const DECLS_MAX = 24;

// A value is plain text from a small alphabet: no quotes around anything but a font name, no backslash, no braces, no
// semicolon, no "<", and no function but the ones named here.
const VALUE = /^[a-zA-Z0-9#%.,()\s/+*"-]+$/;
const FUNCS = new Set(["var", "rgb", "rgba", "hsl", "hsla", "oklch", "color-mix", "calc", "min", "max", "clamp", "linear-gradient", "radial-gradient", "cubic-bezier", "steps"]);
const VAR_NAME = /^var\(\s*--[a-z][a-z0-9-]*\s*(?:,|\))/;

export type StyleResult = { ok: true; css: string; rules: number } | { ok: false; errors: string[] };

function checkValue(prop: string, value: string): string | null {
  if (!value) return `${prop} has no value`;
  if (value.length > 200) return `${prop} is longer than 200 characters`;
  if (!VALUE.test(value)) return `${prop} has a character a pack cannot use`;
  if (/!\s*important/i.test(value)) return `${prop} cannot be !important`;
  if ((value.match(/"/g) ?? []).length % 2) return `${prop} has an unclosed quote`;
  let depth = 0;
  for (const c of value) { if (c === "(") depth++; else if (c === ")" && --depth < 0) break; }
  if (depth !== 0) return `${prop} has unbalanced brackets`;
  for (const m of value.matchAll(/([a-zA-Z-]+)\s*\(/g)) {
    const fn = m[1]?.toLowerCase() ?? "";
    if (!FUNCS.has(fn)) return `${prop} uses ${fn}(), which a pack cannot use`;
    if (fn === "var" && !VAR_NAME.test(value.slice(m.index))) return `${prop} has a var() without a plain name`;
  }
  return null;
}

/** One selector, written with part and state names, rebuilt as the shell's own selector. Null with a reason pushed. */
function readSelector(text: string, errors: string[], at: string): string | null {
  let rest = text.trim();
  const part = /^\[data-part="([a-z-]+)"\]/.exec(rest);
  if (!part) { errors.push(`${at}: a selector must start with [data-part="…"]`); return null; }
  const name = part[1] ?? "";
  const base = PACK_PARTS[name];
  if (!base) { errors.push(`${at}: ${name} is not a part. The parts are ${Object.keys(PACK_PARTS).join(", ")}`); return null; }
  rest = rest.slice(part[0].length);
  let out = base;
  for (;;) {
    const state = /^\[data-state~="([a-z-]+)"\]/.exec(rest);
    if (state) {
      const s = state[1] ?? "";
      const to = PACK_STATES[name]?.[s];
      if (!to) { errors.push(`${at}: ${name} has no state ${s}`); return null; }
      out += to; rest = rest.slice(state[0].length); continue;
    }
    const pseudo = PSEUDOS.find((p) => rest.startsWith(p));
    if (pseudo) { out += pseudo; rest = rest.slice(pseudo.length); continue; }
    break;
  }
  if (rest) { errors.push(`${at}: "${rest.slice(0, 30)}" is not something a selector can say`); return null; }
  return out;
}

/**
 * Read a pack's stylesheet and rebuild it under `scope` (the selector that is true only while the pack is on).
 * Every fault is reported; with any fault nothing is returned.
 */
export function sanitizePackStyle(raw: unknown, scope: string): StyleResult {
  if (typeof raw !== "string") return { ok: false, errors: ["theme.style must be text"] };
  if (raw.length > PACK_STYLE_MAX) return { ok: false, errors: [`theme.style is longer than ${PACK_STYLE_MAX} characters`] };
  if (raw.includes("\\")) return { ok: false, errors: ["theme.style cannot contain a backslash"] };
  const text = raw.replace(/\/\*[\s\S]*?\*\//g, " ");
  if (text.includes("/*")) return { ok: false, errors: ["theme.style has an unclosed comment"] };
  if (text.includes("@")) return { ok: false, errors: ["theme.style cannot contain an at-rule (@media, @import, @font-face and the rest)"] };
  const errors: string[] = [];
  const out: string[] = [];
  const blocks = text.split("}");
  const tail = blocks.pop() ?? "";
  if (tail.trim()) errors.push("theme.style ends inside a rule");
  if (blocks.length > PACK_RULES_MAX) return { ok: false, errors: [`theme.style has more than ${PACK_RULES_MAX} rules`] };
  blocks.forEach((block, i) => {
    const at = `rule ${i + 1}`;
    const open = block.indexOf("{");
    if (open < 0 || block.indexOf("{", open + 1) >= 0) { errors.push(`${at}: rules cannot be nested or left open`); return; }
    const selectors = block.slice(0, open).split(",").map((s) => readSelector(s, errors, at));
    const decls: string[] = [];
    const body = block.slice(open + 1).split(";").map((d) => d.trim()).filter(Boolean);
    if (body.length > DECLS_MAX) { errors.push(`${at}: more than ${DECLS_MAX} declarations`); return; }
    for (const d of body) {
      const colon = d.indexOf(":");
      if (colon < 0) { errors.push(`${at}: "${d.slice(0, 30)}" is not a declaration`); continue; }
      const prop = d.slice(0, colon).trim().toLowerCase();
      const value = d.slice(colon + 1).trim().replace(/\s+/g, " ");
      if (!PACK_PROPS.has(prop)) { errors.push(`${at}: ${prop || "(nothing)"} is not a property a pack can set`); continue; }
      const bad = checkValue(prop, value);
      if (bad) { errors.push(`${at}: ${bad}`); continue; }
      decls.push(`${prop}:${value}`);
    }
    if (selectors.some((s) => s === null) || !decls.length) { if (!body.length) errors.push(`${at}: the rule is empty`); return; }
    out.push(`${selectors.map((s) => `${scope} ${s}`).join(",")}{${decls.join(";")}}`);
  });
  return errors.length ? { ok: false, errors } : { ok: true, css: out.join("\n"), rules: out.length };
}
