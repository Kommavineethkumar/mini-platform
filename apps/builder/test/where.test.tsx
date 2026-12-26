// @vitest-environment happy-dom
// Show where it changed (Labs): what counts as changed between two versions, the chat's line, and the script in the frame.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildAppDoc } from "../src/core/preview";
import { draftOf } from "../src/core/blueprints";
import type { AppDraft, Draft, Turn } from "../src/core/types";
import { AppStage } from "../src/ui/PreviewPane";
import { bootWhere, diffMarks, type Mark, MAX_MARKS, parentPath, readMarks, readToured, whereOn, whereWords } from "../src/core/whereChanged";
import { Thread } from "../src/ui/Thread";

describe("Show where it changed", () => {
  it("is off unless the Builder setting says so", () => {
    expect(whereOn(undefined)).toBe(false);
    expect(whereOn({ labsWhereChanged: "yes" })).toBe(false);
    expect(whereOn({ labsWhereChanged: true })).toBe(true);
  });

  it("reads only well-formed messages from the frame", () => {
    expect(readMarks({ marks: "no" })).toBeNull();
    expect(readMarks({ marks: [["body > p", "P|hi"], ["", "x"], ["a", 3], "junk"] })).toEqual([["body > p", "P|hi"]]);
    expect(readMarks({ marks: Array.from({ length: MAX_MARKS + 10 }, (_, i) => [`p${i}`, "s"]) })).toHaveLength(MAX_MARKS);
    expect(readToured({ added: 1, changed: 0, removed: 2 })).toEqual({ added: 1, changed: 0, removed: 2 });
    expect(readToured({ added: -1, changed: 0, removed: 0 })).toBeNull();
    expect(readToured({ added: 1, changed: "2", removed: 0 })).toBeNull();
  });

  it("finds a part's parent by its path", () => {
    expect(parentPath("body > ul > li:nth-of-type(2)")).toBe("body > ul");
    expect(parentPath("body > ul")).toBeNull();
    expect(parentPath("#list > li")).toBe("#list");
    expect(parentPath("#list")).toBeNull();
  });

  it("counts a new card once, not once per line in it", () => {
    const before: Mark[] = [["body > ul", "UL"], ["body > ul > li", "LI|Milk"]];
    const now: Mark[] = [
      ["body > ul", "UL"], ["body > ul > li:nth-of-type(1)", "LI|Milk"],
      ["body > section", "SECTION|card"], ["body > section > h2", "H2|Totals"], ["body > section > p", "P|3 items"],
    ];
    expect(diffMarks(before, now)).toEqual({ added: ["body > section"], changed: [], removed: 0 });
  });

  it("does not call a part new because something above it pushed it down", () => {
    const before: Mark[] = [["body > p:nth-of-type(1)", "P|One"], ["body > p:nth-of-type(2)", "P|Two"]];
    const now: Mark[] = [["body > p:nth-of-type(1)", "P|Zero"], ["body > p:nth-of-type(2)", "P|One"], ["body > p:nth-of-type(3)", "P|Two"]];
    // "Zero" sits where "One" was: it is the one part that is different, and it stands at a place the version before had.
    expect(diffMarks(before, now)).toEqual({ added: [], changed: ["body > p:nth-of-type(1)"], removed: 0 });
  });

  it("calls a part at the same place with new words or a new look changed, and counts what went", () => {
    const before: Mark[] = [["#go", "BUTTON|Add|blue"], ["body > footer", "FOOTER"], ["body > footer > small", "SMALL|v1"]];
    const now: Mark[] = [["#go", "BUTTON|Add habit|green"]];
    expect(diffMarks(before, now)).toEqual({ added: [], changed: ["#go"], removed: 1 });
  });

  it("says nothing when nothing that shows changed", () => {
    const same: Mark[] = [["body > p", "P|Hi"]];
    const d = diffMarks(same, same);
    expect(whereWords({ added: d.added.length, changed: d.changed.length, removed: d.removed })).toBeNull();
  });

  it("puts the count in plain words", () => {
    expect(whereWords({ added: 1, changed: 0, removed: 0 })).toBe("1 new part in your app.");
    expect(whereWords({ added: 0, changed: 3, removed: 0 })).toBe("3 parts changed in your app.");
    expect(whereWords({ added: 2, changed: 1, removed: 0 })).toBe("2 new parts and 1 changed in your app.");
    expect(whereWords({ added: 0, changed: 0, removed: 1 })).toBe("1 part taken away in your app.");
    expect(whereWords({ added: 1, changed: 1, removed: 2 })).toBe("1 new part, 1 changed and 2 parts taken away in your app.");
  });

  it("puts the script in the preview only when asked, and never in the smoke run", () => {
    const html = "<!doctype html><html><body><p>Hi</p></body></html>";
    expect(buildAppDoc(html, { theme: "light" }, "c1")).not.toContain("data-mini-where");
    expect(buildAppDoc(html, { theme: "light", where: true }, "c1")).toContain("data-mini-where");
    expect(buildAppDoc(html, { theme: "light", where: true, smoke: "function(){}" }, "c1")).not.toContain("data-mini-where");
  });
});

