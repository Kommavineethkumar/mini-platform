// @vitest-environment happy-dom
// Consolidated Palette/Recall UI suite (thing not it kept, typed loosen, typed not it, typed thing not it, typed undo, typed word) using paletteRecallHarness.
import { labRecall } from "../state/labs";
import { columns, type ShellLayout, type ViewItem } from "../state/layout";
import { NOT_IT_KEY, RECALL_KEY, captureRecall, emptyRecall, noteRecall, type RecallRecord } from "../state/layoutRecall";
import { THING_NOT_IT_KEY } from "../state/recallThingNotIt";
import { apps, layout } from "../state/store";
import { Palette } from "./Palette";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { usePaletteRecallEnv, mockApp as app, must, flush } from "./paletteRecall.fixture";

vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  return { ...m, api: { ...m.api, actions: async () => [], coreSettings: async () => ({}), invoke: async () => ({ status: "ok", invocation: "i", output: {} }), usage: async () => ({ enabled: false, apps: [] }), usageRecord: async () => ({}), iconUrl: () => "" } };
});
vi.mock("./sidebar/commands", () => ({ sidebarCommand: vi.fn(), sidebarCreate: vi.fn(async () => {}) }));
vi.mock("../state/desktopBridge", async (orig) => ({ ...(await orig<typeof import("../state/desktopBridge")>()), dispatchPalettePayload: vi.fn(), closeFloatingPalette: vi.fn() }));

