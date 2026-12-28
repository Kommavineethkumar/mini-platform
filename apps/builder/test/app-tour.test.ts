// @vitest-environment happy-dom
// The tour of a made app for someone new to it (core/app/tour.ts, docs/design/builder-tour.md): the steps an app works out for itself
// and the ones its maker writes, shown over the page with the parts this person has, once, and again when they ask.
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commit, withApp } from "../src/core/app/history";
import { reviveTour, samePart, stillWritten, TOUR_FILE, TOUR_KEY, TOUR_LIMITS, TOUR_NAME, type Tour, tourAboutOf, tourKit, type TourConfig, tourSteps, tourWay, type TourStep } from "../src/core/app/tour";
import { TOUR_LANGUAGES, tourWords } from "../src/core/app/tourWords";
import { WORD_LANGUAGES } from "../src/core/app/words";
import { draftOf } from "../src/core/blueprints";
import { type KvAll, parcelOf, takeApp } from "../src/core/carry";
import { revive } from "../src/core/edit";
import { installPackage } from "../src/core/package";
import type { Heard } from "../src/core/installedRuntime";
import { partWords } from "../src/core/pointAt";
import { buildAppDoc } from "../src/core/preview";
import { builderSourceJson, parseBuilderSource } from "../src/core/sourceParcel";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const LEADS = `<div class="page"><h1>Leads</h1>
  <div class="view-tabs"><button role="tab" aria-selected="true">Board</button><button role="tab" aria-selected="false">People</button></div>
  <button class="button primary" id="add">+ New lead</button><input type="search" aria-label="Search leads">
  <div data-id="1" class="item"><h3>Acme</h3><button>Open Acme</button></div></div>`;
const about = { name: "Leads", about: "Keep track of who might buy.", many: "leads" };
const wins: Window[] = [];
afterEach(() => { for (const w of wins.splice(0)) void w.happyDOM.close(); });

/** A page with room for its parts: happy-dom lays nothing out, so what isn't hidden is given a size. */
function page(body: string): Window {
  const win = new Window({ width: 1000, height: 700 } as never);
  wins.push(win);
  win.document.body.innerHTML = body;
  const proto = win.HTMLElement.prototype as unknown as { getBoundingClientRect(): object; checkVisibility?: unknown };
  proto.checkVisibility = undefined;
  proto.getBoundingClientRect = function (this: Element) {
    const off = this.closest("[hidden],[data-mini-off]");
    return { left: 10, top: 10, right: off ? 10 : 110, bottom: off ? 10 : 40, width: off ? 0 : 100, height: off ? 0 : 30 };
  };
  return win;
}
/** As in the file beside the page: nothing outside its own body. */
const kit = (win: Window, cfg: Partial<TourConfig> = {}) =>
  (new Function(`return (${tourKit.toString()})`)() as typeof tourKit)(win as never, partWords, { ...about, steps: [], ...cfg });
const root = (win: Window) => win.document.querySelector("mini-tour")?.shadowRoot;
const card = (win: Window) => {
  const c = root(win)?.querySelector(".card") as unknown as HTMLElement | null | undefined;
  return c && !c.hidden ? { title: c.querySelector("h2")?.textContent, text: c.querySelector("#p")?.textContent, count: c.querySelector(".count")?.textContent, buttons: [...c.querySelectorAll("button")].filter((b) => !b.hidden).map((b) => b.textContent) } : undefined;
};
const press = (win: Window, words: string) => { ([...root(win)?.querySelectorAll("button") ?? []].find((b) => b.textContent === words) as unknown as HTMLElement | undefined)?.click(); };
const wait = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const until = async <T>(what: string, get: () => T): Promise<NonNullable<T>> => {
  for (let i = 0; i < 200; i++) { const v = get(); if (v) return v as NonNullable<T>; await wait(10); }
  throw new Error(`Timed out waiting for ${what}`);
};
const STEPS: TourStep[] = [
  { title: "Hello", text: "One place for leads." },
  { title: "Add one", text: "Here.", at: { kind: "button", words: "+ New lead" } },
  { title: "Find one", text: "There.", at: { kind: "field", words: "Search leads" } },
];

