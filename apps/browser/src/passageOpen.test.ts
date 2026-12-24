// A page opened at a passage: the words are looked for once the page has loaded, a slow page is given a few tries, and a page
// without them stays where it is with one quiet line.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MiniApiError } from "@mini/sdk";
vi.mock("./pages", () => ({ evalIn: vi.fn(), iframeSrc: { peek: () => ({}) }, pages: { peek: () => ({}) }, visible: { peek: () => true } }));
vi.mock("./live", () => ({ quietToast: vi.fn() }));
vi.mock("./state", () => ({ activeTab: { peek: () => null }, tabs: { peek: () => ({ tabs: [] }) } }));
const { createPassageOpener, WORDS_GONE, PAGE_CLOSED_TO_US, LOAD_WAIT_MS } = await import("./passageOpen");
import type { PassageState } from "./passageOpen";

const URL_ = "https://a.example/post";
let state: PassageState | null;
let clock: number;
/** What happens as time goes by: at each wait the events due have run. */
let later: { at: number; run: () => void }[];
let answers: (sel: string, script: string) => unknown;
const scripts: string[] = [], toasts: string[] = [], left: string[] = [];
const open = () => createPassageOpener({
  look: () => state,
  run: async (_id, script) => { scripts.push(script); return answers((/"sel":"([^"]*)"/.exec(script) ?? [])[1] ?? "", script); },
  leaveReader: (id) => { left.push(id); },
  toast: (t) => { toasts.push(t); },
  wait: async (ms) => { clock += ms; for (const e of later.filter((x) => x.at <= clock)) { later.splice(later.indexOf(e), 1); e.run(); } },
});
beforeEach(() => {
  state = { url: URL_, at: "ready", front: true }; clock = 0; later = [];
  scripts.length = toasts.length = left.length = 0;
  answers = () => ({ sel: "found", moved: false });
});

describe("open a page at a passage", () => {
  it("waits for the load, then finds and lights the words, and closes Reader over them", async () => {
    state = { url: URL_, at: "waiting", front: true };
    later = [{ at: 3000, run: () => { state = { url: "https://a.example/post?ref=redirect", at: "ready", front: true }; } }];
    expect(await open()("t", "the words")).toBe("found");
    expect(clock).toBeGreaterThanOrEqual(3000);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]).toContain("LT=true");
    expect(left).toEqual(["t"]);
    expect(toasts).toEqual([]);
  });

  it("tries again while a slow page draws its text", async () => {
    answers = () => ({ sel: clock > 2000 ? "found" : "missing", moved: clock <= 2000 });
    expect(await open()("t", "the words")).toBe("found");
    expect(scripts.length).toBe(3);
    expect(toasts).toEqual([]);
  });

  it("says once that the words are gone, never scrolls for them, and tries a long quote's start last", async () => {
    answers = () => ({ sel: "missing", moved: true });
    const long = `${"word ".repeat(40)}end`;
    expect(await open()("t", long)).toBe("missing");
    expect(toasts).toEqual([WORDS_GONE]);
    expect(scripts.length).toBe(5);
    expect(scripts.every((s) => s.includes("FB=false"))).toBe(true);
    toasts.length = 0;
    answers = (sel) => ({ sel: sel.length < 100 ? "found" : "missing", moved: sel.length >= 100 });
    expect(await open()("t", long)).toBe("found");
    expect(toasts).toEqual([]);
  });

  it("says nothing on a tab that is no longer in front, or after the person moves to another page", async () => {
    answers = () => ({ sel: "missing", moved: true });
    later = [{ at: 1000, run: () => { state = { url: URL_, at: "ready", front: false }; } }];
    expect(await open()("t", "words")).toBe("missing");
    later = [{ at: clock + 500, run: () => { state = { url: "https://b.example/", at: "ready", front: true }; } }];
    expect(await open()("t", "words")).toBe("left");
    expect(toasts).toEqual([]);
  });

  it("is honest when Mini cannot look inside the page, and quiet when the page never answers", async () => {
    answers = () => { throw new MiniApiError("unsupported_role", "no"); };
    expect(await open()("t", "words")).toBe("unreadable");
    expect(toasts).toEqual([PAGE_CLOSED_TO_US]);
    toasts.length = 0;
    answers = () => undefined;
    expect(await open()("t", "words")).toBe("unread");
    expect(toasts).toEqual([]);
  });

  it("gives up on a page that never loads or failed, and on a page that is not on the web", async () => {
    state = { url: URL_, at: "waiting", front: true };
    expect(await open()("t", "words")).toBe("unread");
    expect(clock).toBeLessThanOrEqual(LOAD_WAIT_MS + 1000);
    state = { url: URL_, at: "stopped", front: true };
    expect(await open()("t", "words")).toBe("unread");
    state = { url: "mini://history", at: "ready", front: true };
    expect(await open()("t", "words")).toBe("left");
    state = null;
    expect(await open()("t", "words")).toBe("left");
    expect(scripts).toEqual([]);
  });

  it("a second ask for the same tab replaces the first", async () => {
    const go = open();
    answers = (sel) => ({ sel: sel === "second" ? "found" : "missing", moved: sel !== "second" });
    const [a, b] = await Promise.all([go("t", "first"), go("t", "second")]);
    expect([a, b]).toEqual(["replaced", "found"]);
    expect(toasts).toEqual([]);
  });
});
