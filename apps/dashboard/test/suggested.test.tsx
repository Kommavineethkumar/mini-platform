// @vitest-environment happy-dom
// AK10 in the Dashboard: the Suggested shelf draws the shell's cards (names and a reason, never data), takes away what is already
// here, draws nothing while locked or Presenting, and only ever sends messages: nothing is added by drawing.
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import type { AudienceContext, SuggestionCard } from "@mini/types";
import { redactWidgetOutput } from "@mini/types/redaction";

const aud: AudienceContext = {};
vi.mock("@mini/sdk", () => ({
  mini: {
    get audience() { return aud; },
    redactWidget: (d: unknown, p: string | undefined, surface = "dashboard") => redactWidgetOutput(d, p, { ...aud, surface: surface as never }),
    on: () => () => {},
  },
}));

const { parseCards, shelfCards } = await import("../src/core/suggested");
const { Suggested, cards, wireSuggestions, watchSuggestions } = await import("../src/ui/Suggested");
const { audience } = await import("../src/ui/Redacted");

const card = (over: Partial<SuggestionCard> = {}): SuggestionCard => ({ id: "app:dev.mini.notes/recent", source: "app", kind: "add", app: "dev.mini.notes", appName: "Notes", widget: "recent", widgetTitle: "Recent notes", reason: "Pinned notes at a glance", createdAt: 1, ...over });
const doc = (...refs: [string, string][]) => ({ v: 1, items: refs.map(([app, widget], i) => ({ id: `i${i}`, ref: { t: "app", app, widget }, size: "m" })), customs: [] }) as never;

const toBuild: SuggestionCard = {
  id: "usage:app:1x2y3z", source: "usage", kind: "build", app: "dev.mini.builder", appName: "Builder", reason: "You use these 3 actions often", createdAt: 1,
  steps: [{ appName: "Notes", actionTitle: "Search notes" }, { appName: "Schedule", actionTitle: "New event" }, { appName: "Timer", actionTitle: "Start timer" }],
};

describe("which cards the shelf shows", () => {
  it("reads the shell's message leniently and caps it at the daily six", () => {
    expect(parseCards("nope")).toEqual([]);
    expect(parseCards([{ id: 1 }, null, 5, { id: "x" }])).toEqual([]);
    expect(parseCards(Array.from({ length: 9 }, (_, i) => card({ id: `app:a${i}/w`, app: `a${i}` })))).toHaveLength(6);
  });
  it("takes away a widget that already has a tile, and keeps 'build' cards", () => {
    const list = [card(), card({ id: "usage:build:dev.mini.terminal", kind: "build", app: "dev.mini.terminal", appName: "Terminal", widget: undefined, widgetTitle: undefined, source: "usage" })];
    expect(shelfCards(list, doc(["dev.mini.notes", "recent"]), {}).map((c) => c.id)).toEqual(["usage:build:dev.mini.terminal"]);
    expect(shelfCards(list, doc(), {})).toHaveLength(2);
  });
  it("reads the actions of an app to build as titles only, and only on a 'build' card", () => {
    const steps = [{ appName: "Notes", actionTitle: "Search notes", app: "dev.mini.notes", count: 9 }, { appName: "Schedule" }, null, { appName: "Timer", actionTitle: "Start timer" }];
    expect(parseCards([{ ...toBuild, steps }])[0]?.steps).toEqual([{ appName: "Notes", actionTitle: "Search notes" }, { appName: "Timer", actionTitle: "Start timer" }]);
    expect(parseCards([{ ...card(), steps }])[0]).not.toHaveProperty("steps");
    expect(parseCards([{ ...toBuild, steps: "x" }])[0]).not.toHaveProperty("steps");
  });
  it("shows nothing while locked or Presenting", () => {
    expect(shelfCards([card()], doc(), { locked: true })).toEqual([]);
    expect(shelfCards([card()], doc(), { presenting: true })).toEqual([]);
  });
});

