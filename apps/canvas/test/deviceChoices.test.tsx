/* @vitest-environment happy-dom */
// Small choices kept on this device (src/deviceChoices.ts): in Mini the page has no local storage, so they live in the app's own.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetChoices, keepChoice, readChoice, startChoices } from "../src/deviceChoices";
import { DEFAULT_FILL } from "../src/kinds";
import { OVERVIEW_KEY, readOverviewOn, useOverview, type OverviewApi, type OverviewHost } from "../src/Overview";
import { rememberStickyColour, STICKY_COLOUR_KEY } from "../src/stickyColour";

const KEYS = [STICKY_COLOUR_KEY, OVERVIEW_KEY];
/** The app's storage as a map; `hold` keeps reads waiting until `answer`. */
function appStorage(kept: Record<string, unknown> = {}, hold = false) {
  const m = new Map(Object.entries(kept));
  let answer = () => {};
  const gate = hold ? new Promise<void>((r) => { answer = r; }) : Promise.resolve();
  return {
    m, answer: () => answer(),
    get: async <T,>(k: string) => { const was = m.get(k); await gate; return was as T | undefined; },
    set: async (k: string, v: unknown) => { m.set(k, v); },
    delete: async (k: string) => { m.delete(k); },
  };
}
/** A sandboxed frame: touching local storage throws. */
const sandboxed = () => vi.spyOn(globalThis, "localStorage", "get").mockImplementation(() => { throw new DOMException("sandboxed", "SecurityError"); });

beforeEach(() => { forgetChoices(); localStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); forgetChoices(); localStorage.clear(); });

describe("choices kept on this device", () => {
  it("come back from the app's storage in a frame with no local storage", async () => {
    sandboxed();
    const kv = appStorage({ [STICKY_COLOUR_KEY]: "ok", [OVERVIEW_KEY]: "off" });
    await startChoices(kv, KEYS);
    expect(DEFAULT_FILL.sticky?.fill).toBe("ok");
    expect(readOverviewOn()).toBe(false);
  });

  it("are written through when they change, and forgotten when set back", async () => {
    sandboxed();
    const kv = appStorage();
    await startChoices(kv, KEYS);
    rememberStickyColour("danger");
    expect(DEFAULT_FILL.sticky?.fill).toBe("danger");
    keepChoice(OVERVIEW_KEY, "off");
    await vi.waitFor(() => expect(Object.fromEntries(kv.m)).toEqual({ [STICKY_COLOUR_KEY]: "danger", [OVERVIEW_KEY]: "off" }));
    keepChoice(OVERVIEW_KEY, null);
    expect(readOverviewOn()).toBe(true);
    await vi.waitFor(() => expect(kv.m.has(OVERVIEW_KEY)).toBe(false));
  });

  it("a read that answers late never replaces a choice just made", async () => {
    sandboxed();
    const kv = appStorage({ [STICKY_COLOUR_KEY]: "ok", [OVERVIEW_KEY]: "off" }, true);
    const reading = startChoices(kv, KEYS);
    rememberStickyColour("private");
    kv.answer();
    await reading;
    expect(readChoice(STICKY_COLOUR_KEY)).toBe("private");
    expect(readOverviewOn()).toBe(false);
    await vi.waitFor(() => expect(kv.m.get(STICKY_COLOUR_KEY)).toBe("private"));
  });

  it("hold for this visit when the app's storage does not answer or keep", async () => {
    sandboxed();
    const no = async () => { throw new Error("offline"); };
    await startChoices({ get: no, set: no, delete: no }, KEYS);
    expect(readOverviewOn()).toBe(true);
    rememberStickyColour("ok");
    expect(DEFAULT_FILL.sticky?.fill).toBe("ok");
  });

  it("use local storage outside Mini", () => {
    rememberStickyColour("ok");
    expect(localStorage.getItem(STICKY_COLOUR_KEY)).toBe("ok");
    expect(readChoice(STICKY_COLOUR_KEY)).toBe("ok");
  });

  it("the overview turned off before is off as soon as that is known, and what a person sets meanwhile stays", async () => {
    sandboxed();
    const root = document.createElement("div");
    let api: OverviewApi | null = null;
    const host = { layout: () => null, stage: () => null, palette: () => null } as unknown as OverviewHost;
    function Probe() { api = useOverview(host); return null; }
    const now = () => { if (!api) throw new Error("not mounted"); return api; };
    const first = appStorage({ [OVERVIEW_KEY]: "off" }, true), reading = startChoices(first, KEYS);
    act(() => render(h(Probe, null), root));
    expect(now().on).toBe(true);
    await act(async () => { first.answer(); await reading; });
    expect(now().on).toBe(false);
    act(() => render(null, root));

    forgetChoices();
    const second = appStorage({}, true), again = startChoices(second, KEYS);
    act(() => render(h(Probe, null), root));
    act(() => now().set(false));
    await act(async () => { second.answer(); await again; });
    expect(now().on).toBe(false);
    await vi.waitFor(() => expect(second.m.get(OVERVIEW_KEY)).toBe("off"));
    act(() => render(null, root));
  });
});
