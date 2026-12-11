// C15 of the theme-format-2 final review: the shell's grouped surface and its icon tiles read the kit's group and tile variables of the
// slot table (spec section 2, rows 14-16 and 38-40) as var(--c-x, <today's value>), so Mist's group fill, radius and elevation and its tile
// fill, radius and elevation reach them while every other theme and the default look draw what they drew before.
//
// Same method as sidebarLook.test.ts: each hooked declaration is compared with the same selector and property at the pinned base commit,
// per declaration and never per file, so unrelated edits to either style sheet cannot break this test. The parser below is that test's;
// it is repeated here, not imported, because that file is another change's and exports nothing.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LOOK_PROPS } from "@mini/sdk/theme-look";
import { describe, expect, it } from "vitest";

const SRC = dirname(fileURLToPath(import.meta.url));
const REPO = join(SRC, "..", "..", "..");
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, " ");
const squash = (s: string) => s.replace(/\s+/g, " ").replace(/\s*([{};])\s*/g, "$1").trim();


/** The commit the spec cites, where the "today" literals live (pinned, so a moving origin/main cannot change it); LOOK_ADOPTION_BASE overrides it (as in tools/check-look-adoption.mjs). */
const PINNED_BASE = "a0354c4bd";
function baseText(rel: string): string {
  const run = (...a: string[]) => execFileSync("git", a, { cwd: REPO, encoding: "utf8", maxBuffer: 64 << 20 }).trim();
  const base = process.env.LOOK_ADOPTION_BASE ?? PINNED_BASE;
  return strip(run("show", `${base}:${rel}`));
}

/** Index of the first character of `chars` at bracket depth 0 and outside a string, from `from`; -1 when there is none. */
function topLevel(text: string, from: number, chars: string): number {
  let paren = 0, quote = "";
  for (let i = from; i < text.length; i++) {
    const ch = text[i] as string;
    if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "(" || ch === "[") paren++;
    else if (ch === ")" || ch === "]") paren--;
    else if (paren === 0 && chars.includes(ch)) return i;
  }
  return -1;
}
/** Index of the `}` that closes the block opened at `open`. */
function closing(text: string, open: number): number {
  let depth = 0, quote = "";
  for (let i = open; i < text.length; i++) {
    const ch = text[i] as string;
    if (quote) { if (ch === "\\") i++; else if (ch === quote) quote = ""; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
  }
  throw new Error(`unclosed block: ${text.slice(open, open + 60)}`);
}
const GROUP_AT_RULES = /^@(?:media|supports|layer|container|scope|document|starting-style|-webkit-keyframes|keyframes)\b/;

interface Decl { ctx: string; selector: string; prop: string; value: string }
/** Every declaration of a style sheet as (at-rule context, one selector, property, value); a selector list yields one entry per selector. */
function declarations(css: string, ctx = "", selector: string | null = null, out: Decl[] = []): Decl[] {
  let i = 0;
  while (i < css.length) {
    const stop = topLevel(css, i, "{;");
    const end = stop < 0 ? css.length : stop;
    const head = squash(css.slice(i, end));
    if (stop >= 0 && css[stop] === "{") {
      if (selector !== null) throw new Error(`nested rule "${head}" inside "${selector}": the parser does not read CSS nesting`);
      const close = closing(css, stop);
      const body = css.slice(stop + 1, close);
      if (GROUP_AT_RULES.test(head)) declarations(body, `${ctx} ${head}`.trim(), null, out);
      else declarations(body, ctx, head, out);
      i = close + 1;
      continue;
    }
    i = end + 1;
    if (selector === null || head === "") continue;
    const colon = head.indexOf(":");
    if (colon < 0) continue;
    const prop = head.slice(0, colon).trim();
    const value = head.slice(colon + 1).trim();
    const names = selector.startsWith("@") ? [selector] : splitList(selector);
    for (const name of names) out.push({ ctx, selector: name, prop, value });
  }
  return out;
}
function splitList(selectors: string): string[] {
  const parts: string[] = [];
  let from = 0;
  for (;;) {
    const at = topLevel(selectors, from, ",");
    parts.push(selectors.slice(from, at < 0 ? undefined : at).trim());
    if (at < 0) return parts.filter(Boolean);
    from = at + 1;
  }
}

interface Hook { name: string; fallback: string | null }
/** Every var(--c-*) in a value, outermost first, with its fallback text (null when it has none); hooks inside a fallback follow. */
function hooksOf(value: string): Hook[] {
  const found: Hook[] = [];
  for (let at = value.indexOf("var(--c-"); at >= 0; at = value.indexOf("var(--c-", at + 8)) {
    const end = closingParen(value, at + 3);
    const comma = topLevel(value.slice(0, end), at + 4, ",");
    const name = value.slice(at + 4, comma < 0 ? end : comma).trim();
    const fallback = comma < 0 ? null : value.slice(comma + 1, end).trim();
    found.push({ name, fallback });
    if (fallback !== null) found.push(...hooksOf(fallback));
    at = end;
  }
  return found;
}
function closingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")" && --depth === 0) return i;
  }
  return text.length;
}
/** The value with every var(--c-NAME, fallback) replaced by its fallback; a hook without a fallback is left in place. */
function restore(value: string): string {
  let out = "";
  let i = 0;
  for (;;) {
    const at = value.indexOf("var(--c-", i);
    if (at < 0) return squash(out + value.slice(i));
    out += value.slice(i, at);
    const end = closingParen(value, at + 3);
    const comma = topLevel(value.slice(0, end), at + 4, ",");
    if (comma < 0) { out += value.slice(at, end + 1); i = end + 1; continue; }
    out += restore(value.slice(comma + 1, end));
    i = end + 1;
  }
}

