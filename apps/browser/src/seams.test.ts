// Living seams: the Browser reports pastes and drops it takes, kinds only, and none while the tab in front is private.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeSeam } from "@mini/sdk/seam";

const state = vi.hoisted(() => ({ active: { private: false } as { private: boolean } | null }));
vi.mock("./mini", () => ({ mini: {} }));
vi.mock("./state", () => ({ activeTab: { peek: () => state.active } }));

import { watchSeams } from "./seams";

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
