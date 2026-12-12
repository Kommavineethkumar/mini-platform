// Kin in the Highlights rail (Labs, `labs.kin`): what the shell says about the tab in front (`labs.kin.page {tabId, rows}`) is
// checked and kept in memory only, and a press asks the shell to open the row only with a token it gave for that tab.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("./shell", () => ({ postShell: vi.fn() }));
const { KIN_PAGE_COMMAND, kinPage, kinPageFor, openKin, parseKinPage, watchKinPage } = await import("./kinPage");
const { postShell } = await import("./shell");

function fakeMini() {
  let fn: ((cmd: { name: string; args?: unknown }) => void) | null = null;
  return {
    on(_ev: "command", f: (cmd: { name: string; args?: unknown }) => void) { fn = f; return () => { fn = null; }; },
    say(name: string, args?: unknown) { fn?.({ name, args }); },
  };
}

afterEach(() => { kinPage.value = { tabId: null, rows: [] }; vi.mocked(postShell).mockClear(); });

describe("the shell's word", () => {
  it("keeps the lines for the tab, in memory, and nothing for another command", () => {
    const m = fakeMini();
    const off = watchKinPage(m);
    m.say("labs.gravity", { on: true });
    expect(kinPage.value).toEqual({ tabId: null, rows: [] });
    m.say(KIN_PAGE_COMMAND, { tabId: "t1", rows: [{ ref: "k1", rel: "found", title: "Ring buffers" }, { ref: "k2", rel: "cites", title: "Queue notes" }] });
    expect(kinPageFor("t1")).toEqual([{ ref: "k1", rel: "found", title: "Ring buffers" }, { ref: "k2", rel: "cites", title: "Queue notes" }]);
    expect(kinPageFor("t2")).toEqual([]);
    expect(kinPageFor(null)).toEqual([]);
    m.say(KIN_PAGE_COMMAND, { rows: [] });
    expect(kinPage.value).toEqual({ tabId: null, rows: [] });
    off();
    m.say(KIN_PAGE_COMMAND, { tabId: "t1", rows: [{ ref: "k1", rel: "found", title: "Ring buffers" }] });
    expect(kinPage.value.rows).toEqual([]);
  });

  it("drops a malformed row, a repeated token and more than three of a kind; a malformed message says nothing", () => {
    const rows = [
      { ref: "k1", rel: "found", title: "  One\n chat " },
      { ref: "k1", rel: "found", title: "Repeat" },
      { ref: "k2", rel: "opened", title: "Unknown relation" },
      { ref: "", rel: "found", title: "No token" },
      { ref: "k3", rel: "found", title: "   " },
      { ref: "k4", rel: "found", title: 7 },
      null,
      { ref: "k5", rel: "found", title: "Two" },
      { ref: "k6", rel: "found", title: "Three" },
      { ref: "k7", rel: "found", title: "Four" },
      { ref: "k8", rel: "cites", title: "x".repeat(300) },
    ];
    const got = parseKinPage({ tabId: "t1", rows });
    expect(got.rows.map((r) => [r.ref, r.rel, r.title.length > 20 ? r.title.length : r.title])).toEqual([["k1", "found", "One chat"], ["k5", "found", "Two"], ["k6", "found", "Three"], ["k8", "cites", 120]]);
    for (const bad of [null, "x", { rows }, { tabId: "", rows }, { tabId: "t\u00001", rows }, { tabId: "t1", rows: "nope" }, { tabId: "t1", rows: [] }]) {
      expect(parseKinPage(bad)).toEqual({ tabId: null, rows: [] });
    }
  });
});

describe("a press", () => {
  it("asks the shell to open the row, only with a token given for that tab", () => {
    kinPage.value = parseKinPage({ tabId: "t1", rows: [{ ref: "k1", rel: "found", title: "Ring buffers" }] });
    expect(openKin("t2", "k1")).toBe(false);
    expect(openKin("t1", "k9")).toBe(false);
    expect(postShell).not.toHaveBeenCalled();
    expect(openKin("t1", "k1")).toBe(true);
    expect(postShell).toHaveBeenCalledWith({ type: "kin.open", tabId: "t1", ref: "k1" });
  });
});
