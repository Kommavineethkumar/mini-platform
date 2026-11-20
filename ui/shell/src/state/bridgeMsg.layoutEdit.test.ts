// `layoutEdit.*` from an app's edit runtime: validated hard, any doubt drops the message (CONTRACT § 5, "Layout editing").
import { describe, expect, it } from "vitest";
import { parseAppMessage, parseRegionPatch } from "./bridgeMsg";

const src = {};
const msg = (data: Record<string, unknown>) => parseAppMessage({ data: { mini: 1, ...data }, source: src, origin: "null" }, src);
const region = (over: Record<string, unknown> = {}) => ({
  id: "composer", label: "Message box", owner: "Agent", path: ["Thread", "Message box"], box: { x: 1, y: 2, w: 300, h: 40 },
  padding: { t: 8, r: 8, b: 8, l: 8 }, margin: { t: 0, r: 0, b: 0, l: 0 }, gap: 4, border: 1, radius: 12, bold: false, reorderable: true, auto: false, ...over,
});

describe("layoutEdit messages from apps", () => {
  it("accepts the runtime's messages", () => {
    expect(msg({ type: "layoutEdit.ready", supported: true })).toEqual({ type: "layoutEdit.ready", supported: true });
    expect(msg({ type: "layoutEdit.regions", count: 12.4 })).toEqual({ type: "layoutEdit.regions", count: 12 });
    expect(msg({ type: "layoutEdit.key", combo: "Mod+Shift+E" })).toEqual({ type: "layoutEdit.key", combo: "Mod+Shift+E" });
    expect(msg({ type: "layoutEdit.key", combo: "Mod+Shift+L" })).toEqual({ type: "layoutEdit.key", combo: "Mod+Shift+L" });
    expect(msg({ type: "layoutEdit.selected", region: null })).toEqual({ type: "layoutEdit.selected", region: null });
    expect(msg({ type: "layoutEdit.selected", region: region() })).toMatchObject({ type: "layoutEdit.selected", region: { id: "composer", box: { w: 300 } } });
    expect(msg({ type: "layoutEdit.change", id: "composer", patch: { padding: { t: 12 }, gap: null, hidden: false } })).toEqual({ type: "layoutEdit.change", id: "composer", patch: { padding: { t: 12 }, gap: null, hidden: null } });
  });

  it("takes several changes as one message, with optional gapable/hideable on a region", () => {
    expect(msg({ type: "layoutEdit.changes", changes: [{ id: "a", patch: { order: 1 } }, { id: "b", patch: { order: 0 } }] })).toEqual({ type: "layoutEdit.changes", changes: [{ id: "a", patch: { order: 1 } }, { id: "b", patch: { order: 0 } }] });
    for (const bad of [[], "x", [{ id: "a", patch: { order: 1 } }, { id: "a{", patch: { order: 1 } }], [{ id: "a", patch: { color: 1 } }], Array.from({ length: 65 }, (_, i) => ({ id: `r${i}`, patch: { order: i } }))]) {
      expect(msg({ type: "layoutEdit.changes", changes: bad })).toBeNull();
    }
    expect(msg({ type: "layoutEdit.selected", region: region({ gapable: false, hideable: false }) })).toMatchObject({ region: { gapable: false, hideable: false } });
    expect(msg({ type: "layoutEdit.selected", region: region({ gapable: "no" }) })).toBeNull();
  });

  it("takes the Browser's website messages (phase 3), validated like an app's and stricter", () => {
    expect(msg({ type: "layoutEdit.sitesWanted" })).toEqual({ type: "layoutEdit.sitesWanted" });
    expect(msg({ type: "layoutEdit.siteRevert", site: "example.com" })).toEqual({ type: "layoutEdit.siteRevert", site: "example.com" });
    expect(msg({ type: "layoutEdit.page", site: "localhost:3000", msg: { type: "layoutEdit.change", id: "auto:main>ul", patch: { gap: 4 } } }))
      .toEqual({ type: "layoutEdit.page", site: "localhost:3000", msg: { type: "layoutEdit.change", id: "auto:main>ul", patch: { gap: 4 } } });
    expect(msg({ type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.key", combo: "Escape" } })).toMatchObject({ msg: { combo: "Escape" } });
    const bad: Record<string, unknown>[] = [
      { type: "layoutEdit.siteRevert", site: "ev il" },
      { type: "layoutEdit.siteRevert" },
      { type: "layoutEdit.page", site: "https://example.com", msg: { type: "layoutEdit.regions", count: 1 } }, // not a site key
      { type: "layoutEdit.page", site: "a/b", msg: { type: "layoutEdit.regions", count: 1 } },
      { type: "layoutEdit.page", site: "x".repeat(121), msg: { type: "layoutEdit.regions", count: 1 } },
      { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.change", id: "composer", patch: { gap: 4 } } }, // pages only have auto: ids
      { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.change", id: "shell.sidebar", patch: { hidden: true } } },
      { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.changes", changes: [{ id: "auto:a", patch: { order: 1 } }, { id: "b", patch: { order: 0 } }] } },
      { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.change", id: "auto:a{}", patch: { gap: 4 } } },
      { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.key", combo: "Mod+Z" } },
      { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.key", combo: "Mod+Shift+E" } },
      { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.key", combo: "Mod+Shift+L" } }, // a page cannot toggle the Look panel
      { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.page", site: "x.com", msg: { type: "layoutEdit.regions", count: 1 } } },
      { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.siteRevert", site: "x.com" } },
      { type: "layoutEdit.page", site: "example.com", msg: "layoutEdit.ready" },
      { type: "layoutEdit.page", site: "example.com", msg: { type: "layoutEdit.selected", region: region() } }, // "composer" is not auto:
    ];
    for (const b of bad) expect(msg(b), JSON.stringify(b).slice(0, 90)).toBeNull();
  });

  it("takes region ids longer than the bridge's usual id limit", () => {
    const id = `auto:${"main>div:nth-of-type(2)>".repeat(12)}ul`;
    expect(id.length).toBeGreaterThan(250);
    expect(msg({ type: "layoutEdit.change", id, patch: { gap: 2 } })).toEqual({ type: "layoutEdit.change", id, patch: { gap: 2 } });
  });

  it("clamps numbers to the model's limits", () => {
    expect(parseRegionPatch({ padding: { t: 9999 }, radius: -4 })).toEqual({ padding: { t: 200 }, radius: 0 });
    const r = msg({ type: "layoutEdit.selected", region: region({ box: { x: -1e9, y: 0, w: 1e9, h: 10 } }) }) as { region: { box: { x: number; w: number } } };
    expect(r.region.box.x).toBe(-100000);
    expect(r.region.box.w).toBe(100000);
  });

  it("drops malformed messages", () => {
    const bad: Record<string, unknown>[] = [
      { type: "layoutEdit.ready" },
      { type: "layoutEdit.ready", supported: "yes" },
      { type: "layoutEdit.regions", count: Number.NaN },
      { type: "layoutEdit.key", combo: "Mod+Q" },
      { type: "layoutEdit.change", id: "auto:a{b}", patch: { gap: 1 } },
      { type: "layoutEdit.change", id: "a b", patch: { gap: 1 } },
      { type: "layoutEdit.change", id: "off", patch: { gap: 1 } },
      { type: "layoutEdit.change", id: "x", patch: {} },
      { type: "layoutEdit.change", id: "x", patch: { color: "red" } },
      { type: "layoutEdit.change", id: "x", patch: { gap: "1px;}body{display:none" } },
      { type: "layoutEdit.change", id: "x", patch: { padding: { top: 4 } } },
      { type: "layoutEdit.change", id: "x", patch: { width: Number.POSITIVE_INFINITY } },
      { type: "layoutEdit.change", id: "x", patch: "gap:1" },
      { type: "layoutEdit.selected", region: region({ id: 'a"]{}' }) },
      { type: "layoutEdit.selected", region: region({ box: { x: Number.NaN, y: 0, w: 1, h: 1 } }) },
      { type: "layoutEdit.selected", region: region({ padding: { t: 1, r: 1, b: 1 } }) },
      { type: "layoutEdit.selected", region: region({ path: Array(40).fill("x") }) },
      { type: "layoutEdit.selected", region: region({ label: "x".repeat(500) }) },
      { type: "layoutEdit.selected", region: region({ bold: 1 }) },
      { type: "layoutEdit.apply", overrides: {} }, // a shell → app message bounced back
      { type: "layoutEdit.nonsense" },
    ];
    for (const b of bad) expect(msg(b), JSON.stringify(b).slice(0, 80)).toBeNull();
  });

  it("checks the sender like every other message", () => {
    expect(parseAppMessage({ data: { mini: 1, type: "layoutEdit.ready", supported: true }, source: {}, origin: "null" }, src)).toBeNull();
    expect(parseAppMessage({ data: { mini: 1, type: "layoutEdit.ready", supported: true }, source: src, origin: "https://evil.test" }, src)).toBeNull();
  });
});
