// @vitest-environment happy-dom
// Since you last looked (Trail, Labs; docs/design/trail.md "The screen in the session"): the sketch in a review session tells
// each reviewer what changed since they last looked: added parts marked "New", renamed parts with their old words struck,
// parts taken off listed at the end, a count on the closed line, and a quiet "Seen" that clears it. Seen after a moment in view.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  settings: { labsTrail: true } as Record<string, unknown>,
  listeners: new Map<string, Set<(s: unknown) => void>>(),
}));
vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      get settings() { return fx.settings; },
      get visible() { return document.visibilityState !== "hidden"; },
      on: (ev: string, cb: (s: unknown) => void) => {
        const set = fx.listeners.get(ev) ?? new Set(); set.add(cb); fx.listeners.set(ev, set);
        return () => { set.delete(cb); };
      },
    },
  };
});
import { appOutlineId, type ScreenWords } from "../src/model";
import { lastLooked, markLooked, SEEN_AFTER_MS, sinceLooked, sinceText } from "../src/peekSince";
import { ScreenPeek } from "../src/ScreenPeek";

const OUTLINE = { title: "Tally", groups: [{ title: "Buttons", items: ["Submit"] }] };
const BEFORE: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "field", t: "Due date" }, { k: "button", t: "Submit" }];
const AFTER: ScreenWords = [{ k: "heading", t: "Tally" }, { k: "field", t: "Name" }, { k: "button", t: "Save" }, { k: "button", t: "Share" }];
const entry = (screen: ScreenWords) => ({ id: appOutlineId("builder"), value: { t: "outline", app: "builder", outline: OUTLINE, at: 1, screen } });
const KEY = "creative.screenPeek.seen.v1.s1";

describe("what changed since you last looked", () => {
  beforeEach(() => { localStorage.clear(); });

  it("first look: nothing is marked", () => {
    expect(sinceLooked(null, AFTER)).toEqual({ parts: [null, null, null, null], gone: [], count: 0 });
  });

  it("added, renamed (same kind, same place among its kind) and taken off", () => {
    const s = sinceLooked(BEFORE, AFTER);
    expect(s.parts).toEqual([null, null, { added: false, was: "Submit" }, { added: true }]);
    expect(s.gone).toEqual([{ k: "field", t: "Due date" }]);
    expect(s.count).toBe(3);
  });

  it("moves alone don't count, and a repeated label matches once", () => {
    const moved: ScreenWords = [BEFORE[3], BEFORE[0], BEFORE[2], BEFORE[1]] as ScreenWords;
    expect(sinceLooked(BEFORE, moved).count).toBe(0);
    const twice: ScreenWords = [{ k: "button", t: "Go" }, { k: "button", t: "Go" }];
    expect(sinceLooked([{ k: "button", t: "Go" }], twice).parts).toEqual([null, { added: true }]);
    expect(sinceLooked(twice, [{ k: "button", t: "Go" }]).gone).toEqual([{ k: "button", t: "Go" }]);
  });

  it("a part of another kind in the same place is not a rename", () => {
    const s = sinceLooked([{ k: "button", t: "Submit" }], [{ k: "field", t: "Save" }]);
    expect(s.parts).toEqual([{ added: true }]);
    expect(s.gone).toEqual([{ k: "button", t: "Submit" }]);
  });

  it("keeps the last look strictly: only a well-formed screen is read back", () => {
    expect(lastLooked("s1")).toBeNull();
    markLooked("s1", BEFORE);
    expect(lastLooked("s1")).toEqual(BEFORE);
    expect(lastLooked("s2")).toBeNull();
    for (const bad of ["nope", "{}", "[]", JSON.stringify([{ k: "button", t: "Go", by: "Asha" }]), JSON.stringify([{ k: "link", t: "Go" }]), JSON.stringify([{ k: "button", t: "a\nb" }])]) {
      localStorage.setItem(KEY, bad);
      expect(lastLooked("s1")).toBeNull();
    }
  });

  it("says the count in plain words", () => {
    expect(sinceText(0)).toBe("");
    expect(sinceText(1)).toBe("1 change since you looked");
    expect(sinceText(3)).toBe("3 changes since you looked");
  });
});