const env = usePaletteRecallEnv();
const { field, option, type, open } = env;
describe("Palette · thing not it kept", () => {
  // Half-remembered, Not it on a thing remembered between searches (labs.recall; command.html#recall: "a wrong guess teaches
  // Mini which clue to relax"). Not it on a typed "Open again" row, or on a sketch result, keeps a mark on this device by the
  // thing's fingerprint (never its name). The next search lists the thing lower, never leaves it out, and the sketch's line
  // says "You said Not it before." Nothing opens; nothing is fetched or sent.

  const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
  const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
  // Three tables, each left of a note, the newest last.
  const FILES = ["budget-q2.csv", "budget-q3.csv", "budget-q3-final.csv"];
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    FILES.forEach((file, k) => {
      const at = Date.now() - (6 - k) * 3_600_000;
      const l: ShellLayout = { mode: 2, items: [pane(`f${k}`, "dev.mini.files", { path: `/Users/me/${file}` }), pane(`n${k}`, "dev.mini.notes", { noteId: `n${k}` })] };
      const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
      r = noteRecall(r, e, at);
    });
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };
  const Q = "the budget table left of notes";

  const rows = () => [...env.root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].map((o) => o.textContent ?? "").filter((t) => t.includes("Open again: "))
    .map((t) => must(/Open again: (Files, [\w.-]+\.csv)/.exec(t)?.[1], "row label"));
  const option = (label: string) => [...env.root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].find((o) => o.textContent?.includes(`Open again: ${label}`));
  const sketchRows = () => [...env.root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => ({ a: o.querySelector(".a")?.textContent ?? "", why: o.querySelector(".why")?.textContent ?? "" }));
  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const kept = () => JSON.parse(localStorage.getItem(THING_NOT_IT_KEY) ?? "{}") as Record<string, { n: number }>;
  const select = async (label: string) => { await act(async () => { must(option(label), label).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
    seed();
    labRecall.value = true;
    apps.value = Object.entries(NAMES).map(([id, name]) => app(id, name));
    layout.value = { mode: 1, items: [pane("t", "dev.mini.term")] };
  });

  describe("Half-remembered: Not it on a thing is remembered between searches", () => {
    it("a typed row's Not it lists the thing lower next time, never leaves it out, and keeps no name", async () => {
      await open(Q);
      const before = rows();
      expect(before).toHaveLength(3);
      const top = must(before[0], "top row");
      await select(top);
      expect(env.root.querySelector(".pal-detail .pal-recall-notit")?.textContent).toContain("It ranks lower next time.");
      await act(async () => { must(env.root.querySelector<HTMLButtonElement>(`.pal-detail [aria-label="Not it: ${top}"]`), "Not it").click(); });
      expect(Object.values(kept())).toEqual([expect.objectContaining({ n: 1 })]);
      expect(localStorage.getItem(THING_NOT_IT_KEY)).not.toContain("budget");

      // A fresh search with the same words: still listed, no longer first.
      act(() => render(null, env.root));
      await open(Q);
      const after = rows();
      expect(after.slice().sort()).toEqual(before.slice().sort());
      expect(after[0]).not.toBe(top);
      expect(after.indexOf(top)).toBeGreaterThan(0);
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);

      // The sketch drawn from the same words ranks it lower too, and its line says why.
      await select(must(after[0], "new top"));
      await key(field(), "Tab");
      const sk = sketchRows();
      expect(sk.length).toBe(3);
      expect(sk[0]?.a).not.toBe(`Open again: ${top}`);
      const said = must(sk.find((x) => x.a === `Open again: ${top}`), "marked thing in the sketch");
      expect(said.why).toContain("You said Not it before.");
      expect(sk.filter((x) => x.why.includes("You said Not it before."))).toHaveLength(1);
    });

    it("the sketch's Not it is kept too, and the typed rows list that thing lower next time", async () => {
      await open(Q);
      const before = rows();
      await select(must(before[0], "top row"));
      await key(field(), "Tab");
      const first = must(sketchRows()[0], "first sketch result").a;
      const btn = must([...env.root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].find((o) => o.querySelector(".a")?.textContent === first)
        ?.querySelector<HTMLButtonElement>('button[aria-label^="Not it"]'), "Not it in the sketch");
      await act(async () => { btn.click(); });
      expect(env.root.querySelector(".rsk")?.textContent).toContain("Not it, noted. It is hidden here and will rank lower next time.");
      expect(Object.keys(kept())).toHaveLength(1);
      expect(sketchRows().map((x) => x.a)).not.toContain(first);

      act(() => render(null, env.root));
      await open(Q);
      const label = first.replace("Open again: ", "");
      expect(rows()).toContain(label);
      expect(rows()[0]).not.toBe(label);
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("keeps nothing with the lab off", async () => {
      labRecall.value = false;
      await open(Q);
      expect(rows()).toEqual([]);
      expect(localStorage.getItem(THING_NOT_IT_KEY)).toBeNull();
    });
  });
});

describe("Palette · typed loosen", () => {
  // Half-remembered, a typed Layouts I had search that nothing fits for sure (labs.recall; command.html#recall; SRC-18). The
  // palette shows one row naming the clue the clue form will offer to loosen and how many layouts come back. The row only
  // opens the form; the clue changes on the person's press there, with Put it back, and nothing is restored until a pick.

  const NAMES: Record<string, string> = { "dev.mini.browser": "Browser", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.files": "Files" };
  const at = (d: number, hour: number) => new Date(2026, 11, d, hour, 0).getTime();
  const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => ({ id: `p${k}`, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const })) });
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    // Oldest first, as the record is kept. Today is 9 December.
    ([[lay("notes", "browser", "term"), at(4, 10)], [lay("browser", "notes"), at(8, 10)], [lay("term", "notes"), at(8, 14)], [lay("browser", "term"), at(8, 16)], [lay("notes", "files"), at(9, 10)]] as const)
      .forEach(([l, t], k) => {
        const e = must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
        r = noteRecall(r, e, t);
      });
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };

  const chip = (group: string, text: string) => must([...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)].find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
  const results = () => [...env.root.querySelectorAll<HTMLElement>(".rcl .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
  const count = () => env.root.querySelector(".rcl-count")?.textContent ?? "";
  async function typeQuery(text: string) {
    act(() => render(h(Palette, {}), env.root));
    await flush();
    const el = field(); el.value = text;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  }
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 15, 0));
    seed();
    labRecall.value = true;
    apps.value = [app("dev.mini.browser", "Browser"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal"), app("dev.mini.files", "Files")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  });

  describe("Half-remembered: a typed search that nothing fits for sure", () => {
    it("names the clue to loosen, opens the form on a press, and loosens only on the press there", async () => {
      await typeQuery("definitely terminal, definitely today");
      expect([...env.root.querySelectorAll('[role="option"]')].some((o) => o.textContent?.includes("Bring back this layout"))).toBe(false);
      const row = must(option("Nothing fits “today” for sure"), "loosen row");
      expect(row.textContent).toContain("As a maybe, 3 layouts come back. Open the form to loosen it");
      // Nothing changed or was restored by showing the row.
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      await act(async () => { row.click(); });
      await flush();
      // The form opens on the same words, with the same clue offered.
      expect(results()).toEqual([]);
      const empty = must(env.root.querySelector<HTMLElement>(".rcl .rcl-empty.rcl-loosen"), "form offer");
      expect(empty.textContent).toContain("Nothing left. Loosen “today”?");
      expect(chip("rcl-sure", "Terminal").getAttribute("aria-pressed")).toBe("true");
      expect(chip("rcl-sure", "Today").getAttribute("aria-pressed")).toBe("true");
      const btn = must(empty.querySelector("button"), "loosen");
      expect(btn.textContent).toBe("Make it a maybe");
      await act(async () => { btn.click(); });
      expect(results()).toHaveLength(3);
      expect(chip("rcl-sure", "Today").getAttribute("aria-pressed")).toBe("false");
      expect(count()).toContain("Made “today” a maybe.");
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      const back = must([...env.root.querySelectorAll<HTMLButtonElement>(".rcl .rcl-loosened button")].find((b) => b.textContent === "Put it back"), "put back");
      await act(async () => { back.click(); });
      expect(results()).toEqual([]);
      expect(chip("rcl-sure", "Today").getAttribute("aria-pressed")).toBe("true");
    });

    it("shows no such row when something fits, or with the lab off", async () => {
      await typeQuery("definitely terminal");
      expect(option("for sure")).toBeUndefined();
      expect(option("Bring back this layout")).toBeDefined();
      act(() => render(null, env.root));
      labRecall.value = false;
      await typeQuery("definitely terminal, definitely today");
      expect(option("Nothing fits")).toBeUndefined();
    });
  });
});

