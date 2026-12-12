// @vitest-environment happy-dom
// The look from the shell to an app frame, end to end (plan X1, spec 4.3 and 4.4): the shell compiles Mist with `lookMessages`,
// the real SDK (`createMini`, through its `applyPack` and `applyLook`) consumes the messages in a stub root, and what lands on
// the root is `compileLook` of the same theme for the same accent. Nothing between the two is mocked.
import { describe, expect, it } from "vitest";
import { createMini } from "@mini/sdk";
import { compileLook } from "@mini/sdk/theme-look";
import { ACCENTS } from "./state/appearance";
import { lookMessages } from "./state/appLooks";
import { BUILTIN_PACKS, type PackMode, type PackPalette, type ThemePack } from "./state/themePack";

const found = BUILTIN_PACKS.find((p) => p.id === "mist");
if (found?.format !== 2) throw new Error("the Mist theme is not a built-in format 2 pack");
const mist: ThemePack = found;
const MODES: readonly PackMode[] = ["light", "dark"];
const SURFACES = ["ground", "raised", "raised2", "desk", "side", "wash", "field"] as const;
const INKS = ["ink", "ink2", "muted", "faint"] as const;
const pink = ACCENTS.find((a) => a.id === "pink");
if (!pink) throw new Error("the accent table has no pink");

/** The theme's own tokens for one mode as `compileLook` reads them (the palette is already long hex). */
function tokens(p: PackPalette): Record<string, string> {
  const t: Record<string, string> = {};
  for (const s of SURFACES) t[s] = p[s];
  for (const k of INKS) t[k] = p[k];
  if (p.accent && p.onAccent) { t.accent = p.accent; t["on-accent"] = p.onAccent; }
  if (p.hair) t.hair = p.hair;
  for (const [k, v] of Object.entries(p.x)) t[k] = v;
  return t;
}
/** What `compileLook` says for an app showing `accent` (the pack's own when omitted). */
function expected(mode: PackMode, accent?: string): { c: Record<string, string>; m: string[] } {
  const p = mist[mode];
  const out = compileLook(mist.look, tokens(p), { target: "app", accent: accent ?? p.accent ?? undefined });
  return { c: { ...out.c }, m: [...out.m] };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const INIT = { hostUrl: "http://127.0.0.1:7410", token: "tok_0123456789abcdef", app: { id: "dev.test.app", version: "1.0.0" }, view: { id: "main", instance: "i1", slot: "pane" }, context: { workspace: "local:ws" }, settings: {} };

/** A real SDK in a stub root, fed by hand with the messages the shell computes. `query` is the system's contrast preference. */
async function frame() {
  const props = new Map<string, string>();
  const attrs = new Map<string, string>();
  const listeners: ((d: unknown, fromParent: boolean) => void)[] = [];
  const query = { matches: false };
  const changes: (() => void)[] = [];
  const root = {
    classList: { toggle: () => {} },
    dataset: {} as Record<string, string | undefined>,
    style: { setProperty: (k: string, v: string) => { props.set(k, v); }, removeProperty: (k: string) => props.delete(k) },
    setAttribute: (k: string, v: string) => { attrs.set(k, v); if (k === "data-contrast") root.dataset.contrast = v; },
    removeAttribute: (k: string) => { attrs.delete(k); if (k === "data-contrast") delete root.dataset.contrast; },
  };
  const deliver = (m: Record<string, unknown>) => { for (const l of [...listeners]) l({ mini: 1, ...m }, true); };
  const mini = createMini({
    bridge: {
      parent: { postMessage: (m: unknown) => { if ((m as { type?: string })?.type === "hello") queueMicrotask(() => deliver({ type: "init", ...INIT, theme: "light" })); } },
      isTop: false,
      listen: (cb) => { listeners.push(cb); return () => { listeners.splice(listeners.indexOf(cb), 1); }; },
    },
    fetch: async () => new Response("{}"),
    root,
    matchMedia: () => ({ get matches() { return query.matches; }, addEventListener: (_t: "change", l: () => void) => { changes.push(l); } }),
  });
  await mini.ready();
  const own = () => Object.fromEntries([...props].filter(([k]) => k.startsWith("--c-")).map(([k, v]) => [k.slice(4), v]));
  const look = () => ({ c: own(), m: (attrs.get("data-look") ?? "").split(" ").filter(Boolean), has: attrs.has("data-look") });
  /** Post what the shell sends for this app: pack, then accent, then contrast. */
  const send = async (m: ReturnType<typeof lookMessages>) => {
    deliver({ type: "pack", ...m.pack }); deliver({ type: "accent", ...m.accent }); deliver({ type: "contrast", ...m.contrast });
    await tick();
  };
  /** The system's own contrast preference changes, as a media query reports it. */
  const system = async (more: boolean) => { query.matches = more; for (const l of changes) l(); await tick(); };
  return { look, send, system, attrs, props };
}
const messages = (mode: PackMode, accent: (typeof ACCENTS)[number]["id"] = "system", contrast: "system" | "more" = "system") =>
  lookMessages("dev.test.app", mode, {}, accent, contrast, mist, false);

describe("the compiled look reaches the root of an app frame", () => {
  for (const mode of MODES) {
    it(`${mode}: the variables and data-look equal compileLook of Mist`, async () => {
      const f = await frame();
      await f.send(messages(mode));
      const want = expected(mode);
      expect(Object.keys(want.c).length).toBeGreaterThan(0);
      expect(f.look().c).toEqual(want.c);
      expect(f.look().m).toEqual(want.m);
      expect(f.attrs.get("data-look")).toBe(want.m.join(" "));
    });
  }

  it("a chosen accent changes exactly the four $accent variables, and nothing else", async () => {
    for (const mode of MODES) {
      const f = await frame();
      await f.send(messages(mode));
      const before = f.look();
      await f.send(messages(mode, "pink"));
      const after = f.look();
      expect(after).toEqual({ ...expected(mode, mode === "light" ? pink.light : pink.dark), has: true });
      const changed = Object.keys(after.c).filter((k) => after.c[k] !== before.c[k]).sort();
      expect(Object.keys(after.c).sort()).toEqual(Object.keys(before.c).sort());
      expect(changed).toHaveLength(4);
      expect(after.m).toEqual(before.m);
    }
  });

  it("contrast more clears every variable and data-look, and leaving it restores them", async () => {
    for (const mode of MODES) {
      const f = await frame();
      await f.send(messages(mode));
      const on = f.look();
      expect(Object.keys(on.c).length).toBeGreaterThan(0);

      await f.send(messages(mode, "system", "more"));
      expect(messages(mode, "system", "more").pack).not.toHaveProperty("look");
      expect(f.look()).toEqual({ c: {}, m: [], has: false });

      await f.send(messages(mode));
      expect(f.look()).toEqual(on);
    }
  });

  it("the frame's own prefers-contrast query clears the look too, and leaving it restores it", async () => {
    const f = await frame();
    await f.send(messages("light"));
    const on = f.look();
    expect(Object.keys(on.c).length).toBeGreaterThan(0);
    await f.system(true);
    expect(f.look()).toEqual({ c: {}, m: [], has: false });
    await f.system(false);
    expect(f.look()).toEqual(on);
  });
});
