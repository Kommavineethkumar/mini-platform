// Living seams: the Browser reports pastes and drops it takes, kinds only, and none while the tab in front is private.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeSeam } from "@mini/sdk/seam";

const state = vi.hoisted(() => ({ active: { private: false } as { private: boolean } | null }));
vi.mock("./mini", () => ({ mini: {} }));
vi.mock("./state", () => ({ activeTab: { peek: () => state.active } }));

import { placeSeams, seamTabNote, tabPlace, watchSeams } from "./seams";
import { parseSeamPlace } from "@mini/types/seam";

describe("watchSeams", () => {
  let sent: Record<string, unknown>[];
  let t: number;
  let stop: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    sent = []; t = 0; state.active = { private: false };
    document.body.innerHTML = '<input id="omnibox" type="text"><div class="br-strip" id="strip"></div>';
    stop = watchSeams(makeSeam((p) => sent.push(p), () => t, () => document));
  });
  afterEach(() => { stop(); vi.useRealTimers(); });

  const fire = (id: string, type: "paste" | "drop", types: string[], data: Record<string, string>, handled = false) => {
    const el = document.getElementById(id)!;
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, type === "paste" ? "clipboardData" : "dataTransfer", { value: { types, files: [], items: [], getData: (k: string) => data[k] ?? "" } });
    if (handled) el.addEventListener(type, (x) => x.preventDefault(), { once: true });
    el.dispatchEvent(e);
    vi.runAllTimers();
    t += 1000;
  };

  it("reports a link pasted into the address bar, and never the address", () => {
    fire("omnibox", "paste", ["text/plain"], { "text/plain": "https://example.com/private-path" });
    expect(sent).toEqual([{ kind: "link" }]);
    expect(JSON.stringify(sent)).not.toContain("example.com");
  });

  it("reports a tab dropped on the strip from another Browser pane as a link drop", () => {
    fire("strip", "drop", ["application/x-mini-browser-tab", "text/plain", "text/uri-list"], { "text/plain": "https://example.com" }, true);
    expect(sent).toEqual([{ kind: "link", via: "drop" }]);
  });

  it("reports nothing while the tab in front is private", () => {
    state.active = { private: true };
    fire("omnibox", "paste", ["text/plain"], { "text/plain": "words" });
    expect(sent).toEqual([]);
  });

  it("reports nothing for a private tab's drag, which carries only ids", () => {
    fire("strip", "drop", ["application/x-mini-browser-tab"], {}, true);
    expect(sent).toEqual([]);
  });

  it("does nothing on an SDK without seams", () => {
    expect(() => watchSeams(undefined)()).not.toThrow();
  });
});

describe("where a copy in the Browser comes from (round sixteen)", () => {
  it("names the tab in front by its id only, and never a private tab", () => {
    expect(tabPlace({ id: "t_42", private: false })).toEqual({ tabId: "t_42", seam: true });
    expect(tabPlace({ id: "t_42", private: true })).toBeNull();
    expect(tabPlace(null)).toBeNull();
    expect(parseSeamPlace(tabPlace({ id: "t_42", private: false }))).toEqual({ tabId: "t_42", seam: true }); // the bridge keeps it
  });

  it("is said through mini.seam.place, follows the tab in front, and stops", () => {
    const seam = makeSeam(() => {}, () => 0, () => document);
    let front: { id: string; private: boolean } | null = { id: "a", private: false };
    const stop = placeSeams(seam, () => front);
    expect(seam.placeNow()).toEqual({ tabId: "a", seam: true });
    front = { id: "p", private: true };
    expect(seam.placeNow()).toBeUndefined();
    front = { id: "b", private: false };
    expect(seam.placeNow()).toEqual({ tabId: "b", seam: true });
    stop();
    expect(seam.placeNow()).toBeUndefined();
    expect(() => placeSeams(undefined)()).not.toThrow();
  });

  it("says when the tab handed back is closed or in another pane, and otherwise lets the Browser show it", () => {
    const open = [{ id: "a" }, { id: "b" }];
    const elsewhere = (id: string) => id === "b";
    // As the shell hands it back: the place's own fields, and the same again under `params`.
    const back = (tabId: string) => ({ tabId, seam: true, params: { tabId, seam: true } });
    expect(seamTabNote(back("a"), open, elsewhere)).toBeNull();
    expect(seamTabNote(back("gone"), open, elsewhere)).toBe("That tab is closed now, so there is nothing to go back to.");
    expect(seamTabNote(back("b"), open, elsewhere)).toBe("That tab is open in another pane now.");
    expect(seamTabNote({ tabId: "gone" }, open, elsewhere)).toBeNull(); // any other `{ tabId }` hand-off is the Browser's as before
  });
});