describe("Palette · typed not it", () => {
  // Half-remembered, Not it on the palette's typed "Layouts I had" rows (labs.recall; command.html#recall: "Not it loosens
  // your weakest clue instead of starting over"). A selected "Bring back this layout" row has Not it in its detail, and
  // Delete at the end of the field does the same: the layout is hidden for this search and marked on this device so it
  // ranks lower next time. A line then names what the clue form will offer to loosen; its button only opens the form, which
  // keeps the layout hidden and shows the same offer. Nothing is restored, and the clues change only on a press there.

  const NAMES: Record<string, string> = { "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser", "dev.mini.files": "Files" };
  const v = (id: string, a: string) => ({ id, appId: `dev.mini.${a}`, viewId: "main", slot: "pane" as const });
  const lay = (...ids: string[]): ShellLayout => ({ mode: ids.length as ShellLayout["mode"], items: ids.map((a, k) => v(`p${k}`, a)) });
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    const now = Date.now();
    const today = new Date(now); today.setHours(0, 0, 0, 0);
    const t0 = today.getTime(), H = 3_600_000;
    ([
      [lay("notes", "browser", "term"), t0 - 5 * 24 * H + 10 * H],
      [lay("browser", "notes"), t0 - 14 * H], // yesterday, 10:00
      [lay("term", "notes"), t0 - 10 * H], // yesterday, 14:00
      [lay("browser", "term"), t0 - 8 * H], // yesterday, 16:00
      [lay("notes", "files"), Math.floor((t0 + now) / 2)], // today
    ] as [ShellLayout, number][]).forEach(([l, t], k) => {
      const e = must(captureRecall(l, { maxCols: 3, now: t, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
      r = noteRecall(r, e, t);
    });
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };
  const Q = "definitely notes, definitely yesterday";

  const option = (text: string) => [...env.root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].find((o) => o.textContent?.includes(text));
  const said = () => env.root.querySelector(".pal-recall-forgot")?.textContent ?? "";
  const offer = () => env.root.querySelector<HTMLElement>(".pal-recall-notit-offer");
  const marks = () => JSON.parse(localStorage.getItem(NOT_IT_KEY) ?? "{}") as Record<string, { n: number }>;
  async function type(query: string) {
    const el = field(); el.value = query;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  }
  async function open(query: string) {
    act(() => render(h(Palette, {}), env.root));
    await flush();
    await type(query);
  }
  const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };
  const key = async (k: string, shiftKey = false) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true })); }); };

  beforeEach(() => {
    seed();
    labRecall.value = true;
    apps.value = Object.entries(NAMES).map(([id, name]) => app(id, name));
    layout.value = { mode: 1, items: [v("t", "term")] };
  });

  describe("Half-remembered: Not it on the palette's typed rows", () => {
    it("Not it hides the row for this search, marks it, and names the clue the form will offer to loosen", async () => {
      await open(Q);
      expect(option("Bring back this layout: Terminal, Notes")).toBeDefined();
      await select("Bring back this layout: Browser, Notes");
      expect(offer()).toBeNull();
      const btn = must(env.root.querySelector<HTMLButtonElement>('.pal-detail [aria-label="Not it: Browser, Notes"]'), "Not it");
      await act(async () => { btn.click(); });
      expect(option("Bring back this layout: Browser, Notes")).toBeUndefined();
      expect(option("Bring back this layout: Terminal, Notes")).toBeDefined();
      expect(said()).toContain("Not it, noted. It is hidden for this search and will rank lower next time.");
      expect(Object.values(marks()).map((m) => m.n)).toEqual([1]);
      expect(must(offer(), "offer").textContent).toContain("Not that one? Make “yesterday” a maybe and 2 more layouts fit.");
      // Nothing was restored, and the palette is still open.
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);

      // The button only opens the form: the layout stays hidden there and the form offers the same loosening.
      await act(async () => { must(offer()?.querySelector<HTMLButtonElement>("button"), "open form").click(); });
      await flush();
      const form = must(env.root.querySelector<HTMLElement>(".rcl"), "clue form");
      const rows = [...form.querySelectorAll<HTMLElement>(".rcl-opt .a")].map((x) => x.textContent);
      expect(rows).toEqual(["Terminal, Notes"]);
      expect(must(form.querySelector(".rcl-notit"), "form offer").textContent).toContain("Not that one? Make “yesterday” a maybe and 2 more layouts fit.");
      expect(form.querySelector(".rcl-count")?.textContent).toContain("stay hidden here");
      // The clue changes only on the press there.
      await act(async () => { must(form.querySelector<HTMLButtonElement>(".rcl-notit button"), "Make it a maybe").click(); });
      expect([...form.querySelectorAll<HTMLElement>(".rcl-opt .a")].map((x) => x.textContent)).not.toContain("Browser, Notes");
      expect(form.querySelectorAll(".rcl-opt").length).toBe(3);
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("Delete at the end of the field says Not it; elsewhere in the field it edits as ever", async () => {
      await open(Q);
      await select("Bring back this layout: Terminal, Notes");
      field().setSelectionRange(0, 0);
      await key("Delete");
      expect(option("Bring back this layout: Terminal, Notes")).toBeDefined();
      expect(marks()).toEqual({});
      const end = field().value.length;
      field().setSelectionRange(end, end);
      // Shift+Delete is Forget, never Not it.
      await key("Delete", true);
      expect(marks()).toEqual({});
    });

    it("Delete at the end of the field hides it; the offer goes once the words change and comes back on a fresh open", async () => {
      await open(Q);
      await select("Bring back this layout: Terminal, Notes");
      const end = field().value.length;
      field().setSelectionRange(end, end);
      await key("Delete");
      expect(option("Bring back this layout: Terminal, Notes")).toBeUndefined();
      expect(Object.keys(marks())).toHaveLength(1);
      expect(offer()).not.toBeNull();
      await type(`${Q} x`);
      expect(offer()).toBeNull();
      // A fresh palette: nothing is hidden, but the mark stays, so it ranks lower.
      act(() => render(null, env.root));
      await open(Q);
      expect(option("Bring back this layout: Terminal, Notes")).toBeDefined();
      expect(offer()).toBeNull();
    });

    it("offers no Not it on other rows, and none with the lab off", async () => {
      await open(Q);
      await select("Layouts I had…");
      expect(env.root.querySelector('.pal-detail [aria-label^="Not it"]')).toBeNull();
      act(() => render(null, env.root));
      labRecall.value = false;
      await open(Q);
      expect(option("Bring back this layout")).toBeUndefined();
      expect(env.root.querySelector('[aria-label^="Not it"]')).toBeNull();
      expect(marks()).toEqual({});
    });
  });
});