describe("the sketch, since you last looked", () => {
  let root: HTMLDivElement;
  beforeEach(() => { root = document.body.appendChild(document.createElement("div")); fx.settings = { labsTrail: true }; localStorage.clear(); });
  afterEach(async () => { await act(() => render(null, root)); root.remove(); vi.useRealTimers(); });

  const toggle = () => root.querySelector<HTMLButtonElement>("button.screen-peek-toggle");
  const seenButton = () => root.querySelector<HTMLButtonElement>("button.screen-peek-seen");
  const parts = () => [...root.querySelectorAll<HTMLElement>(".screen-peek-part")];
  async function show(screen: ScreenWords, onPart?: () => void) {
    await act(() => { render(<ScreenPeek session="s1" kind="review" entries={[entry(screen)]} onPart={onPart} />, root); });
  }

  it("closed: the line says how many changes, as part of its name, with a quiet Seen", async () => {
    markLooked("s1", BEFORE);
    await show(AFTER);
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle()?.textContent).toBe("The app's screen, 3 changes since you looked");
    expect(seenButton()?.textContent).toBe("Seen");
  });

  it("open: New on added parts, old words struck beside renamed ones, and a Taken off list, all read out", async () => {
    markLooked("s1", BEFORE);
    await show(AFTER);
    await act(() => { toggle()?.click(); });
    // Open, the count leaves the line; Seen stays.
    expect(toggle()?.textContent).toBe("The app's screen");
    expect(seenButton()).not.toBeNull();
    expect(parts().map((p) => p.querySelector(".screen-peek-new")?.textContent ?? "")).toEqual(["", "", "", "New"]);
    const save = parts()[2];
    expect(save?.querySelector(".screen-peek-words")?.textContent).toBe("Save");
    expect(save?.querySelector("s.screen-peek-was")?.textContent).toBe("Submit");
    expect(save?.querySelector("s.screen-peek-was")?.getAttribute("aria-hidden")).toBe("true");
    expect([...(save?.querySelectorAll(".sr-only") ?? [])].map((n) => n.textContent).join("")).toBe("Button: , renamed from Submit");
    expect(root.querySelector(".screen-peek-gone-title")?.textContent).toBe("Taken off");
    const gone = root.querySelector("ul.screen-peek-gone");
    expect(gone?.getAttribute("aria-label")).toBe("Taken off");
    expect([...(gone?.querySelectorAll("li") ?? [])].map((li) => li.textContent)).toEqual(["Field: Due date, taken off"]);
    expect(gone?.querySelector("s")?.textContent).toBe("Due date");
  });

  it("where the person can write, a renamed part's button says so", async () => {
    markLooked("s1", BEFORE);
    await show(AFTER, () => {});
    await act(() => { toggle()?.click(); });
    expect([...root.querySelectorAll(".screen-peek-press")].map((b) => b.getAttribute("aria-label")).slice(2)).toEqual([
      "Write a card about the button “Save”, renamed from Submit", "Write a card about the button “Share”, new",
    ]);
  });

  it("Seen clears the marks and keeps the current screen as seen", async () => {
    markLooked("s1", BEFORE);
    await show(AFTER);
    await act(() => { seenButton()?.click(); });
    expect(lastLooked("s1")).toEqual(AFTER);
    expect(toggle()?.textContent).toBe("The app's screen");
    expect(seenButton()).toBeNull();
    await act(() => { toggle()?.click(); });
    expect(root.querySelectorAll(".screen-peek-new, .screen-peek-was, .screen-peek-gone")).toHaveLength(0);
  });

  it.each([false, true])("returns keyboard focus to this preview after Seen clears (open: %s)", async open => {
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    try {
      markLooked("s1", BEFORE);
      await show(AFTER);
      if (open) await act(() => { toggle()?.click(); });
      const seen = seenButton(), opener = toggle();
      if (!seen || !opener) throw new Error("Missing preview controls");
      seen.focus();
      await act(() => seen.click());
      expect(seenButton()).toBeNull();
      expect(lastLooked("s1")).toEqual(AFTER);
      expect(opener.getAttribute("aria-expanded")).toBe(String(open));
      expect(document.activeElement).toBe(opener);
    } finally { hasFocus.mockRestore(); }
  });

  it.each(["outside", "moved", "parked"] as const)("does not move unrelated focus on Seen: %s", async where => {
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(where !== "parked");
    const outside = document.body.appendChild(document.createElement("button"));
    try {
      markLooked("s1", BEFORE);
      await show(AFTER);
      const seen = seenButton();
      if (!seen) throw new Error("Missing Seen");
      (where === "outside" ? outside : seen).focus();
      await act(() => {
        seen.click();
        if (where === "moved") outside.focus();
      });
      expect(seenButton()).toBeNull();
      expect(lastLooked("s1")).toEqual(AFTER);
      if (where === "parked") expect(document.activeElement).not.toBe(toggle());
      else expect(document.activeElement).toBe(outside);
    } finally { outside.remove(); hasFocus.mockRestore(); }
  });

  it("first look: nothing marked, no count, no Seen", async () => {
    await show(AFTER);
    expect(toggle()?.textContent).toBe("The app's screen");
    expect(seenButton()).toBeNull();
    await act(() => { toggle()?.click(); });
    expect(root.querySelectorAll(".screen-peek-new, .screen-peek-was, .screen-peek-gone")).toHaveLength(0);
  });

  it("counts as seen once open and in view for a moment; the marks stay until the person comes back", async () => {
    vi.useFakeTimers();
    markLooked("s1", BEFORE);
    await show(AFTER);
    // Closed: never seen, however long.
    await act(() => { vi.advanceTimersByTime(SEEN_AFTER_MS * 3); });
    expect(lastLooked("s1")).toEqual(BEFORE);
    await act(() => { toggle()?.click(); });
    await act(() => { vi.advanceTimersByTime(SEEN_AFTER_MS - 100); });
    expect(lastLooked("s1")).toEqual(BEFORE);
    await act(() => { vi.advanceTimersByTime(200); });
    expect(lastLooked("s1")).toEqual(AFTER);
    // Still marked while being read.
    expect(root.querySelectorAll(".screen-peek-new")).toHaveLength(1);
    await act(() => render(null, root));
    await show(AFTER);
    expect(root.querySelectorAll(".screen-peek-new, .screen-peek-was, .screen-peek-gone")).toHaveLength(0);
    expect(seenButton()).toBeNull();
  });

  it("not seen while Mini's frame is hidden", async () => {
    vi.useFakeTimers();
    markLooked("s1", BEFORE);
    await show(AFTER);
    await act(() => { for (const cb of fx.listeners.get("visibility") ?? []) cb(false); });
    await act(() => { toggle()?.click(); });
    await act(() => { vi.advanceTimersByTime(SEEN_AFTER_MS * 2); });
    expect(lastLooked("s1")).toEqual(BEFORE);
    await act(() => { for (const cb of fx.listeners.get("visibility") ?? []) cb(true); });
    await act(() => { vi.advanceTimersByTime(SEEN_AFTER_MS + 10); });
    expect(lastLooked("s1")).toEqual(AFTER);
  });

  it("lab off: nothing shown and nothing kept", async () => {
    vi.useFakeTimers();
    fx.settings = {};
    localStorage.setItem("creative.screenPeek.s1", "1");
    markLooked("s1", BEFORE);
    await show(AFTER);
    expect(root.innerHTML).toBe("");
    await act(() => { vi.advanceTimersByTime(SEEN_AFTER_MS * 2); });
    expect(lastLooked("s1")).toEqual(BEFORE);
  });
  it("an observed hidden then shown round trip restarts the entire look, even in one render", async () => {
    vi.useFakeTimers();
    markLooked("s1", BEFORE);
    await show(AFTER);
    await act(() => { toggle()?.click(); });
    await act(() => { vi.advanceTimersByTime(SEEN_AFTER_MS - 100); });
    await act(() => {
      for (const cb of fx.listeners.get("visibility") ?? []) cb(false);
      for (const cb of fx.listeners.get("visibility") ?? []) cb(true);
      vi.advanceTimersByTime(200);
    });
    expect(lastLooked("s1")).toEqual(BEFORE);
    await act(() => { vi.advanceTimersByTime(SEEN_AFTER_MS + 10); });
    expect(lastLooked("s1")).toEqual(AFTER);
  });

  it("an observed Lab Off then On round trip restarts the entire look, even in one render", async () => {
    vi.useFakeTimers();
    markLooked("s1", BEFORE);
    await show(AFTER);
    await act(() => { toggle()?.click(); });
    await act(() => { vi.advanceTimersByTime(SEEN_AFTER_MS - 100); });
    await act(() => {
      fx.settings = {};
      for (const cb of fx.listeners.get("settings") ?? []) cb(fx.settings);
      fx.settings = { labsTrail: true };
      for (const cb of fx.listeners.get("settings") ?? []) cb(fx.settings);
      vi.advanceTimersByTime(200);
    });
    expect(lastLooked("s1")).toEqual(BEFORE);
    await act(() => { vi.advanceTimersByTime(SEEN_AFTER_MS + 10); });
    expect(lastLooked("s1")).toEqual(AFTER);
  });

  it("does not mark a retired Seen press between Lab Off and the next paint", async () => {
    markLooked("s1", BEFORE);
    await show(AFTER);
    const old = seenButton();
    expect(old).not.toBeNull();
    await act(() => {
      fx.settings = {};
      for (const cb of fx.listeners.get("settings") ?? []) cb(fx.settings);
      old?.click();
    });
    expect(lastLooked("s1")).toEqual(BEFORE);
    expect(root.innerHTML).toBe("");
    await act(() => {
      fx.settings = { labsTrail: true };
      for (const cb of fx.listeners.get("settings") ?? []) cb(fx.settings);
    });
    await act(() => seenButton()?.click());
    expect(lastLooked("s1")).toEqual(AFTER);
  });

  it("starts a new full look after a preview opened in a hidden document becomes visible", async () => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    try {
      markLooked("s1", BEFORE);
      await show(AFTER);
      await act(() => { toggle()?.click(); });
      await act(() => { vi.advanceTimersByTime(SEEN_AFTER_MS * 2); });
      expect(lastLooked("s1")).toEqual(BEFORE);
      visibility.mockReturnValue("visible");
      await act(() => { document.dispatchEvent(new Event("visibilitychange")); });
      await act(() => { vi.advanceTimersByTime(SEEN_AFTER_MS - 100); });
      expect(lastLooked("s1")).toEqual(BEFORE);
      await act(() => { vi.advanceTimersByTime(200); });
      expect(lastLooked("s1")).toEqual(AFTER);
    } finally { visibility.mockRestore(); }
  });

});