describe("a stored tour", () => {
  it("keeps what a maker wrote, on one line and at a fair length, and nothing else", () => {
    expect(reviveTour({ steps: [{ title: " Add\none ", text: "x".repeat(900), at: { kind: "button", words: "Add", tab: "Board", evil: 1 } }, { title: "", text: "" }, 7, { text: "Only words", at: { kind: "script", words: "x" } }] }))
      .toEqual({ steps: [{ title: "Add one", text: "x".repeat(TOUR_LIMITS.text), at: { kind: "button", words: "Add", tab: "Board" } }, { title: "", text: "Only words" }] });
    expect(tourSteps(Array.from({ length: 20 }, () => ({ title: "a" })))).toHaveLength(TOUR_LIMITS.steps);
    for (const none of [undefined, null, "x", {}, { steps: [] }, { off: "yes" }]) expect(reviveTour(none)).toBeUndefined();
    expect(reviveTour({ off: true })).toEqual({ off: true, steps: [] });
  });
  it("knows a part by its words, whatever number is in them, and when the app no longer has it", () => {
    expect(samePart({ kind: "tab", words: "Open (3)" }, { kind: "tab", words: "Open (12)" })).toBe(true);
    expect(samePart({ kind: "tab", words: "Open" }, { kind: "button", words: "Open" })).toBe(false);
    expect(stillWritten("<button><b>New</b> lead</button>", { kind: "button", words: "New lead" })).toBe(true);
    expect(stillWritten("<h2>R&amp;D leads</h2>", { kind: "heading", words: "R&D leads" })).toBe(true);
    expect(stillWritten("<h2>Open (${n})</h2>", { kind: "heading", words: "Open (3)" })).toBe(true);
    expect(stillWritten("<button>New deal</button>", { kind: "button", words: "New lead" })).toBe(false);
  });
});

describe("the steps an app works out for itself", () => {
  it("say what it is for, then point at what every app of its kind has, and never at a record", () => {
    const k = kit(page(LEADS));
    expect(k.suggest().map((s) => [s.title, s.at?.words])).toEqual([["Welcome to Leads", undefined], ["Its screens", "Board"], ["New lead", "+ New lead"], ["Find something", "Search leads"], ["Leads", "Leads"]]);
    expect(k.suggest()[1]?.text).toBe("Change between “Board” and “People” here.");
    expect(k.parts().map((p) => p.words)).not.toContain("Open Acme");
    expect(k.parts().find((p) => p.kind === "button")).toEqual({ kind: "button", words: "+ New lead", tab: "Board" });
  });
  it("leave out what this person can't press or see", () => {
    const win = page(LEADS.replace('id="add"', "data-mini-off").replace('type="search"', 'type="search" disabled'));
    expect(kit(win).suggest().map((s) => s.title)).toEqual(["Welcome to Leads", "Its screens", "Leads"]);
  });
  it("are in the app's own language, and find its parts by it", async () => {
    const own = tourWords("de") ?? undefined, win = page(`<h1>Kunden</h1><button role="tab" aria-selected="true">Tafel</button><button role="tab">Personen</button>
      <button>Erneuern und mehr</button><button>Kunde hinzufügen</button><input aria-label="Kunden suchen"><input aria-label="Suchen: Kunden">`);
    const k = kit(win, { name: "Kunden", about: "Wer kaufen könnte.", many: "kunden", own });
    expect(k.suggest().map((s) => `${s.title}: ${s.text}`)).toEqual(["Willkommen bei Kunden: Wer kaufen könnte.", "Die Ansichten: Hier wechseln Sie zwischen “Tafel” und “Personen”.",
      "Kunde hinzufügen: Hier geht es los, wenn Sie etwas hinzufügen möchten.", "Etwas finden: Ein paar Buchstaben genügen, um nur Passendes zu sehen.", "Kunden: Hier finden Sie: Kunden."]);
    k.run({ asked: true, end: () => {} });
    expect(card(win)).toMatchObject({ count: "1 von 5", buttons: ["Überspringen", "Weiter"] });
    press(win, "Überspringen");
    expect(root(win)?.querySelector(".note")?.textContent).toContain("Zum erneuten Ansehen");
  });
  it("have words in every language Mini has words for, with the same places in them", () => {
    expect([...TOUR_LANGUAGES].sort()).toEqual([...WORD_LANGUAGES].sort());
    const places = (w: string) => (w.match(/\{\d\}/g) ?? []).sort().join();
    for (const code of TOUR_LANGUAGES) {
      const w = tourWords(code);
      expect(w?.add.length && w.find.length, code).toBeTruthy();
      for (const [en, said] of Object.entries(w?.said ?? {})) { expect(said, `${code}: ${en}`).not.toBe(""); expect(places(said), `${code}: ${en}`).toBe(places(en)); }
    }
    expect(tourWords("en")).toBeNull();
  });
  it("are none for a page with nothing to say", () => {
    expect(kit(page("<main><p>Hi</p></main>"), { about: "" }).suggest()).toEqual([]);
  });
});

