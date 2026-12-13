// @vitest-environment happy-dom
// AGT-74 · Research mode's cited report: a finished Research run's answer gets its sources as a numbered list, with Copy
// report and Save to Notes; any other run keeps the source chips.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Run } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { RunBody } from "../src/ui/parts";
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
  it("numbers each http(s) source once, in the order the run read them, with its site", () => {
    expect(citedSources(run().sources)).toEqual([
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
    expect(report.textContent).toContain("Cited · 2 sources");
    const items = [...report.querySelectorAll("ol li")];
    expect(items.map((li) => li.getAttribute("value"))).toEqual(["1", "2"]);
    expect(must(must(items[0]).querySelector("a")).getAttribute("href")).toBe("https://www.ons.gov.uk/survey");
    expect(root.querySelector("[aria-label=Sources].chips")).toBeNull();
    const save = must([...report.querySelectorAll("button")].find((b) => b.textContent === "Save to Notes"));
    await act(async () => { save.click(); await new Promise((r) => setTimeout(r, 0)); });
    // Nothing is saved from here: the sheet opens and the person presses Save there.
    expect((mini.invoke as unknown as { mock: { calls: unknown[][] } }).mock.calls.some((x) => x[0] === "notes.create.v1")).toBe(false);
    expect(views).toEqual([{ app: "dev.mini.notes", view: "capture", slot: "pane", params: {
      capture: { title: "Vendor consolidation", text: reportText("Most firms cut vendors by a third [1].", citedSources(run().sources)), app: "Agent", prefer: "page" },
      kinFrom: "conv_x",
    } }]);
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

  it("keeps the source chips for a run that was not Research", async () => {
    const { c } = await setup();
    await act(() => render(<RunBody run={run({ research: false })} c={c} />, root));
    expect(root.querySelector(".research-report")).toBeNull();
    expect(root.querySelector("[aria-label=Sources]")?.textContent).toContain("Sources · 4");
  });
});
