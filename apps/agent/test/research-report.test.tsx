// @vitest-environment happy-dom
// AGT-74 · Research mode's cited report: a finished Research run's answer gets its sources as a numbered list, with Copy
// report and Save to Notes; any other run keeps the source chips.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { extractSources, storable } from "../src/core/prompt";
import type { Run, Step } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { SAVE_SELECTION_MAX } from "../src/ui/notesFromChat";
import { RunBody } from "../src/ui/parts";
import { ResearchReport } from "../src/ui/ResearchReport";
import { citedSources, isResearchReport, reportText } from "../src/ui/researchCite";

type KvCapArg = { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } };

/** A stub Mini whose model answers only when `release()` is called. */
function stub() {
  const data = new Map<string, unknown>();
  const views: unknown[] = [];
  const gates: (() => void)[] = [];
  let streams = 0;
  const mini = {
    context: { workspace: "test" }, settings: {},
    on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: KvCapArg): Promise<unknown> => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "actions.invoke" && op === "skills") return { skills: [] };
      return { actions: [] };
    },
    capStream: async function* () {
      streams++;
      await new Promise<void>((r) => gates.push(r));
      yield { type: "text", text: "Done." };
      yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } };
    },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast: vi.fn(), toastError: vi.fn(), openView(v: unknown) { views.push(v); } },
    invoke: vi.fn(async (_action: string, _input: unknown, _o?: unknown): Promise<unknown> => ({ status: "ok", output: { id: "n1", note: {} } })),
  };
  return { mini, views, release: () => { for (const g of gates.splice(0)) g(); }, streams: () => streams };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
const releases: (() => void)[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const r of releases.splice(0)) r();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  releases.push(s.release);
  await c.load();
  return { c, ...s };
}

const must = <T,>(v: T | null | undefined): T => { if (v == null) throw new Error("missing"); return v; };