const EMITTED = new Set(LOOK_PROPS);
const key = (d: Decl) => `${d.ctx}\u0000${d.selector}\u0000${d.prop}`;
const where = (d: Decl) => `${d.ctx ? `${d.ctx} ` : ""}${d.selector} { ${d.prop} }`;
/** The declarations of `now` that read the look, and for each the base values of the same selector and property (empty when the base has none). */
function hookedAgainstBase(rel: string, text: string) {
  const base = new Map<string, string[]>();
  for (const d of declarations(baseText(rel))) base.set(key(d), [...(base.get(key(d)) ?? []), restore(d.value)]);
  return declarations(text).filter((d) => d.value.includes("var(--c-")).map((d) => ({ d, now: restore(d.value), base: base.get(key(d)) ?? [] }));
}

const reads = (css: string) => [...css.matchAll(/var\(--c-[a-z0-9-]+/g)].map((m) => m[0].slice(4));

interface Surface {
  /** What the element is, for the failure message. */
  what: string;
  file: string;
  selector: string;
  prop: string;
  /** The slot-table variable and the value the declaration had before the hook (the fallback). */
  name: string;
  fallback: string;
}

// The group: the settings card that holds a set of rows (SettingGroup in pages/settings/SettingsUi.tsx). The tile: the launcher's app tile in the
// grid and in the pinned row (a 48px tile with its own radius, so its radius hook carries its own fallback).
const SETTINGS = "ui/shell/src/pages/settings/settingsUi.css";
const LAUNCHER = "ui/shell/src/frame/launcher.css";
const PINNED_TILE = '.lc-grid[data-group="pinned"] .lc-ico';
const SURFACES: Surface[] = [
  { what: "settings group fill", file: SETTINGS, selector: ".set-group", prop: "background", name: "--c-group-c", fallback: "var(--raised)" },
  { what: "settings group radius", file: SETTINGS, selector: ".set-group", prop: "border-radius", name: "--c-group-r", fallback: "var(--r-xl)" },
  { what: "settings group elevation", file: SETTINGS, selector: ".set-group", prop: "box-shadow", name: "--c-group-sh", fallback: "var(--card-shadow)" },
  { what: "launcher tile radius", file: LAUNCHER, selector: ".lc-ico", prop: "border-radius", name: "--c-tile-r", fallback: "9px" },
  { what: "launcher tile fill", file: LAUNCHER, selector: ".lc-ico", prop: "background", name: "--c-tile-c", fallback: "var(--raised)" },
  { what: "launcher tile elevation", file: LAUNCHER, selector: ".lc-ico", prop: "box-shadow", name: "--c-tile-sh", fallback: "var(--card-shadow)" },
  { what: "launcher pinned tile radius", file: LAUNCHER, selector: PINNED_TILE, prop: "border-radius", name: "--c-tile-r", fallback: "13px" },
];

const current = (file: string) => strip(readFileSync(join(REPO, file), "utf8"));
const files = [...new Set(SURFACES.map((s) => s.file))];

describe("shell group and tile surfaces read the look", () => {
  for (const s of SURFACES) {
    it(`${s.what}: ${s.selector} { ${s.prop} } reads ${s.name} with the value it had before as its fallback`, () => {
      const rows = hookedAgainstBase(s.file, current(s.file)).filter((r) => r.d.ctx === "" && r.d.selector === s.selector && r.d.prop === s.prop);
      expect(rows.length, "hooked declarations at this selector and property").toBe(1);
      const [{ d, now, base }] = rows;
      const hooks = hooksOf(d.value);
      expect(hooks.length, `${where(d)}: the whole value is one hook: ${d.value}`).toBe(1);
      expect(hooks[0].name).toBe(s.name);
      expect(EMITTED.has(s.name), `${s.name} is a variable compileLook emits`).toBe(true);
      expect(squash(hooks[0].fallback ?? ""), "fallback").toBe(s.fallback);
      expect(d.value.trim().startsWith(`var(${s.name},`) && d.value.trim().endsWith(")"), "the hook is the whole value, never a part of a list").toBe(true);
      // the base has this declaration (a vacuous pass must not read as a proof), and the fallback restores exactly its value
      expect(base.length, `${s.selector} { ${s.prop} } exists at the base`).toBeGreaterThan(0);
      expect(base, `with the fallback restored ${JSON.stringify(now)}, the base had`).toContain(now);
      expect(now, "restored value is the fallback written above").toBe(s.fallback);
    });
  }

  for (const file of files) {
    it(`${file}: reads no other --c- variable than the ones listed above`, () => {
      const listed = SURFACES.filter((s) => s.file === file).map((s) => s.name).sort();
      expect(reads(current(file)).sort()).toEqual(listed);
    });
  }

  it("the launcher tile that draws an app's own icon stays transparent and flat whatever the look says", () => {
    const own = declarations(current(LAUNCHER)).filter((d) => d.selector === ".lc-ico:has(.mini-app-icon)");
    expect(own.map((d) => `${d.prop}: ${squash(d.value)}`).sort()).toEqual(["background: transparent", "box-shadow: none"]);
  });

  it("no group or tile variable is read outside the surfaces above, and the accent tile has no shell consumer", () => {
    // listed on purpose: --c-tilea-* has no element in the shell that is drawn as an accent tile today, so nothing may read it here
    const stray = ["--c-tilea-c", "--c-tilea-sh"].filter((n) => files.some((f) => current(f).includes(n)));
    expect(stray).toEqual([]);
  });
});