describe("Palette · typed thing not it", () => {
  // Half-remembered, Not it on the palette's typed "Things I had" rows (labs.recall; command.html#recall: "Not it loosens
  // your weakest clue instead of starting over"). A selected "Open again" row has Not it in its detail, and Delete at the end
  // of the field does the same: the thing is hidden for this search, and (since round sixty-five) only a fingerprint mark is
  // kept on this device so it ranks lower next time (palette.recallThingNotItKept.ui.test.ts). A line then
  // names what the sketch will offer to loosen; its button only opens the sketch, which keeps the thing hidden and shows the
  // same offer. Nothing opens, and the clues change only on a press there.

  const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
  const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
  // Five tables, each left of a note.
  const FILES = ["budget-q3.csv", "budget-q3-final.csv", "budget-q2.csv", "pricing-q3.csv", "pricing-q3-draft.csv"];
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    FILES.forEach((file, k) => {
      const at = Date.now() - (6 - k) * 3_600_000;
      const l: ShellLayout = { mode: 2, items: [pane(`f${k}`, "dev.mini.files", { path: `/Users/me/${file}` }), pane(`n${k}`, "dev.mini.notes", { noteId: `n${k}` })] };
      const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
      r = noteRecall(r, e, at);
    });
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };
  const Q = "definitely the budget q3 table left of notes";
  const FINAL = "Open again: Files, budget-q3-final.csv";
  const PLAIN = "Open again: Files, budget-q3.csv";

  const option = (text: string) => [...env.root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].find((o) => o.textContent?.includes(text));
  const said = () => env.root.querySelector(".pal-recall-forgot")?.textContent ?? "";
  const offer = () => env.root.querySelector<HTMLElement>(".pal-recall-thing-notit-offer");
  const results = () => [...env.root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");
  async function type(query: string) {
    const el = field(); el.value = query;
    await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); });
    await flush();
  }
  async function open(query: string) {
    act(() => render(h(Palette, {}), env.root));
    await flush();
    await type(query);
  }
  const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };
  const key = async (k: string, shiftKey = false) => { await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true })); }); };
  const deleteAtEnd = async () => { const end = field().value.length; field().setSelectionRange(end, end); await key("Delete"); };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
    seed();
    labRecall.value = true;
    apps.value = Object.entries(NAMES).map(([id, name]) => app(id, name));
    layout.value = { mode: 1, items: [pane("t", "dev.mini.term")] };
  });

  describe("Half-remembered: Not it on the palette's typed Things I had rows", () => {
    it("Not it hides the thing for this search, keeps only a fingerprint mark, and names the word the sketch will offer to take out", async () => {
      await open(Q);
      expect(option(PLAIN)).toBeDefined();
      await select(FINAL);
      expect(offer()).toBeNull();
      const btn = must(env.root.querySelector<HTMLButtonElement>('.pal-detail [aria-label="Not it: Files, budget-q3-final.csv"]'), "Not it");
      expect(env.root.querySelector(".pal-detail .pal-recall-notit")?.textContent).toContain("Hides it for this search.");
      await act(async () => { btn.click(); });
      expect(option(FINAL)).toBeUndefined();
      expect(option(PLAIN)).toBeDefined();
      expect(said()).toContain("Not it, noted. It is hidden for this search and will rank lower next time.");
      // A thing keeps no layout mark; its own mark is a fingerprint, never the file name.
      expect(localStorage.getItem(NOT_IT_KEY)).toBeNull();
      const kept = localStorage.getItem(THING_NOT_IT_KEY) ?? "";
      expect(Object.keys(JSON.parse(kept))).toHaveLength(1);
      expect(kept).not.toContain("budget");
      expect(must(offer(), "offer").textContent).toContain("Not that one? Take “budget” out of the name and 2 more things fit.");
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);

      // The button only opens the sketch: the thing stays hidden there and the sketch offers the same word.
      await act(async () => { must(offer()?.querySelector<HTMLButtonElement>("button"), "open sketch").click(); });
      await flush();
      expect(results()).toEqual([PLAIN]);
      const line = must(env.root.querySelector<HTMLElement>(".rsk .rsk-notit"), "sketch offer");
      expect(line.textContent).toContain("Not that one? Take “budget” out of the name and 2 more things fit.");
      expect(env.root.querySelector(".rsk .rcl-count")?.textContent).toContain("stay hidden here");
      // The word comes out only on the press there; the hidden thing stays hidden.
      await act(async () => { must(line.querySelector<HTMLButtonElement>("button"), "Take that word out").click(); });
      expect(results().sort()).toEqual([PLAIN, "Open again: Files, pricing-q3-draft.csv", "Open again: Files, pricing-q3.csv"]);
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("Delete at the end of the field says Not it; elsewhere in the field it edits as ever", async () => {
      await open(Q);
      await select(PLAIN);
      field().setSelectionRange(0, 0);
      await key("Delete");
      expect(option(PLAIN)).toBeDefined();
      expect(offer()).toBeNull();
      // Shift+Delete is Forget, never Not it.
      const end = field().value.length;
      field().setSelectionRange(end, end);
      await act(async () => { field().dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", shiftKey: true, bubbles: true })); });
      expect(said()).not.toContain("Not it");
    });

    it("with every row said Not it, the rows go and the line names the weakest clue; new words or a fresh open show them again", async () => {
      await open(Q);
      await select(PLAIN);
      await deleteAtEnd();
      expect(option(PLAIN)).toBeUndefined();
      await select(FINAL);
      await deleteAtEnd();
      expect(option("Open again")).toBeUndefined();
      expect(must(offer(), "offer").textContent).toContain("Nothing left with every word. Take “budget” out of the name?");
      await act(async () => { must(offer()?.querySelector<HTMLButtonElement>("button"), "open sketch").click(); });
      await flush();
      expect(results()).toEqual([]);
      expect(env.root.querySelector(".rsk .rcl-empty")?.textContent).toContain("Nothing left with every word. Take “budget” out of the name?");
      act(() => render(null, env.root));
      await open(Q);
      expect(option(PLAIN)).toBeDefined();
      expect(option(FINAL)).toBeDefined();
      expect(offer()).toBeNull();
      // Hidden only under the words it was said under.
      await select(PLAIN);
      await deleteAtEnd();
      expect(offer()).not.toBeNull();
      await type(`${Q} x`);
      expect(offer()).toBeNull();
    });

    it("offers no thing Not it on other rows, and none with the lab off", async () => {
      await open(Q);
      await select("Layouts I had…");
      expect(env.root.querySelector('.pal-detail [aria-label^="Not it"]')).toBeNull();
      act(() => render(null, env.root));
      labRecall.value = false;
      await open(Q);
      expect(option("Open again")).toBeUndefined();
      expect(env.root.querySelector('[aria-label^="Not it"]')).toBeNull();
    });
  });
});

describe("Palette · typed undo", () => {
  // Half-remembered, Undo on the palette's typed rows (labs.recall; command.html#recall: "a wrong guess teaches Mini which
  // clue to relax"). Round sixty-seven gave the clue form and the sketch Undo right after a Not it or a Take back; the
  // palette's typed "Bring back this layout" and "Open again" rows had none. Now the line that says it was noted or taken
  // back has Undo while the palette stays open: after Not it the row shows again and its mark is as it was; after Take back
  // the mark is back. Only on the person's press; nothing opens, is restored, fetched or sent.

  const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal", "dev.mini.browser": "Browser" };
  const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
  // Three tables, each left of a note, and two layouts of other apps beside Notes; the newest last.
  const FILES = ["budget-q2.csv", "budget-q3.csv", "budget-q3-final.csv"];
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    const layouts: ShellLayout[] = [
      ...FILES.map((file, k): ShellLayout => ({ mode: 2, items: [pane(`f${k}`, "dev.mini.files", { path: `/Users/me/${file}` }), pane(`n${k}`, "dev.mini.notes", { noteId: `n${k}` })] })),
      { mode: 2, items: [pane("b", "dev.mini.browser"), pane("n9", "dev.mini.notes")] },
      { mode: 2, items: [pane("t", "dev.mini.term"), pane("n8", "dev.mini.notes")] },
    ];
    layouts.forEach((l, k) => {
      const at = Date.now() - (6 - k) * 3_600_000;
      const e = must(captureRecall(l, { maxCols: 3, now: at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: `rc${k}` }), "entry");
      r = noteRecall(r, e, at);
    });
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };
  const Q = "the budget table left of notes";

  const palRows = (prefix: string) => [...env.root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].filter((o) => o.textContent?.includes(prefix));
  const thingRows = () => palRows("Open again: ").map((o) => must(/Open again: (Files, [\w.-]+\.csv)/.exec(o.textContent ?? "")?.[1], "row label"));
  const option = (text: string) => [...env.root.querySelectorAll<HTMLElement>('.pal-list [role="option"]')].find((o) => o.textContent?.includes(text));
  const key = async (el: Element, k: string) => { await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); }); };
  const press = async (sel: string) => { await act(async () => { must(env.root.querySelector<HTMLButtonElement>(sel), sel).click(); }); };
  const thingMarks = () => JSON.parse(localStorage.getItem(THING_NOT_IT_KEY) ?? "{}") as Record<string, { n: number }>;
  const layoutMarks = () => JSON.parse(localStorage.getItem(NOT_IT_KEY) ?? "{}") as Record<string, { n: number }>;
  const reopen = async (query: string) => { act(() => render(null, env.root)); await open(query); };
  const select = async (text: string) => { await act(async () => { must(option(text), text).dispatchEvent(new MouseEvent("mousemove", { bubbles: true })); }); };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
    seed();
    labRecall.value = true;
    apps.value = Object.entries(NAMES).map(([id, name]) => app(id, name));
    layout.value = { mode: 1, items: [pane("t0", "dev.mini.term")] };
  });

  const said = () => env.root.querySelector(".pal-recall-notit-said")?.textContent ?? env.root.querySelector(".pal-recall-forgot")?.textContent ?? "";

  describe("Half-remembered: Undo on the palette's typed rows", () => {
    it("Undo right after Not it on an Open again row shows it again, first, with no mark kept", async () => {
      await open(Q);
      const before = thingRows();
      const top = must(before[0], "top row");
      await select(`Open again: ${top}`);
      await press(`.pal-detail [aria-label="Not it: ${top}"]`);
      expect(thingRows()).not.toContain(top);
      expect(Object.keys(thingMarks())).toHaveLength(1);
      expect(said()).toContain("Pressed it by mistake? Undo shows it again.");

      await press(`.pal-recall-notit-said [aria-label="Undo Not it: ${top}"]`);
      expect(thingRows()).toEqual(before);
      expect(thingMarks()).toEqual({});
      expect(localStorage.getItem(THING_NOT_IT_KEY)).toBeNull();
      expect(said()).toContain(`Undid Not it on ${top}. It shows here again.`);
      expect(env.root.querySelector('.pal-recall-forgot [aria-label^="Undo"]')).toBeNull();
      // Nothing is hidden now, so there is nothing to loosen.
      expect(env.root.querySelector(".pal-recall-thing-notit-offer")).toBeNull();
      expect(option(`Open again: ${top}`)?.textContent).not.toContain("You said Not it before.");
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("Delete at the end of the field says Not it on a layout row, and Undo sets its earlier mark back", async () => {
      await open("browser notes");
      await select("Bring back this layout: Browser, Notes");
      await press('.pal-detail [aria-label="Not it: Browser, Notes"]');
      expect(Object.values(layoutMarks())).toEqual([expect.objectContaining({ n: 1 })]);

      // A later search: said Not it again, by Delete, so the mark counts twice; Undo puts it back to once.
      await reopen("browser notes");
      await select("Bring back this layout: Browser, Notes");
      const end = field().value.length;
      field().setSelectionRange(end, end);
      await key(field(), "Delete");
      expect(option("Bring back this layout: Browser, Notes")).toBeUndefined();
      expect(Object.values(layoutMarks())).toEqual([expect.objectContaining({ n: 2 })]);
      await press('.pal-recall-notit-said [aria-label="Undo Not it: Browser, Notes"]');
      expect(Object.values(layoutMarks())).toEqual([expect.objectContaining({ n: 1 })]);
      const row = must(option("Bring back this layout: Browser, Notes"), "row shown again");
      expect(row.textContent).toContain("You said Not it before.");
      expect(said()).toContain("Undid Not it on Browser, Notes. It shows here again.");
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
    });

    it("Undo after Take back on a layout row puts the Not it back", async () => {
      await open("browser notes");
      await select("Bring back this layout: Browser, Notes");
      await press('.pal-detail [aria-label="Not it: Browser, Notes"]');
      const kept = layoutMarks();
      await reopen("browser notes");
      await select("Bring back this layout: Browser, Notes");
      await press('.pal-detail [aria-label="Take back Not it: Browser, Notes"]');
      expect(layoutMarks()).toEqual({});
      expect(said()).toContain("Undo puts your Not it back.");
      await press('.pal-recall-notit-said [aria-label="Undo take back: Browser, Notes"]');
      expect(layoutMarks()).toEqual(kept);
      expect(said()).toContain("Your Not it on Browser, Notes stands again.");
      expect(option("Bring back this layout: Browser, Notes")?.textContent).toContain("You said Not it before.");
    });

    it("Undo after Take back on an Open again row puts the Not it back", async () => {
      await open(Q);
      const top = must(thingRows()[0], "top row");
      await select(`Open again: ${top}`);
      await press(`.pal-detail [aria-label="Not it: ${top}"]`);
      const kept = thingMarks();
      await reopen(Q);
      await select(`Open again: ${top}`);
      await press(`.pal-detail [aria-label="Take back Not it: ${top}"]`);
      expect(thingMarks()).toEqual({});
      expect(thingRows()[0]).toBe(top);
      await press(`.pal-recall-notit-said [aria-label="Undo take back: ${top}"]`);
      expect(thingMarks()).toEqual(kept);
      expect(thingRows()[0]).not.toBe(top);
      expect(option(`Open again: ${top}`)?.textContent).toContain("You said Not it before.");
    });

    it("offers no Undo once the lab is off, and changes no mark", async () => {
      await open(Q);
      const top = must(thingRows()[0], "top row");
      await select(`Open again: ${top}`);
      await press(`.pal-detail [aria-label="Not it: ${top}"]`);
      const kept = thingMarks();
      act(() => { labRecall.value = false; });
      await flush();
      expect(env.root.querySelector('[aria-label^="Undo Not it"]')).toBeNull();
      expect(thingMarks()).toEqual(kept);
    });
  });
});

