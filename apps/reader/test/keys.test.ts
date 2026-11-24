import { describe, expect, it } from "vitest";
import { ariaKeys, BINDINGS, matchKey, type CommandId, type KeyLike } from "../src/keys";

const ctx = { ready: true, typing: false, view: "page", presenting: false } as const;
const k = (key: string, m: Partial<KeyLike> = {}): KeyLike => ({ key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...m });

describe("key table", () => {
  it("keeps every existing key", () => {
    const want: [string, CommandId][] = [["n", "next"], ["]", "next"], ["ArrowRight", "next"], ["p", "prev"], ["[", "prev"], ["ArrowLeft", "prev"],
      ["Home", "first"], ["End", "last"], ["g", "gotoPage"], ["r", "toggleView"], ["t", "cycleMode"], ["h", "toggleHdr"],
      ["+", "sizeUp"], ["=", "sizeUp"], ["-", "sizeDown"], ["_", "sizeDown"], ["s", "toggleSidebar"], ["l", "lineHeight"], ["Escape", "escape"]];
    for (const [key, id] of want) {
      expect(matchKey(k(key), ctx)).toBe(id);
      expect(matchKey(k(key), { ...ctx, view: "reflow" })).toBe(id);
    }
    expect(matchKey(k("f", { ctrlKey: true }), ctx)).toBe("find");
    expect(matchKey(k("f", { metaKey: true }), ctx)).toBe("find");
  });
  it("ignores plain keys while typing, but not Escape or find", () => {
    const typing = { ...ctx, typing: true };
    expect(matchKey(k("n"), typing)).toBeNull();
    expect(matchKey(k("Escape"), typing)).toBe("escape");
    expect(matchKey(k("f", { metaKey: true }), typing)).toBe("find");
  });
  it("ignores plain keys until a document is ready, but not Escape or find", () => {
    const loading = { ...ctx, ready: false };
    expect(matchKey(k("n"), loading)).toBeNull();
    expect(matchKey(k("Escape"), loading)).toBe("escape");
    expect(matchKey(k("f", { ctrlKey: true }), loading)).toBe("find");
  });
  it("does not fire plain keys with a modifier", () => {
    expect(matchKey(k("r", { metaKey: true }), ctx)).toBeNull();
    expect(matchKey(k("r", { ctrlKey: true }), ctx)).toBeNull();
    expect(matchKey(k("r", { altKey: true }), ctx)).toBeNull();
    expect(matchKey(k("f"), ctx)).toBeNull();
  });
  it("lets Shift through on plain keys", () => expect(matchKey(k("+", { shiftKey: true }), ctx)).toBe("sizeUp"));
  it("only Escape works while presenting", () => {
    const p = { ...ctx, presenting: true };
    expect(matchKey(k("r"), p)).toBeNull(); expect(matchKey(k("s"), p)).toBeNull(); expect(matchKey(k("Escape"), p)).toBe("escape");
  });
  it("has no two bindings on the same key in the same view", () => {
    const seen = new Set<string>();
    for (const b of BINDINGS) for (const key of b.keys) {
      for (const view of b.view ? [b.view] : ["page", "reflow"]) {
        const id = `${key}|${view}`;
        expect(seen.has(id), id).toBe(false);
        seen.add(id);
      }
    }
  });
  it("Shift+H is the hand tool in the page view only", () => {
    expect(matchKey(k("H", { shiftKey: true }), ctx)).toBe("toggleHand");
    expect(matchKey(k("H", { shiftKey: true }), { ...ctx, view: "reflow" })).toBeNull();
    expect(matchKey(k("H", { shiftKey: true }), { ...ctx, typing: true })).toBeNull();
    expect(matchKey(k("H", { shiftKey: true, ctrlKey: true }), ctx)).toBeNull();
    expect(matchKey(k("H", { shiftKey: true, metaKey: true }), ctx)).toBeNull();
    expect(matchKey(k("H", { shiftKey: true, altKey: true }), ctx)).toBeNull();
    // Plain h stays HDR contrast; H without Shift (Caps Lock) is neither.
    expect(matchKey(k("h"), ctx)).toBe("toggleHdr");
    expect(matchKey(k("H"), ctx)).toBeNull();
    expect(ariaKeys("toggleHand")).toBe("Shift+H");
  });
  it("ariaKeys expands Mod", () => {
    expect(ariaKeys("find")).toBe("Control+F Meta+F");
    expect(ariaKeys("toggleSidebar")).toBe("S");
    expect(ariaKeys("sizeUp")).toBe("+ =");
  });
});