describe("the tour on the page", () => {
  it("goes through the steps, counts them, and ends with how to see it again", async () => {
    const win = page(LEADS), end = vi.fn();
    kit(win, { steps: STEPS }).run({ asked: false, end });
    expect(card(win)).toEqual({ title: "Hello", text: "One place for leads.", count: "1 of 3", buttons: ["Skip", "Next"] });
    expect((root(win)?.querySelector(".ring") as { hidden?: boolean } | null | undefined)?.hidden).toBe(true);
    press(win, "Next");
    await until("the second", () => card(win)?.title === "Add one");
    expect(card(win)?.buttons).toEqual(["Skip", "Back", "Next"]);
    expect((root(win)?.querySelector(".ring") as { hidden?: boolean } | null | undefined)?.hidden).toBe(false);
    press(win, "Next");
    await until("the last", () => card(win)?.count === "3 of 3");
    expect(card(win)?.buttons).toEqual(["Back", "Got it"]);
    expect(root(win)?.querySelector(".again")?.textContent).toContain("Show me around");
    press(win, "Got it");
    expect(end).toHaveBeenCalledOnce();
    expect(win.document.querySelector("mini-tour")).toBeNull();
  });
  it("leaves out steps about parts this person doesn't have, in the count too", async () => {
    const win = page(LEADS.replace('id="add"', "data-mini-off"));
    kit(win, { steps: STEPS }).run({ asked: false, end: () => {} });
    expect(card(win)?.count).toBe("1 of 2");
    press(win, "Next");
    await until("the search", () => card(win)?.title === "Find one");
  });
  it("shows nothing to someone who has none of the parts, and says so only when they asked", () => {
    const steps = STEPS.slice(1), empty = "<main><h1>Leads</h1></main>";
    for (const asked of [false, true]) {
      const win = page(empty), end = vi.fn();
      kit(win, { steps }).run({ asked, end });
      expect(end).toHaveBeenCalledOnce();
      expect(card(win)).toBeUndefined();
      expect(root(win)?.querySelector(".note")?.textContent ?? "").toBe(asked ? "There is nothing to point at on this screen." : "");
    }
  });
  it("opens the screen a part is on, and goes back to the first at the end", async () => {
    const win = page(LEADS), [board, people] = [...win.document.querySelectorAll("[role=tab]")] as unknown as HTMLElement[];
    const open = (to: HTMLElement | undefined) => {
      for (const t of [board, people]) t?.setAttribute("aria-selected", String(t === to));
      win.document.querySelector("#invite")?.remove();
      if (to === people) win.document.querySelector(".page")?.insertAdjacentHTML("beforeend", '<button id="invite">Invite someone</button>');
    };
    for (const t of [board, people]) t?.addEventListener("click", () => open(t));
    kit(win, { steps: [STEPS[0]!, { title: "Invite", text: "Here.", at: { kind: "button", words: "Invite someone", tab: "People" } }] }).run({ asked: false, end: () => {} });
    expect(card(win)?.count).toBe("1 of 2");
    press(win, "Next");
    await until("the other screen", () => card(win)?.title === "Invite");
    expect(people?.getAttribute("aria-selected")).toBe("true");
    press(win, "Got it");
    expect(board?.getAttribute("aria-selected")).toBe("true");
  });
  it("is skipped by the button and by Escape, and says where to find it", () => {
    for (const how of ["Skip", "Escape"]) {
      const win = page(LEADS), end = vi.fn();
      kit(win, { steps: STEPS }).run({ asked: false, end });
      if (how === "Skip") press(win, "Skip");
      else win.document.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      expect(end).toHaveBeenCalledOnce();
      expect(root(win)?.querySelector(".note")?.textContent).toBe("To see this again, open the Command bar and type “Show me around”.");
    }
  });
  it("makes room when the app says something with an Undo in the same place", async () => {
    const win = page(LEADS);
    kit(win, { steps: STEPS }).run({ asked: false, end: () => {} });
    press(win, "Skip");
    win.document.body.insertAdjacentHTML("beforeend", '<div class="toast"></div>');
    expect(root(win)?.querySelector(".note")?.textContent).toMatch(/Show me around/);
    win.document.querySelector(".toast")?.setAttribute("data-open", "");
    await until("the note to go", () => !win.document.querySelector("mini-tour"));
  });
  it("goes on to the next step when the app takes the part away, and waits behind the app's own window", async () => {
    const win = page(LEADS);
    kit(win, { steps: STEPS }).run({ asked: false, end: () => {} });
    press(win, "Next");
    await until("the button", () => card(win)?.title === "Add one");
    const dialog = win.document.createElement("div");
    dialog.setAttribute("aria-modal", "true");
    win.document.body.append(dialog);
    await until("it to wait", () => !card(win));
    dialog.remove();
    await until("it again", () => card(win));
    win.document.querySelector("#add")?.remove();
    await until("the next", () => card(win)?.title === "Find one");
  });
  it("waits until they have said whether to open the records a teammate shares", async () => {
    const win = page(`<section data-mini-team-bar><button data-key="Open the shared records">Open</button></section>${LEADS}`), bar = win.document.querySelector("[data-mini-team-bar]");
    kit(win, { steps: STEPS.slice(1) }).run({ asked: false, end: () => {} });
    expect(card(win)).toBeUndefined();
    // They may only look at those: the button for more goes, and its step with it.
    win.document.querySelector("#add")?.setAttribute("data-mini-off", "");
    bar?.replaceChildren();
    await until("the tour", () => card(win)?.title === "Find one");
    expect(card(win)?.count).toBe("");
    // It goes by what the button that Mini draws there is called in every language.
    const line = readFileSync("../../sdk/js/src/teamBar.ts", "utf8");
    expect(line).toContain('openThem = { label: say("Open the shared records"), key: "Open the shared records" }');
    expect(line.match(/\.\.\.openThem, primary: true/g)).toHaveLength(2);
    // Whoever asks for it has it at once.
    const other = page(`<section data-mini-team-bar><button data-key="Open the shared records">Open</button></section>${LEADS}`);
    kit(other, { steps: STEPS }).run({ asked: true, end: () => {} });
    expect(card(other)?.title).toBe("Hello");
  });
  it("shows words as words", () => {
    const win = page(LEADS);
    kit(win, { steps: [{ title: "<img src=x>", text: "<b>b</b>" }] }).run({ asked: true, end: () => {} });
    expect(card(win)?.title).toBe("<img src=x>");
    expect(root(win)?.querySelector(".card img, .card b")).toBeNull();
  });
});