describe("Palette · typed word", () => {
  // Half-remembered, the palette's loosen row naming the word (labs.recall; command.html#recall): a typed search whose sure
  // name of several words leaves nothing ("definitely the budget pricing table left of notes") gets one row that names the
  // word the sketch will offer to take out, and the count it brings back. The row only opens the sketch; the word comes out
  // on the person's press there, the rest of the name stays sure, Put it back restores it, and nothing opens on its own.

  const NAMES: Record<string, string> = { "dev.mini.files": "Files", "dev.mini.notes": "Notes", "dev.mini.term": "Terminal" };
  const pane = (id: string, appId: string, params?: Record<string, unknown>): ViewItem => ({ id, appId, viewId: "main", slot: "pane", ...(params ? { params } : {}) });
  // Three tables, each left of a note: budget-q3.csv, budget-q2.csv and pricing-q3.csv.
  const seed = () => {
    let r: RecallRecord = emptyRecall;
    const ls: { l: ShellLayout; at: number; id: string }[] = [
      { l: { mode: 2, items: [pane("a", "dev.mini.files", { path: "/Users/me/budget-q3.csv" }), pane("m", "dev.mini.notes", { noteId: "n1" })] }, at: Date.now() - 5 * 3_600_000, id: "rc1" },
      { l: { mode: 2, items: [pane("b", "dev.mini.files", { path: "/Users/me/budget-q2.csv" }), pane("n", "dev.mini.notes", { noteId: "n2" })] }, at: Date.now() - 4 * 3_600_000, id: "rc2" },
      { l: { mode: 2, items: [pane("c", "dev.mini.files", { path: "/Users/me/pricing-q3.csv" }), pane("o", "dev.mini.notes", { noteId: "n3" })] }, at: Date.now() - 3 * 3_600_000, id: "rc3" },
    ];
    for (const x of ls) {
      const e = must(captureRecall(x.l, { maxCols: 3, now: x.at, where: { workspace: "" }, name: (i) => NAMES[i.appId] ?? i.appId, id: x.id }), "entry");
      r = noteRecall(r, e, x.at);
    }
    localStorage.setItem(RECALL_KEY, JSON.stringify(r));
  };

  const chips = (group: string) => [...env.root.querySelectorAll<HTMLButtonElement>(`[data-group="${group}"] .rcl-chip`)];
  const chip = (group: string, text: string) => must(chips(group).find((b) => b.textContent?.startsWith(text)), `chip ${text}`);
  const results = () => [...env.root.querySelectorAll<HTMLElement>(".rsk .rcl-opt")].map((o) => o.querySelector(".a")?.textContent ?? "");

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 9, 12, 0));
    apps.value = [app("dev.mini.files", "Files"), app("dev.mini.notes", "Notes"), app("dev.mini.term", "Terminal")];
    layout.value = { mode: 1, items: [{ id: "t", appId: "dev.mini.term", viewId: "main", slot: "pane" }] };
  });

  const nameField = () => must(env.root.querySelector<HTMLInputElement>("#rsk-name"), "name field");
  const Q = "definitely the budget pricing table left of notes";

  describe("Half-remembered: the palette's loosen row names the word", () => {
    it("shows no row with the lab off", async () => {
      seed();
      await open(Q);
      expect(option("every word")).toBeUndefined();
    });

    it("names the word the sketch will take out, and takes it out only on a press there, with Put it back", async () => {
      seed();
      labRecall.value = true;
      const before = layout.value;
      await open(Q);
      expect(option("Open again")).toBeUndefined();
      const row = must(option("Nothing has every word of “budget pricing” in its name"), "loosen row");
      expect(row.textContent).toContain("Without “pricing”, 2 things come back. Open the sketch to take that word out");
      await act(async () => { row.click(); });
      await flush();
      // The sketch opens on the same words, still sure, offering the same word; nothing is taken out yet.
      expect(nameField().value).toBe("budget pricing");
      expect(chip("rsk-sure", "“budget pricing” in its name").getAttribute("aria-pressed")).toBe("true");
      expect(results()).toEqual([]);
      const loosen = must(env.root.querySelector(".rsk .rcl-loosen"), "loosen line");
      expect(loosen.textContent).toContain("Take “pricing” out of the name?");
      expect(layout.value).toBe(before);
      await act(async () => { must(loosen.querySelector("button"), "loosen").click(); });
      expect(results().sort()).toEqual(["Open again: Files, budget-q2.csv", "Open again: Files, budget-q3.csv"]);
      expect(nameField().value).toBe("budget");
      expect(chip("rsk-sure", "“budget” in its name").getAttribute("aria-pressed")).toBe("true");
      expect(layout.value).toBe(before);
      expect(columns(layout.value).map((c) => c.appId)).toEqual(["dev.mini.term"]);
      const back = must(env.root.querySelector<HTMLButtonElement>(".rsk .rcl-loosened button"), "put back");
      await act(async () => { back.click(); });
      expect(results()).toEqual([]);
      expect(nameField().value).toBe("budget pricing");
    });

    it("keeps the earlier row when the name was a maybe", async () => {
      seed();
      labRecall.value = true;
      await open("the budget pricing table definitely right of notes");
      expect(option("every word")).toBeUndefined();
    });
  });
});