const run = (o: Partial<Run> = {}): Run => ({ id: "r_res", conversationId: "conv_x", title: "Vendor consolidation", prompt: "How are mid-size UK firms handling vendor consolidation?", status: "done", reason: "end_turn", startedAt: 1, endedAt: 2, mode: "ask", research: true, maxSteps: 50,
  steps: [], segments: [{ type: "text", text: "Most firms cut vendors by a third [1]." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], origin: "ui",
  sources: [{ url: "https://www.ons.gov.uk/survey", title: "ONS business survey" }, { url: "https://procurement.example/weekly" }, { url: "https://www.ons.gov.uk/survey", title: "again" }, { url: "javascript:alert(1)", title: "bad" }], ...o } as Run);

describe("the report's sources and text", () => {
  it("numbers each http(s) source once, in their recorded order, with its site", () => {
    expect(citedSources(run().sources)).toMatchObject([
      { n: 1, url: "https://www.ons.gov.uk/survey", title: "ONS business survey", host: "ons.gov.uk" },
      { n: 2, url: "https://procurement.example/weekly", title: "procurement.example", host: "procurement.example" },
    ]);
  });

  it("is a report only for a finished Research run with an answer and a source", () => {
    expect(isResearchReport(run(), "Answer")).toBe(true);
    expect(isResearchReport(run({ research: false }), "Answer")).toBe(false);
    expect(isResearchReport(run({ status: "running" }), "Answer")).toBe(false);
    expect(isResearchReport(run(), " ")).toBe(false);
    expect(isResearchReport(run({ sources: [{ url: "file:///x" }] }), "Answer")).toBe(false);
  });

  it("copies the answer, then Sources with one numbered line per page", () => {
    expect(reportText(" Answer. ", citedSources(run().sources))).toBe("Answer.\n\nSources\n[1] ONS business survey — https://www.ons.gov.uk/survey\n[2] https://procurement.example/weekly");
  });
});

describe("the cited report under the answer", () => {
  it("lists the sources numbered, in place of the chips, and opens Notes' Save to Notes sheet with the report, citing the chat", async () => {
    const { c, mini, views } = await setup();
    await act(() => render(<RunBody run={run()} c={c} />, root));
    const report = must(root.querySelector<HTMLElement>(".research-report"));
    expect(report.textContent).toContain("Report");
    expect(report.textContent).toContain("2 recorded sources");
    expect(report.textContent).not.toContain("Cited");
    expect(report.textContent).not.toContain("pages this run opened");
    const items = [...report.querySelectorAll("ol li")];
    expect(items.map((li) => li.getAttribute("value"))).toEqual(["1", "2"]);
    expect(must(must(items[0]).querySelector("a")).getAttribute("href")).toBe("https://www.ons.gov.uk/survey");
    expect(root.querySelector("[aria-label=Sources].chips")).toBeNull();
    const save = must([...report.querySelectorAll("button")].find((b) => b.textContent === "Save to Notes"));
    await act(async () => { save.click(); await new Promise((r) => setTimeout(r, 0)); });
    // Nothing is saved from here: the sheet opens and the person presses Save there.
    expect((mini.invoke as unknown as { mock: { calls: unknown[][] } }).mock.calls.some((x) => x[0] === "notes.create.v1")).toBe(false);
    expect(views).toEqual([{ app: "dev.mini.notes", view: "capture", slot: "pane", params: {
      capture: { title: "Vendor consolidation", text: "Most firms cut vendors by a third [1].\n\n## Sources\n\n1. [ONS business survey](https://www.ons.gov.uk/survey)\n2. [procurement.example](https://procurement.example/weekly)", app: "Agent", prefer: "page" },
      kinFrom: "conv_x",
    } }]);
  });

  it("keeps an oversized report selection in Agent until a shorter passage is chosen", async () => {
    const { c, mini, views } = await setup();
    const long = `${"a".repeat(SAVE_SELECTION_MAX)} tail`;
    const result = run({ segments: [{ type: "text", text: long }] });
    await act(() => render(<div data-item="report"><RunBody run={result} c={c} /></div>, root));
    const text = must(must(root.querySelector(".msg-agent p")).firstChild);
    const selected = must(document.getSelection());
    const save = must([...root.querySelectorAll<HTMLButtonElement>(".research-report button")]
      .find(button => button.textContent === "Save to Notes"));
    const select = (start: number, end: number) => {
      const range = document.createRange();
      range.setStart(text, start);
      range.setEnd(text, end);
      selected.removeAllRanges();
      selected.addRange(range);
    };
    try {
      select(0, long.length);
      expect(selected.toString()).toBe(long);
      await act(() => save.click());
      expect(views).toHaveLength(0);
      expect(mini.ui.toastError).toHaveBeenCalledExactlyOnceWith("Select a shorter passage to save to Notes.");
      expect(selected.toString()).toBe(long);

      select(SAVE_SELECTION_MAX + 1, long.length);
      await act(() => save.click());
      const list = "## Sources\n\n1. [ONS business survey](https://www.ons.gov.uk/survey)\n2. [procurement.example](https://procurement.example/weekly)";
      expect(views).toEqual([{ app: "dev.mini.notes", view: "capture", slot: "pane", params: {
        capture: { title: "Vendor consolidation", text: `${long}\n\n${list}`, selection: `> tail\n\n${list}`, quoted: true, app: "Agent", prefer: "clip" },
        kinFrom: "conv_x",
      } }]);
      expect(mini.invoke).not.toHaveBeenCalled();
    } finally { selected.removeAllRanges(); }
  });

  it("says so with the error toast when the sheet cannot be opened", async () => {
    const { c, mini } = await setup();
    mini.ui.openView = () => { throw new Error("not in Mini"); };
    await act(() => render(<RunBody run={run()} c={c} />, root));
    const save = [...root.querySelectorAll(".research-report button")].find((b) => b.textContent === "Save to Notes") as HTMLButtonElement;
    await act(async () => { save.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(mini.ui.toastError).toHaveBeenCalledWith("Notes could not be opened from here.");
  });

  it.each(["a newer copy", "closing the report"] as const)("retires a failed report copy after %s", async when => {
    const { c, mini } = await setup();
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const commandDescriptor = Object.getOwnPropertyDescriptor(document, "execCommand");
    let clipboard = "Previous clipboard";
    let reject!: (error: Error) => void;
    const first = new Promise<void>((_resolve, rejectFirst) => { reject = rejectFirst; });
    const writeText = vi.fn<(value: string) => Promise<void>>()
      .mockReturnValueOnce(first).mockImplementation(async value => { clipboard = value; });
    const fallback = vi.fn(() => {
      clipboard = document.querySelector<HTMLTextAreaElement>("textarea[readonly]")?.value ?? clipboard;
      return true;
    });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(document, "execCommand", { value: fallback, configurable: true });
    const old = run({ id: "old", segments: [{ type: "text", text: "Older report." }] });
    const next = run({ id: "next", segments: [{ type: "text", text: "Newer report." }] });
    const copies = () => [...root.querySelectorAll<HTMLButtonElement>(".research-report button")].filter(b => b.textContent === "Copy report");
    try {
      await act(() => render(<><RunBody run={old} c={c} /><RunBody run={next} c={c} /></>, root));
      await act(() => { must(copies()[0]).click(); });
      expect(writeText.mock.calls[0]?.[0]).toContain("Older report.");
      if (when === "a newer copy") {
        await act(async () => { must(copies()[1]).click(); });
        expect(clipboard).toContain("Newer report.");
      } else {
        await act(() => render(null, root));
      }
      await act(async () => { reject(new Error("Clipboard temporarily unavailable")); await first.catch(() => undefined); });
      expect(fallback).not.toHaveBeenCalled();
      expect(clipboard).toContain(when === "a newer copy" ? "Newer report." : "Previous clipboard");
      expect(mini.ui.toast).toHaveBeenCalledTimes(when === "a newer copy" ? 1 : 0);
      expect(mini.ui.toastError).not.toHaveBeenCalled();
    } finally {
      if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
      else Reflect.deleteProperty(navigator, "clipboard");
      if (commandDescriptor) Object.defineProperty(document, "execCommand", commandDescriptor);
      else Reflect.deleteProperty(document, "execCommand");
    }
  });

  it.each(["reply", "sources", "changed back", "unchanged"] as const)("binds the report clipboard fallback to the displayed payload (%s)", async update => {
    const { c, mini } = await setup();
    const clipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const commandDescriptor = Object.getOwnPropertyDescriptor(document, "execCommand");
    let clipboard = "Previous clipboard";
    let reject = () => {};
    const held = new Promise<void>((_resolve, fail) => { reject = () => fail(new Error("Clipboard temporarily unavailable")); });
    const settled = held.catch(() => {});
    const writeText = vi.fn<(value: string) => Promise<void>>()
      .mockReturnValueOnce(held).mockImplementation(async value => { clipboard = value; });
    const fallback = vi.fn(() => {
      clipboard = document.querySelector<HTMLTextAreaElement>("textarea[readonly]")?.value ?? clipboard;
      return true;
    });
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    Object.defineProperty(document, "execCommand", { value: fallback, configurable: true });
    const old = run({ id: "same", sources: [{ url: "https://old.example/summary", title: "Old source" }] });
    const next = { ...old, sources: update === "sources"
      ? [{ url: "https://new.example/summary", title: "Current source" }]
      : old.sources.map(source => ({ ...source })) };
    const first = "Original answer.";
    const changed = update === "reply" || update === "changed back" ? "Replacement answer." : first;
    const button = () => must([...root.querySelectorAll<HTMLButtonElement>(".research-report button")].find(b => b.textContent === "Copy report"));
    try {
      await act(() => render(<ResearchReport run={old} reply={first} c={c} />, root));
      const original = button();
      await act(() => original.click());
      expect(writeText).toHaveBeenCalledExactlyOnceWith(reportText(first, citedSources(old.sources)));
      await act(() => render(<ResearchReport run={next} reply={changed} c={c} />, root));
      if (update === "changed back") await act(() => render(<ResearchReport run={old} reply={first} c={c} />, root));
      expect(button()).toBe(original); // same report view; no unmount escape
      await act(async () => { reject(); await settled; });
      const unchanged = update === "unchanged";
      expect(fallback).toHaveBeenCalledTimes(unchanged ? 1 : 0);
      expect(mini.ui.toast).toHaveBeenCalledTimes(unchanged ? 1 : 0);
      expect(mini.ui.toastError).not.toHaveBeenCalled();
      expect(clipboard).toBe(unchanged ? reportText(first, citedSources(old.sources)) : "Previous clipboard");
      await act(async () => button().click());
      expect(clipboard).toBe(reportText(update === "changed back" ? first : changed, citedSources(next.sources)));
      await vi.waitFor(() => expect(mini.ui.toast).toHaveBeenCalledTimes(unchanged ? 2 : 1));
    } finally {
      reject();
      if (clipboardDescriptor) Object.defineProperty(navigator, "clipboard", clipboardDescriptor);
      else Reflect.deleteProperty(navigator, "clipboard");
      if (commandDescriptor) Object.defineProperty(document, "execCommand", commandDescriptor);
      else Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("keeps the source chips for a run that was not Research", async () => {
    const { c } = await setup();
    await act(() => render(<RunBody run={run({ research: false })} c={c} />, root));
    expect(root.querySelector(".research-report")).toBeNull();
    expect(root.querySelector("[aria-label=Sources]")?.textContent).toContain("Sources (2)");
  });
});

describe("saved page evidence in a research report", () => {
  const source = (name: string) => ({ url: `https://library.example/${name}`, title: name });
  const summary = source("summary"), linked = source("linked-index"), search = source("search-match");
  const partial = source("partial"), simulated = source("simulation"), failed = source("failed");
  const empty = source("no-text"), noReceipt = source("no-receipt"), unknown = source("unknown"), absent = source("child-url");
  const pages = [summary, linked, search, partial, simulated, failed, empty, noReceipt, unknown, absent];
  const pageOutput = { tabId: "fictional", url: summary.url, text: "Fictional stored page body.", links: [{ href: linked.url, text: "Index" }] };
  const browserRead = (page: ReturnType<typeof source>, patch: Partial<Step> = {}): Step => ({
    id: `step_${page.title}`, title: "Read the page", kind: "tool", action: "browser.read.v1", status: "ok",
    startedAt: 1, endedAt: 2, sources: [page], output: { tabId: "fictional", url: page.url, text: "Fictional stored page body." }, ...patch,
  });
  const saved = (patch: Partial<Run> = {}) => run({
    id: "r_saved_evidence",
    sources: pages,
    segments: [{ type: "text", text: "Fictional report [1]." }],
    steps: [
      browserRead(summary, { sources: extractSources("browser.read.v1", pageOutput), output: storable(pageOutput) }),
      browserRead(search, { action: "search.fixture.v1" }),
      browserRead(partial, { outputRef: "out:fixture", output: storable({ url: partial.url, text: ".".repeat(8_100) }) }),
      browserRead(simulated, { simulated: true }),
      browserRead(failed, { status: "error" }),
      browserRead(empty, { output: { tabId: "fictional", url: empty.url, text: "  " } }),
      browserRead(noReceipt, { endedAt: undefined }),
      browserRead(unknown, { output: { tabId: "fictional", url: unknown.url, text: "Incomplete fixture text.", settled: false } }),
      // The run's last listed URL may be inherited, with no corresponding recorded read on this run.
    ],
    ...patch,
  });
  const rows = () => [...root.querySelectorAll<HTMLLIElement>(".research-report-sources li")];
  // The index was only linked from the page that was read, so the report leaves it out.
  const listed = pages.filter((p) => p !== linked);
  const all = () => [...root.querySelectorAll("button")].find((b) => b.textContent === `Open all ${listed.length} sources`);

  it("labels only the exact stored page body without reopening any source or revealing its text", async () => {
    const { c, mini, views } = await setup();
    const request = vi.spyOn(mini, "cap");
    const read = vi.spyOn(mini.kv, "get");
    const set = vi.spyOn(mini.kv, "set");
    const runModel = vi.spyOn(mini, "capStream");
    await act(() => render(<ResearchReport run={saved()} reply="Fictional report [1]." c={c} />, root));
    expect(rows()).toHaveLength(5);
    await act(() => must(all()).click());
    expect(rows().map(row => must(row.querySelector("a")).getAttribute("href"))).toEqual(listed.map(p => p.url));
    expect(rows().map(row => row.value)).toEqual(listed.map((_, i) => i + 1));
    expect(rows().filter(row => row.textContent?.includes("Saved page text")).map(row => row.value)).toEqual([1]);
    expect(rows().filter(row => row.textContent?.includes("Page text not confirmed")).map(row => row.value)).toEqual([2, 4, 5, 6, 7, 8, 9]);
    // A long page whose step kept only its start was read: saying it is not confirmed was wrong, and so is saying all of it is saved.
    expect(rows()[2]?.textContent).toContain("Read, too long to save in full");
    const report = must(root.querySelector(".research-report"));
    expect(report.textContent).not.toContain("Fictional stored page body.");
    expect(report.textContent).not.toContain("pages this run opened");
    expect(report.textContent).toContain("does not verify the answer");

    expect(request).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
    expect(runModel).not.toHaveBeenCalled();
    expect(mini.invoke).not.toHaveBeenCalled();
    expect(views).toEqual([]);
  });

  it("does not keep a previous report's expanded rows or evidence on another run with the same links", async () => {
    const { c } = await setup();
    await act(() => render(<RunBody run={saved()} c={c} />, root));
    await act(() => must(all()).click());
    expect(rows()).toHaveLength(listed.length);
    await act(() => render(<RunBody run={saved({ id: "r_other", steps: [] })} c={c} />, root));
    expect(rows()).toHaveLength(5);
    expect(rows().every(row => row.textContent?.includes("Page text not confirmed"))).toBe(true);
    expect(rows().some(row => row.textContent?.includes("Saved page text"))).toBe(false);
  });

  it("copies and saves the same sources, numbered the same", async () => {
    const { c, mini, views } = await setup();
    const before = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    try {
      const expected = ["Fictional report [1].", "", "Sources", ...listed.map((page, i) => `[${i + 1}] ${page.title} — ${page.url}`)].join("\n");
      const saves = ["Fictional report [1].", "", "## Sources", "", ...listed.map((page, i) => `${i + 1}. [${page.title}](${page.url})`)].join("\n");
      await act(() => render(<RunBody run={saved()} c={c} />, root));
      const button = (label: string) => must([...root.querySelectorAll<HTMLButtonElement>(".research-report button")].find(b => b.textContent === label));
      await act(async () => button("Copy report").click());
      await vi.waitFor(() => expect(writeText).toHaveBeenCalledExactlyOnceWith(expected));
      await act(async () => button("Save to Notes").click());
      expect(views).toEqual([{ app: "dev.mini.notes", view: "capture", slot: "pane", params: {
        capture: { title: "Vendor consolidation", text: saves, app: "Agent", prefer: "page" },
        kinFrom: "conv_x",
      } }]);
      expect(mini.invoke).not.toHaveBeenCalled();
    } finally {
      if (before) Object.defineProperty(navigator, "clipboard", before);
      else Reflect.deleteProperty(navigator, "clipboard");
    }
  });
});