describe("when it is time", () => {
  const cfg = { file: TOUR_FILE, name: TOUR_NAME, key: TOUR_KEY, kept: true };
  function app(kept: Record<string, unknown>, over: Partial<typeof cfg> = {}) {
    const win = page(LEADS), ran: boolean[] = [];
    (win as unknown as Record<string, unknown>)[TOUR_NAME] = { run: (o: { asked: boolean; end(): void }) => { ran.push(o.asked); o.end(); } };
    const cap = async (op: string, a: Record<string, unknown>) => {
      if (op === "get") return { value: kept[String(a.key)] ?? null };
      if (op === "set") { kept[String(a.key)] = a.value; return {}; }
      return { entries: Object.keys(kept).filter((k) => k.startsWith(String(a.prefix))).slice(0, Number(a.limit)) };
    };
    const heard: Heard = { init: [], command: [] };
    (new Function(`return (${tourWay.toString()})`)() as typeof tourWay)(win as never, { ...cfg, ...over }, cap, heard);
    const hear = async (type: string, m: Record<string, unknown>) => { for (const fn of heard[type] ?? []) fn(m); await wait(650); };
    return { ran, open: (params: Record<string, unknown> = {}, view: Record<string, unknown> = { newcomer: true }) => hear("init", { view: { params, ...view } }), told: (args: unknown) => hear("command", { name: "view.params", args }) };
  }
  it("comes once to someone new, and not to someone who has used the app", async () => {
    const kept: Record<string, unknown> = {}, a = app(kept);
    await a.open();
    expect([a.ran, kept[TOUR_KEY]]).toEqual([[false], "seen"]);
    await a.open();
    const used = app({ "ls:app": "x" });
    await used.open();
    expect([a.ran.length, used.ran.length]).toEqual([1, 0]);
  });
  it("comes whenever they ask", async () => {
    const a = app({ [TOUR_KEY]: "seen", "ls:app": "x" });
    await a.open({ tour: Date.now() }, {});
    await a.told({ tour: Date.now() });
    expect(a.ran).toEqual([true, true]);
    // An old press asks nothing, and neither does a page that took another's place.
    await a.told({ tour: Date.now() - 600_000 });
    await a.open({ tour: Date.now() - 600_000 }, {});
    const moved = app({});
    await moved.open({}, { newcomer: true, resume: true });
    expect([a.ran.length, moved.ran.length]).toEqual([2, 0]);
  });
  it("waits for the next time when they came for one record", async () => {
    const kept: Record<string, unknown> = {}, a = app(kept);
    await a.open({ table: "leads", record: "1" });
    expect([a.ran.length, kept[TOUR_KEY]]).toEqual([0, "later"]);
    kept["ls:app"] = "x";
    await a.open();
    expect([a.ran.length, kept[TOUR_KEY]]).toEqual([1, "seen"]);
  });
  it("keeps nothing for an app that may not", async () => {
    const kept: Record<string, unknown> = {}, a = app(kept, { kept: false });
    await a.open();
    expect([a.ran.length, Object.keys(kept)]).toEqual([1, []]);
  });
});