describe("the walk inside the preview", () => {
  let rect: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers();
    rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => ({ left: 10, top: 40, width: 100, height: 20, right: 110, bottom: 60, x: 10, y: 40, toJSON: () => ({}) }) as DOMRect);
  });
  afterEach(() => {
    rect.mockRestore();
    vi.useRealTimers();
    document.body.innerHTML = "";
    for (const el of Array.from(document.querySelectorAll("[data-mini-where]"))) el.remove();
  });

  function boot(html: string, still = false) {
    document.body.innerHTML = html;
    const posted: Record<string, unknown>[] = [];
    const parent = { postMessage: (m: { payload: string }) => posted.push(JSON.parse(m.payload)) };
    const win = {
      document, parent, innerWidth: 800,
      matchMedia: () => ({ matches: still }),
      setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
      getComputedStyle: window.getComputedStyle.bind(window),
      addEventListener: window.addEventListener.bind(window),
    } as unknown as Window;
    bootWhere(win, { channel: "c1", max: MAX_MARKS, stops: 5 });
    const cmd = (type: string, body: object) =>
      window.dispatchEvent(new MessageEvent("message", { data: { mini_preview_cmd: 1, channel: "c1", type, ...body }, source: parent as unknown as Window }));
    return { posted, cmd };
  }
  const marksOf = (posted: Record<string, unknown>[]) => posted.find((m) => m.type === "marks")?.marks as Mark[] | undefined;

  it("notes the page's parts once it has settled", async () => {
    const { posted } = boot("<h1>Habits</h1><button id=\"go\">Add</button>");
    expect(marksOf(posted)).toBeUndefined();
    await vi.advanceTimersByTimeAsync(400);
    const marks = marksOf(posted);
    expect(marks?.map(([p]) => p)).toEqual(["body > h1", "#go"]);
  });

  it("walks Builder's pointer to what changed and reports the counts", async () => {
    const before = boot("<h1>Habits</h1><button id=\"go\">Add</button>");
    await vi.advanceTimersByTimeAsync(400);
    const old = marksOf(before.posted) ?? [];
    for (const el of Array.from(document.querySelectorAll("[data-mini-where]"))) el.remove();

    const now = boot("<h1>Habits</h1><button id=\"go\">Add habit</button><p>Nothing yet</p>");
    now.cmd("tour", { before: old });
    await vi.advanceTimersByTimeAsync(400);
    expect(now.posted.find((m) => m.type === "toured")).toEqual({ type: "toured", added: 1, changed: 1, removed: 0 });
    await vi.advanceTimersByTimeAsync(700);
    const labels = () => Array.from(document.querySelectorAll("[data-mini-where]")).filter((e) => !e.children.length).map((e) => e.textContent).filter((t) => t === "Changed" || t === "New");
    expect(document.body.textContent).not.toContain("Builder");
    expect(Array.from(document.querySelectorAll("[data-mini-where] span")).some((s) => s.textContent === "Builder")).toBe(true);
    expect(labels()).toContain("Changed");
    await vi.advanceTimersByTimeAsync(1300);
    expect(labels()).toEqual(["Changed", "New"]);
  });

  it("steps aside the moment the person moves the pointer", async () => {
    const before = boot("<p>One</p>");
    await vi.advanceTimersByTimeAsync(400);
    const old = marksOf(before.posted) ?? [];
    const now = boot("<p>One</p><p>Two</p>");
    now.cmd("tour", { before: old });
    await vi.advanceTimersByTimeAsync(1000);
    const layer = () => document.documentElement.querySelector(":scope > [data-mini-where]") as HTMLElement | null;
    expect(layer()?.style.opacity).toBe("1");
    const move = new PointerEvent("pointermove");
    Object.defineProperty(move, "isTrusted", { value: true });
    window.dispatchEvent(move);
    expect(layer()?.style.opacity).toBe("0");
    await vi.advanceTimersByTimeAsync(300);
    expect(layer()).toBeNull();
  });

  it("with reduced motion, rings the places together with no pointer travelling", async () => {
    const before = boot("<p>One</p>", true);
    await vi.advanceTimersByTimeAsync(400);
    const old = marksOf(before.posted) ?? [];
    const now = boot("<p>One</p><p>Two</p>", true);
    now.cmd("tour", { before: old });
    await vi.advanceTimersByTimeAsync(400);
    const spans = Array.from(document.querySelectorAll("[data-mini-where]")).map((e) => e.textContent);
    expect(spans).toContain("New");
    expect(spans).not.toContain("Builder");
  });

  it("ignores a walk asked for by anything but the parent on its own channel", async () => {
    const { posted } = boot("<p>One</p>");
    await vi.advanceTimersByTimeAsync(400);
    window.dispatchEvent(new MessageEvent("message", { data: { mini_preview_cmd: 1, channel: "c1", type: "tour", before: [] } }));
    expect(posted.some((m) => m.type === "toured")).toBe(false);
  });
});

