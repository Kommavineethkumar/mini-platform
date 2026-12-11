// The zero-change harness for theme format 2, shell side (plan P0, spec § 9.1 Z2): what the shell derives from a theme file —
// the pack's tokens, its stylesheet, its file and the messages an app frame hears — is stored for the nine built-in themes and
// for Dusk (read as the host reads an installed pack), and must stay the same for every format 1 theme.
// `UPDATE_LOOK_GOLDEN=1 pnpm --filter @mini/shell exec vitest run src/state/lookZero.test.ts` rewrites the golden.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BUILTIN_PACKS, packFile, packTokens, parseThemePack, themePackCss, type ThemePack } from "./themePack";
import { lookMessages } from "./appLooks";

const here = dirname(fileURLToPath(import.meta.url));
const GOLDEN = join(here, "lookGolden.json");

/** Dusk as the host reads an installed pack: `pack.theme` of its manifest, wrapped as a pack file. */
function dusk(): ThemePack {
  const manifest = JSON.parse(readFileSync(join(here, "../../../../apps/theme-dusk/manifest.json"), "utf8")) as { pack: { theme: unknown } };
  const r = parseThemePack({ kind: "pack", theme: manifest.pack.theme });
  if (!r.ok) throw new Error(r.errors.join("; "));
  return r.pack;
}

/** Listed by id, not read off BUILTIN_PACKS: Mist joins that list and must not change this golden. */
const NINE = ["night", "shapes", "spine", "pearl", "dial", "pencil", "poster", "matte", "tint"] as const;

const MODES = ["light", "dark"] as const;
const FLAGS = [{ liquid: false, contrastMore: false }, { liquid: true, contrastMore: false }, { liquid: false, contrastMore: true }, { liquid: true, contrastMore: true }];

function dump(pack: ThemePack): unknown {
  return {
    file: packFile(pack),
    css: themePackCss(pack),
    tokens: MODES.flatMap((mode) => FLAGS.map((f) => ({ mode, ...f, tokens: packTokens(pack, mode, f) }))),
    messages: MODES.flatMap((mode) => FLAGS.map((f) => ({
      mode, ...f,
      // Nothing is chosen for the app: its own accent and contrast follow the global ones, the look is the pack's.
      messages: lookMessages("dev.app", mode, {}, "system", f.contrastMore ? "more" : "system", pack, f.liquid),
    }))),
    // A chosen accent wins over the pack's own.
    messagesBlue: MODES.flatMap((mode) => FLAGS.map((f) => ({
      mode, ...f,
      messages: lookMessages("dev.app", mode, {}, "blue", f.contrastMore ? "more" : "system", pack, f.liquid),
    }))),
  };
}

function current(): Record<string, unknown> {
  const nine = NINE.map((id) => {
    const p = BUILTIN_PACKS.find((b) => b.id === id);
    if (!p) throw new Error(`built-in theme ${id} is missing`);
    return p;
  });
  return Object.fromEntries([...nine, dusk()].map((p) => [p.id, dump(p)]));
}

describe("look zero: the shell's pack output", () => {
  it("is the stored golden for the nine themes and dusk", () => {
    const now = JSON.parse(JSON.stringify(current())) as Record<string, unknown>;
    if (process.env.UPDATE_LOOK_GOLDEN) writeFileSync(GOLDEN, `${JSON.stringify(now, null, 1)}\n`);
    const golden = JSON.parse(readFileSync(GOLDEN, "utf8")) as Record<string, unknown>;
    expect(Object.keys(now).sort()).toEqual(Object.keys(golden).sort());
    for (const id of Object.keys(golden)) expect(now[id], id).toEqual(golden[id]);
  });

  it("covers the nine built-in themes and dusk, with some content each", () => {
    const now = current();
    expect(Object.keys(now)).toEqual(["night", "shapes", "spine", "pearl", "dial", "pencil", "poster", "matte", "tint", "dusk"]);
    for (const v of Object.values(now)) expect(JSON.stringify(v).length).toBeGreaterThan(500);
  });

  it("has no `look` in a format 1 pack's output", () => {
    for (const v of Object.values(current())) {
      const o = v as { messages: unknown; messagesBlue: unknown };
      expect(JSON.stringify(o.messages)).not.toContain('"look"');
      expect(JSON.stringify(o.messagesBlue)).not.toContain('"look"');
    }
  });
});
