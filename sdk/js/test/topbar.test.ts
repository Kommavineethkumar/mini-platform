// Fixed top-bar actions (AK17): the strip model the shell draws and the Builder previews.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { TOPBAR_MAX_VISIBLE, declaredActions, moveAction, normalizeStored, setActionShown, shortcutMatches, topbarSettingKey, topbarStripModel } from "@mini/types/topbar";

const act = (id: string, extra: Record<string, unknown> = {}) => ({ id, title: id.toUpperCase(), icon: "plus", action: `x.${id}.v1`, ...extra });
const app = (...ids: (string | Record<string, unknown>)[]) => ({ topbar: { actions: ids.map((i) => (typeof i === "string" ? act(i) : i)) } });
const ids = (l: { id: string }[]) => l.map((a) => a.id);

describe("the strip model", () => {
  it("shows the declared actions in order", () => {
    const m = topbarStripModel(app("a", "b"));
    expect(ids(m.visible)).toEqual(["a", "b"]);
    expect(m.more).toEqual([]);
    expect(m.customized).toBe(false);
  });

  it("an app with no topbar shows nothing", () => {
    expect(topbarStripModel({}).visible).toEqual([]);
    expect(topbarStripModel(null).all).toEqual([]);
  });

  it("puts the sixth action behind More", () => {
    const m = topbarStripModel(app("a", "b", "c", "d", "e", "f", "g"));
    expect(TOPBAR_MAX_VISIBLE).toBe(5);
    expect(ids(m.visible)).toEqual(["a", "b", "c", "d", "e"]);
    expect(ids(m.more)).toEqual(["f", "g"]);
  });

  it("starts an action hidden when it says default false, and the person can show it", () => {
    const manifest = app("a", act("b", { default: false }));
    expect(ids(topbarStripModel(manifest).visible)).toEqual(["a"]);
    expect(ids(topbarStripModel(manifest).hidden)).toEqual(["b"]);
    const stored = setActionShown(manifest, undefined, "b", true);
    expect(stored).toEqual({ show: { b: true } });
    expect(ids(topbarStripModel(manifest, stored).visible)).toEqual(["a", "b"]);
  });

  it("hiding one pulls the next one out of More", () => {
    const manifest = app("a", "b", "c", "d", "e", "f");
    const stored = setActionShown(manifest, undefined, "b", false);
    const m = topbarStripModel(manifest, stored);
    expect(ids(m.visible)).toEqual(["a", "c", "d", "e", "f"]);
    expect(ids(m.hidden)).toEqual(["b"]);
    expect(m.more).toEqual([]);
  });

  it("reorders, and a new action the person has not seen follows their order", () => {
    const manifest = app("a", "b", "c");
    const stored = moveAction(manifest, undefined, "c", 0);
    expect(stored).toEqual({ order: ["c", "a", "b"] });
    expect(ids(topbarStripModel(manifest, stored).visible)).toEqual(["c", "a", "b"]);
    const updated = app("a", "b", "c", "d");
    expect(ids(topbarStripModel(updated, stored).visible)).toEqual(["c", "a", "b", "d"]);
    const removed = app("a", "c");
    expect(ids(topbarStripModel(removed, stored).visible)).toEqual(["c", "a"]);
  });

  it("stores nothing when the choice equals the declared state, so Reset is the same as undoing", () => {
    const manifest = app("a", "b");
    const hidden = setActionShown(manifest, undefined, "a", false);
    expect(setActionShown(manifest, hidden, "a", true)).toBeNull();
    const moved = moveAction(manifest, undefined, "b", 0);
    expect(moveAction(manifest, moved, "b", 1)).toBeNull();
  });

  it("reads a stored value as untrusted", () => {
    expect(normalizeStored({ order: ["a", "a", 3, "b"], show: { a: true, b: "yes" } })).toEqual({ order: ["a", "b"], show: { a: true } });
    expect(normalizeStored("x")).toEqual({});
    const manifest = app("a", "b");
    expect(ids(topbarStripModel(manifest, { order: ["zzz", "b"] }).visible)).toEqual(["b", "a"]);
  });

  it("skips malformed declarations", () => {
    expect(declaredActions({ topbar: { actions: [act("ok"), { id: "x" }, 7, null] } }).map((a) => a.id)).toEqual(["ok"]);
  });
});

describe("the setting key", () => {
  it("is topbar.actions.<appId>, and shortened when the app id is very long", () => {
    expect(topbarSettingKey("dev.mini.notes")).toBe("topbar.actions.dev.mini.notes");
    const long = `dev.${"a".repeat(95)}`;
    const k = topbarSettingKey(long);
    expect(k.length).toBeLessThanOrEqual(100);
    expect(topbarSettingKey(long)).toBe(k);
    expect(topbarSettingKey(`${long}x`)).not.toBe(k);
  });
});

describe("shortcuts", () => {
  const ev = (o: Partial<{ key: string; code: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }>) => ({ key: "n", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o });
  it("Mod is Command on a Mac and Control elsewhere", () => {
    expect(shortcutMatches("Mod+N", ev({ metaKey: true }), true)).toBe(true);
    expect(shortcutMatches("Mod+N", ev({ ctrlKey: true }), true)).toBe(false);
    expect(shortcutMatches("Mod+N", ev({ ctrlKey: true }), false)).toBe(true);
  });
  it("needs exactly the modifiers named", () => {
    expect(shortcutMatches("Mod+N", ev({ metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(shortcutMatches("Mod+Shift+N", ev({ metaKey: true, shiftKey: true, key: "N" }), true)).toBe(true);
    expect(shortcutMatches("N", ev({}), true)).toBe(false);
  });
});

describe("the first-party apps' default actions", () => {
  const read = (app: string) => JSON.parse(readFileSync(new URL(`../../../apps/${app}/manifest.json`, import.meta.url), "utf8"));
  const titles = (app: string) => topbarStripModel(read(app)).visible.map((a) => a.title);

  it("Notes shows New note and Search; focusing Terminal swaps them for New tab and Clear", () => {
    expect(titles("notes")).toEqual(["New note", "Search"]);
    expect(titles("terminal")).toEqual(["New tab", "Clear"]);
    expect(titles("browser")).toEqual(["New tab", "Reader"]);
    expect(titles("agent")).toEqual(["New chat"]);
  });
  it("every strip action names an action of its own app, and a UI-handled one", () => {
    for (const app of ["notes", "terminal", "browser", "agent"]) {
      const m = read(app);
      for (const a of m.topbar.actions) {
        const def = m.actions.find((x: { id: string }) => x.id === a.action);
        expect(def, `${app}: ${a.action}`).toBeTruthy();
        expect(def.handler, `${app}: ${a.action}`).toBe("ui");
      }
    }
  });
  it("a sixth action goes to More, and hide and reorder survive a reinstall (they are stored under the app id, not the version)", () => {
    const six = app("a", "b", "c", "d", "e", "f");
    const m = topbarStripModel(six);
    expect(ids(m.visible)).toEqual(["a", "b", "c", "d", "e"]);
    expect(ids(m.more)).toEqual(["f"]);
    const stored = setActionShown(six, moveAction(six, null, "f", 0), "b", false);
    expect(topbarSettingKey("dev.mini.notes")).toBe("topbar.actions.dev.mini.notes");
    const again = topbarStripModel(six, JSON.parse(JSON.stringify(stored)));
    expect(ids(again.visible)).toEqual(["f", "a", "c", "d", "e"]);
    expect(ids(again.hidden)).toEqual(["b"]);
  });
});