describe("the line in the chat", () => {
  const turn = (id: string, sha: string, parent?: string): Turn => ({ id, ask: `Ask ${id}`, say: `Did ${id}`, sha, ...(parent ? { parent } : {}), status: "done", at: 0 } as unknown as Turn);
  const turns = [turn("t1", "a"), turn("t2", "b", "a")];
  let root: HTMLElement;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); });
  const lines = () => [...root.querySelectorAll(".bd-turn-where")];

  it("shows under the current change only, and Show me walks it again", () => {
    const onShow = vi.fn();
    act(() => { render(h(Thread, { turns, head: 1, onSend: vi.fn(), onStop: vi.fn(), where: { sha: "b", words: "1 new part in your app.", onShow } }), root); });
    expect(lines().map((l) => l.querySelector("span")?.textContent)).toEqual(["1 new part in your app."]);
    const show = [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Show me");
    act(() => { show?.click(); });
    expect(onShow).toHaveBeenCalledTimes(1);
  });

  it("is not shown for a change that is not the one on show", () => {
    act(() => { render(h(Thread, { turns, head: 0, onSend: vi.fn(), onStop: vi.fn(), where: { sha: "b", words: "1 new part in your app.", onShow: vi.fn() } }), root); });
    expect(lines()).toEqual([]);
  });
});

describe("the stage hands the version before to the walk", () => {
  let root: HTMLElement;
  beforeEach(() => { vi.useFakeTimers(); root = document.createElement("div"); document.body.append(root); });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.useRealTimers(); });

  const PAGE_A = "<!doctype html><html><body><p>One</p></body></html>";
  const PAGE_B = "<!doctype html><html><body><p>One</p><p>Two</p></body></html>";
  const appAt = (html: string, sha: string, parent?: string): AppDraft => ({
    html, header: { name: "Notes" } as AppDraft["header"],
    turns: [{ id: "a", at: 1, ask: "notes", sha: "sa", status: "done", fixes: 0, added: [] }, ...(parent ? [{ id: "b", at: 2, ask: "add two", sha, parent, status: "done" as const, fixes: 0, added: [] }] : [])],
    head: parent ? 1 : 0, snapshots: { sa: PAGE_A, ...(parent ? { [sha]: html } : {}) },
  });
  const frame = () => root.querySelector("iframe.bd-stage-frame") as HTMLIFrameElement;
  const channelOf = () => /"channel":"([^"]+)"/.exec(frame().getAttribute("srcdoc") ?? frame().srcdoc ?? "")?.[1] ?? "";
  const fromFrame = (data: object) => window.dispatchEvent(new MessageEvent("message", {
    data: { miniPreview: 1, channel: channelOf(), payload: JSON.stringify(data) }, source: frame().contentWindow, origin: "null",
  }));

  it("sends the walk with the parts of the version before once the new version has loaded, reports what it found, and walks again on Show me", async () => {
    const onToured = vi.fn();
    const base = draftOf("focus");
    const show = (app: AppDraft, tour?: { key: number; before: string }) => act(() => {
      render(h(AppStage, {
        draft: { ...base, app } as Draft, theme: "light", data: "empty", onData: vi.fn(), width: "wide", onWidth: vi.fn(),
        where: { ...(tour ? { tour } : {}), onToured },
      }), root);
    });
    show(appAt(PAGE_A, "sa"));
    await act(async () => { frame().dispatchEvent(new Event("load")); });
    const before: Mark[] = [["body > p", "P|One"]];
    await act(async () => { fromFrame({ type: "marks", marks: before }); });

    const sent = vi.spyOn(frame().contentWindow as Window, "postMessage");
    show(appAt(PAGE_B, "sb", "sa"), { key: 1, before: PAGE_A });
    // Nothing is sent to the old page: the walk waits for the new version to load.
    expect(sent.mock.calls.some(([m]) => (m as Record<string, unknown>).type === "tour")).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    await act(async () => { frame().dispatchEvent(new Event("load")); });
    const tour = sent.mock.calls.map(([m]) => m as Record<string, unknown>).find((m) => m.type === "tour");
    expect(tour?.before).toEqual(before);
    expect(sent.mock.calls.filter(([m]) => (m as Record<string, unknown>).type === "tour")).toHaveLength(1);

    await act(async () => { fromFrame({ type: "toured", added: 1, changed: 0, removed: 0 }); });
    expect(onToured).toHaveBeenCalledWith(1, { added: 1, changed: 0, removed: 0 });

    // Show me: the same version is on show, so the walk goes at once.
    const again = vi.spyOn(frame().contentWindow as Window, "postMessage");
    show(appAt(PAGE_B, "sb", "sa"), { key: 2, before: PAGE_A });
    expect(again.mock.calls.filter(([m]) => (m as Record<string, unknown>).type === "tour")).toHaveLength(1);
  });
});
