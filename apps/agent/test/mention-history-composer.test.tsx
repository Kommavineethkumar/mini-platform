// @vitest-environment happy-dom
// "@history": the composer asks for visited and bookmarked pages after two letters and a short pause, and a pick adds a link chip.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PagePick } from "../src/ui/composerAdd";
import { Composer } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { render(null, root); vi.useRealTimers(); vi.restoreAllMocks(); });

const NOW = Date.now();
const pick = (o: Partial<PagePick> = {}): PagePick => ({ key: "recipes.example/soup", url: "https://recipes.example/soup", title: "Tomato soup", host: "recipes.example", from: "bookmark", at: NOW, ...o });
const base = (o: Record<string, unknown> = {}) => ({ conv: { id: "a" }, session: { running: false, queue: [] }, skills: [], models: [], modelsLoaded: false, attachments: [], mode: "ask", thinking: "off", runs: {}, ...o });

function stub(o: { pages?: (q: string, o?: { visited?: boolean }) => Promise<PagePick[]>; plain?: boolean } = {}) {
  const c: Record<string, unknown> = {
    followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null,
    loadSkills: async () => {}, draftOf: async () => "", saveDraft: vi.fn(), consumePrefill: () => {}, attachChat: vi.fn(async () => {}),
    attachLink: vi.fn(), attach: vi.fn(async () => {}), send: vi.fn(async () => {}), set: vi.fn(), mini: { ui: { toast: () => {} } },
    openTabs: vi.fn(async () => []),
  };
  if (!o.plain) c.recentPages = vi.fn(o.pages ?? (async () => [pick()]));
  return c as Record<string, ReturnType<typeof vi.fn>>;
}
async function show(c: unknown, s: unknown) { await act(async () => { render(<Composer c={c as never} s={s as never} />, root); }); }
async function type(v: string) {
  const ta = root.querySelector<HTMLTextAreaElement>("textarea");
  if (!ta) throw new Error("no textarea");
  await act(async () => { ta.value = v; ta.setSelectionRange(v.length, v.length); ta.dispatchEvent(new Event("input", { bubbles: true })); });
  return ta;
}
const pause = async (ms = 250) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };
const rows = () => [...root.querySelectorAll(".ag-mention-menu [role=option]")].map((r) => r.textContent ?? "");

describe("@history: the composer", () => {
  it("asks for nothing on a bare @ or one letter", async () => {
    const c = stub();
    await show(c, base());
    await type("@");
    await pause();
    await type("@s");
    await pause();
    expect(c.recentPages).not.toHaveBeenCalled();
  });

  it("asks once, after two letters and a pause, and shows the page with its site", async () => {
    const c = stub();
    await show(c, base());
    await type("@so");
    expect(c.recentPages).not.toHaveBeenCalled();
    await pause();
    expect(c.recentPages).toHaveBeenCalledTimes(1);
    expect(c.recentPages).toHaveBeenCalledWith("so", { visited: false });
    expect(rows()).toEqual(["@Tomato soupBookmark · recipes.example"]);
  });

  it("asks only for the last words when typing fast", async () => {
    const c = stub();
    await show(c, base());
    await type("@so");
    await pause(100);
    await type("@sou");
    await pause();
    expect(c.recentPages).toHaveBeenCalledTimes(1);
    expect(c.recentPages).toHaveBeenCalledWith("sou", { visited: false });
  });

  it("drops an answer to words that were since changed", async () => {
    let first!: (p: PagePick[]) => void;
    const c = stub({ pages: (q) => (q === "so" ? new Promise<PagePick[]>((r) => { first = r; }) : Promise.resolve([pick({ key: "b.example/", url: "https://b.example/", title: "Bread", host: "b.example" })])) });
    await show(c, base());
    await type("@so");
    await pause();
    await type("@br");
    await pause();
    await act(async () => { first([pick()]); });
    expect(rows()).toEqual(["@BreadBookmark · b.example"]);
  });

  it("asks from an empty @history: and clears the pages when the list closes", async () => {
    const c = stub();
    await show(c, base());
    await type("@history:");
    await pause();
    expect(c.recentPages).toHaveBeenCalledWith("", { visited: true });
    expect(rows()).toHaveLength(1);
    await type("");
    expect(rows()).toEqual([]);
    await type("@history:");
    expect(rows()).toEqual([]);
  });

  it("does not keep showing visited pages from @history: once the words are a plain @ search", async () => {
    let plain!: (p: PagePick[]) => void;
    const seen = pick({ key: "v.example/", url: "https://v.example/", title: "Seen", host: "v.example", from: "history" });
    const c = stub({ pages: (_q, o) => (!o?.visited ? new Promise<PagePick[]>((r) => { plain = r; }) : Promise.resolve([seen])) });
    await show(c, base());
    await type("@history:se");
    await pause();
    expect(rows()).toHaveLength(1);
    await type("@se");
    await pause();
    expect(rows()).toEqual([]);
    await act(async () => { plain([pick({ title: "Seed bank" })]); });
    expect(rows()).toEqual(["@Seed bankBookmark · recipes.example"]);
  });

  it("shows no pages, and asks for none, in a controller that cannot list them", async () => {
    const c = stub({ plain: true });
    await show(c, base());
    await type("@history:");
    await pause();
    expect(rows()).toEqual([]);
  });

  it("adds a link chip on a pick, takes the @ text out and reads nothing", async () => {
    const c = stub();
    await show(c, base());
    await type("see @so");
    await pause();
    const row = root.querySelector(".ag-mention-menu [role=option]");
    if (!row) throw new Error("no mention row");
    await act(async () => { row.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); });
    expect(c.attachLink).toHaveBeenCalledWith(pick());
    expect(c.attach).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLTextAreaElement>("textarea")?.value).toBe("see ");
  });
});

describe("an @ list with nothing to offer says so", () => {
  const note = () => root.querySelector(".ag-mention-menu[role=status]")?.textContent;

  it("explains an empty @history: in words, once the answer is in", async () => {
    const c = stub({ pages: async () => [] });
    await show(c, base());
    await type("@history:");
    expect(note()).toBeUndefined();
    await pause();
    expect(note()).toBe("No visited or bookmarked pages yet. Pages you visit in Browser show up here.");
    expect(rows()).toEqual([]);
    // A note is not a listbox: a listbox may only hold options.
    expect(root.querySelector(".ag-mention-menu[role=listbox]")).toBeNull();
  });

  it("says no page matches when words follow @history:", async () => {
    const c = stub({ pages: async () => [] });
    await show(c, base());
    await type("@history:soup");
    await pause();
    expect(note()).toBe("No visited or bookmarked pages match \u201Csoup\u201D.");
  });

  it("says nothing matches two typed letters, and stays out of the way on a bare @", async () => {
    const c = stub({ pages: async () => [] });
    await show(c, base());
    await type("@");
    await pause();
    expect(note()).toBeUndefined();
    await type("@hi");
    await pause();
    expect(note()).toBe("Nothing matches \u201Chi\u201D.");
  });

  it("is gone when a page matches", async () => {
    const c = stub();
    await show(c, base());
    await type("@history:");
    await pause();
    expect(note()).toBeUndefined();
    expect(rows().length).toBe(1);
  });
});