async function made(tour?: Tour): Promise<Draft & { projectId: string }> {
  const html = `<!doctype html><html lang="en"><head><title>Leads</title></head><body>${LEADS}<script>localStorage.setItem("a", "b");</script></body></html>`;
  const app = await commit(undefined, { html, header: { name: "Leads", description: "Keep track of who might buy.", icon: "check", permissions: [] }, ask: "Leads", status: "done", at: 1 });
  return { ...withApp(draftOf("focus"), app), name: "Leads", projectId: "p1", ...(tour ? { tour } : {}) };
}
const TOUR: Tour = { steps: STEPS };

describe("a made app", () => {
  it("has the tour in a file beside its page, with what it says of itself", async () => {
    const files = unzipStored(installPackage(await made()));
    expect(files["ui/tour.js"]).toContain('"about":"Keep track of who might buy."');
    expect(files["ui/index.html"]).toContain('"file":"tour.js"');
    expect(unzipStored(installPackage(await made(TOUR)))["ui/tour.js"]).toContain('"One place for leads."');
    // What a file says runs as it is: nothing in a step may end it.
    expect(() => new Function(files["ui/tour.js"] ?? "")).not.toThrow();
  });
  it("speaks the language of the app's page", async () => {
    const d = await made();
    if (d.app) d.app.html = d.app.html.replace(/<html[^>]*>/, "").replace(/^/, '<html lang="de">');
    expect(tourAboutOf(d, d.app?.html ?? "").own?.said.Next).toBe("Weiter");
  });
  it("has none when its maker turned it off", async () => {
    const files = unzipStored(installPackage(await made({ off: true, steps: STEPS })));
    expect(files["ui/tour.js"]).toBeUndefined();
    expect(files["ui/index.html"]).not.toContain("tour.js");
  });
  it("keeps it when it is saved, copied and customised", async () => {
    const d = await made(TOUR);
    expect(revive(JSON.parse(JSON.stringify(d)), "focus").tour).toEqual(TOUR);
    expect(parseBuilderSource(JSON.parse(builderSourceJson(d, d.app!, d.app?.html ?? "") ?? "{}"))?.tour).toEqual(TOUR);
    expect(tourAboutOf(d, d.app?.html ?? "")).toEqual({ name: "Leads", about: "Keep track of who might buy." });
    // To another workspace, as an app of its own (core/carry.ts).
    const p = await parcelOf(d), kept = new Map<string, unknown>();
    const kv: KvAll = { get: async (k) => structuredClone(kept.get(k) ?? null), set: async (k, v) => { kept.set(k, structuredClone(v)); }, setAll: async (all) => { for (const [k, v] of Object.entries(all)) kept.set(k, structuredClone(v)); } };
    const out = await takeApp(kv, { from: { workspace: "personal", app: "p1", number: 1, version: p?.version }, name: "Leads", header: p?.header, html: p?.html, tour: p?.tour });
    expect(revive(kept.get(`project:${out.project}`), "focus").tour).toEqual(TOUR);
  });
  it("shows the maker's steps in Builder only when asked for", async () => {
    const d = await made(), html = d.app?.html ?? "";
    expect(buildAppDoc(html, { theme: "light" })).not.toContain("tour-show");
    expect(buildAppDoc(html, { theme: "light", tour: { ...about, steps: [] } }, "c")).toContain("tour-show");
  });
});