describe("the shelf", () => {
  const root = document.createElement("div");
  document.body.append(root);
  afterEach(() => { render(null, root); cards.value = []; audience.value = {}; });
  const sent: { type: string; payload: Record<string, unknown> }[] = [];
  let push: (v: unknown) => void = () => {};
  const bridge = { token: () => null, hostUrl: () => null, onToken: () => () => {}, onViewParams: () => () => {}, onSuggestions: (fn: (v: unknown) => void) => { push = fn; return () => {}; }, send: (type: string, payload: Record<string, unknown>) => { sent.push({ type, payload }); } };
  const store = { doc: { value: null } } as never;
  const draw = () => { wireSuggestions(bridge as never); push([card(), card({ id: "usage:build:dev.mini.terminal/x", kind: "build", source: "usage", app: "dev.mini.terminal", appName: "Terminal", action: "terminal.run.v1", actionTitle: "Run", widget: undefined, widgetTitle: undefined, reason: 'You use "Run" often' })]); render(<Suggested store={store} />, root); return root; };

  it("draws names and a reason, with Add and one More, and Build one for a usage card", () => {
    const r = draw();
    expect(r.querySelectorAll("[data-suggestion]")).toHaveLength(2);
    const text = r.textContent ?? "";
    expect(text).toContain("Add the Recent notes widget?");
    expect(text).toContain("Pinned notes at a glance");
    expect(text).toContain("Build a widget for this?");
    const labels = [...r.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(labels).toEqual(["Add", "More for Recent notes", "Build one", "More for Run"]);
  });
  it("sends the press to the shell and changes nothing itself", async () => {
    sent.length = 0;
    const r = draw();
    const btn = (t: string) => [...r.querySelectorAll("button")].find((b) => b.textContent === t) as HTMLButtonElement;
    const more = (i: number) => r.querySelectorAll<HTMLButtonElement>('button[aria-label^="More for"]')[i];
    // Each card has one More; its rows are what send. "Don't suggest…" shows how far it goes in place.
    const rows = () => [...document.querySelectorAll<HTMLButtonElement>("[role=menuitem]")];
    const rowText = () => rows().map((b) => b.querySelector(".t")?.firstChild?.textContent ?? b.textContent);
    const row = (t: string) => {
      const item = rows().find((b) => b.textContent?.startsWith(t));
      if (!item) throw new Error(`no menu row ${t}`);
      return item;
    };
    const pick = async (i: number, choice: string) => {
      await act(() => { more(i).click(); });
      await act(() => { row("Don't suggest…").click(); });
      await act(() => { row(choice).click(); });
      expect(rows()).toHaveLength(0); // a pick closes the menu
    };
    btn("Add").click();
    await act(() => { more(0).click(); });
    expect(more(0).getAttribute("aria-expanded")).toBe("true");
    expect(rowText()).toEqual(["Not now", "Don't suggest…"]);
    await act(() => { row("Not now").click(); });
    expect(rows()).toHaveLength(0);
    await act(() => { more(0).click(); });
    await act(() => { row("Don't suggest…").click(); });
    expect(rowText()).toEqual(["Not now", "This one", "From Notes"]);
    expect(sent.map((s) => s.payload.op)).toEqual(["add", "notNow"]); // opening the menu and its rows sends nothing
    await act(() => { row("From Notes").click(); });
    btn("Build one").click(); await pick(1, "From my usage"); await pick(0, "This one");
    expect(sent.map((s) => s.payload)).toEqual([
      { card: "app:dev.mini.notes/recent", op: "add" }, { card: "app:dev.mini.notes/recent", op: "notNow" }, { card: "app:dev.mini.notes/recent", op: "neverApp" },
      { card: "usage:build:dev.mini.terminal/x", op: "build" }, { card: "usage:build:dev.mini.terminal/x", op: "neverUsage" }, { card: "app:dev.mini.notes/recent", op: "neverThis" },
    ]);
    expect(sent.every((s) => s.type === "suggestion.act")).toBe(true);
    expect(r.querySelectorAll("[data-suggestion]")).toHaveLength(2); // the shell sends the new list
  });
  it("draws an app to build with its actions' titles, and 'Build one' is the same message as for a widget", () => {
    sent.length = 0;
    wireSuggestions(bridge as never);
    push([toBuild]);
    render(<Suggested store={store} />, root);
    const el = root.querySelector("[data-suggestion]") ?? root;
    expect(el.getAttribute("aria-label")).toBe("Suggested: a small app for this, Builder");
    expect(el.textContent).toContain("Build a small app for this?");
    expect(el.textContent).toContain("Search notes · New event · Start timer");
    expect(el.textContent).toContain("You use these 3 actions often");
    expect([...el.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Build one", "More for a small app"]);
    (el.querySelector("button") as HTMLButtonElement).click();
    expect(sent).toEqual([{ type: "suggestion.act", payload: { card: "usage:app:1x2y3z", op: "build" } }]);
  });
  it("is empty (no heading either) while Presenting", () => {
    const r = draw();
    audience.value = { presenting: true };
    render(<Suggested store={store} />, root);
    expect(r.textContent).toBe("");
  });
  it("tells the shell when it is on screen", () => {
    sent.length = 0;
    watchSuggestions(bridge as never, true);
    expect(sent).toEqual([{ type: "suggestions.watch", payload: { visible: true } }]);
  });
});
