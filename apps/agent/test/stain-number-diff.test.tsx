// @vitest-environment happy-dom
// Round two hundred and twenty-one: the Agent's request card shows its diff (`DiffView`) with every card or routing number the
// shared rule finds masked in place, in the lines, the file's name and path, their titles and accessible names, and what Copy
// copies, with the lab off as on; the rows, their line numbers and their alignment stay as they are, and the diff the call
// writes is unchanged. A diff not asked to mask (the Inspector, Replay) is shown as it was.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { digitsMasked } from "../src/core/stain-number";
import type { Run, Step, StepDiff } from "../src/core/types";
import { RequestCard } from "../src/ui/AskCard";
import { Controller } from "../src/ui/controller";
import { DiffView, diffRows, rowsMasked, unifiedLineMasked } from "../src/ui/DiffView";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}

describe("digitsMasked: a line with its numbers' digits hidden in place", () => {
  it("hides every digit of a card number but its last four, keeping the line's length", () => {
    for (const [line, want] of [
      ["card: 4242 4242 4242 4242", "card: •••• •••• •••• 4242"],
      ["card: 4242.4242.4242.4242, exp 12/28", "card: ••••.••••.••••.4242, exp 12/28"],
      ["  note = \"Pay 4242 - 4242 - 4242 - 4242 by 10.12.2026\"", "  note = \"Pay •••• - •••• - •••• - 4242 by 10.12.2026\""],
      ["4242/4242/4242/4242", "••••/••••/••••/4242"],
      ["3782 822463 10005", "•••• •••••• •0005"],
    ] as const) {
      expect(digitsMasked(line), line).toBe(want);
      expect(digitsMasked(line).length, line).toBe(line.length);
    }
  });

  it("hides a line that is a whole routing number but its last three, white space kept", () => {
    expect(digitsMasked("021000021")).toBe("••••••021");
    expect(digitsMasked("  021/000/021 ")).toBe("  •••/•••/021 ");
    // a whole line that is a card number in groups no card is printed in, which only the whole value's reading finds
    expect(digitsMasked("42424-24242-42424-242")).toBe("•••••-•••••-••••4-242");
  });

  it("leaves dates, phones, addresses, versions, amounts and failing numbers alone", () => {
    for (const line of ["date: 10.12.2026", "+44 20 7946 0958", "192.168.1.1", "version 10.0.19045.4291", "EUR 4242.42",
      "4242 4242 4242 4241", "const x = 1;", "", "   "]) {
      expect(digitsMasked(line), line).toBe(line);
    }
    // round two hundred and twenty-four: a labelled routing number inside other words is masked by its last three
    expect(digitsMasked("routing 021000021")).toBe("routing ••••••021");
  });
});

describe("the diff's rows as the request card shows them", () => {
  const unified = [
    "--- a/pay/4242424242424242.json", "+++ b/pay/4242424242424242.json",
    "@@ -1,3 +1,4 @@", " {", "-  \"card\": \"4242 4242 4242 4242\",", "+  \"card\": \"5555.5555.5555.4444\",", "+  \"routing\": \"x\",",
    "021000021", "\\ No newline at end of file",
  ].join("\n");

  it("masks the text of every row but a hunk header, and keeps the rows, their kinds and line numbers", () => {
    const rows = diffRows({ path: "pay.json", unified });
    const shown = rowsMasked(rows);
    expect(shown.length).toBe(rows.length);
    expect(shown.map((r) => [r.kind, r.oldNo, r.newNo])).toEqual(rows.map((r) => [r.kind, r.oldNo, r.newNo]));
    expect(shown.map((r) => r.text)).toEqual(["@@ -1,3 +1,4 @@", "{", "  \"card\": \"•••• •••• •••• 4242\",", "  \"card\": \"••••.••••.••••.4444\",", "  \"routing\": \"x\",", "••••••021", "No newline at end of file"]);
    expect(shown.map((r) => r.text.length)).toEqual(rows.map((r) => r.text.length));
    // the rows given are not changed
    expect(rows.map((r) => r.text)).toContain("  \"card\": \"4242 4242 4242 4242\",");
  });

  it("masks a copied line after its sign", () => {
    expect(unifiedLineMasked("+021000021")).toBe("+••••••021");
    expect(unifiedLineMasked("-card 4242424242424242")).toBe("-card ••••••••••••4242");
    expect(unifiedLineMasked(" 10.12.2026")).toBe(" 10.12.2026");
    expect(unifiedLineMasked("@@ -1,3 +1,4 @@")).toBe("@@ -1,3 +1,4 @@");
  });
});

// ---------------------------------------------------------------- in a real DOM

function stub(settings: Record<string, unknown>) {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings,
    on: () => () => undefined,
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async () => ({ actions: [] }),
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
    async updateSettings(patch: Record<string, unknown>) { Object.assign(settings, patch); return settings; },
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
let copied: string[] = [];
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root); localStorage.clear();
  copied = [];
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});
const settle = async () => { for (let i = 0; i < 5; i++) await act(() => new Promise<void>((r) => setTimeout(r, 0))); };
/** Every word and name shown: text, titles and accessible names. */
const everything = () => [root.textContent ?? "", ...[...root.querySelectorAll("[title],[aria-label]")].flatMap((e) => [e.getAttribute("title") ?? "", e.getAttribute("aria-label") ?? ""])].join("\n");
const FULL = ["4242 4242", "4242.4242", "4242424242424242", "5555/5555", "021000021", "021 000"];

const DIFF: StepDiff = {
  path: "billing/4242424242424242/pay.json", title: "Card 4242.4242.4242.4242", additions: 3, deletions: 1,
  unified: [
    "@@ -1,3 +1,5 @@", " {", "-  \"card\": \"4242 4242 4242 4242\",", "+  \"card\": \"5555/5555/5555/4444\",", "+021 000 021",
    "+  \"note\": \"due 10.12.2026\",", "   \"name\": \"Ferry\"", " }",
  ].join("\n"),
};
const run = (step: Step): Run => ({
  id: "r1", conversationId: "conv_1", title: "Pay", prompt: "Pay the ferry", status: "running", startedAt: 900, mode: "ask", research: false,
  maxSteps: 25, steps: [step], segments: [], tokens: { inputTokens: 0, outputTokens: 0 }, grantsUsed: [], sources: [], origin: "ui",
});
const writeStep = (): Step => ({
  id: "s1", kind: "tool", action: "files.write.v1", title: "Write pay.json", status: "waiting", startedAt: 1_000, risk: "write_local", request: "req_1",
  input: { path: DIFF.path, content: "{}" }, diff: structuredClone(DIFF),
}) as Step;

describe("the request card's diff (round two hundred and twenty-one)", () => {
  it("shows every line, name, title and accessible name masked, with the lab off as on, rows aligned, and the call unchanged", async () => {
    for (const on of [false, true]) {
      const c = new Controller(stub({ labsStain: on }) as never, init);
      controllers.push(c);
      await c.load();
      const step = writeStep();
      c.set({ runs: { r1: run(step) } });
      await act(() => render(<RequestCard step={step} c={c} runId="r1" />, root));
      await settle();
      const diff = must(root.querySelector(".diff"), "diff");
      const rows = [...diff.querySelectorAll("tr.diff-row")];
      // the same rows as the diff, each with its line numbers
      expect(rows.length, String(on)).toBe(diffRows(DIFF).length);
      const cells = rows.map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
      expect(cells[2], String(on)).toEqual(["2", "", "−removed   \"card\": \"•••• •••• •••• 4242\","]);
      expect(cells[3], String(on)).toEqual(["", "2", "+added   \"card\": \"••••/••••/••••/4444\","]);
      expect(cells[4], String(on)).toEqual(["", "3", "+added ••• ••• 021"]);
      expect(cells[5], String(on)).toEqual(["", "4", "+added   \"note\": \"due 10.12.2026\","]);
      expect(must(diff.querySelector(".diff-path"), "path").textContent).toBe("Card •••• 4242 · billing/•••• 4242/pay.json");
      expect(diff.getAttribute("aria-label")).toBe("Changes to Card •••• 4242: 3 added, 1 removed");
      const all = everything();
      for (const full of FULL) expect(all, `${on} ${full}`).not.toContain(full);
      // Copy copies what is shown
      await act(() => must(diff.querySelector<HTMLButtonElement>("button[aria-label='Copy diff']"), "Copy diff").click());
      await settle();
      expect(copied.length, String(on)).toBe(1);
      const text = must(copied[0], "copied");
      expect(text.split("\n").length).toBe(DIFF.unified.split("\n").length);
      expect(text).toContain("-  \"card\": \"•••• •••• •••• 4242\",");
      expect(text).toContain("\n+••• ••• 021\n");
      for (const full of FULL) expect(text, full).not.toContain(full);
      copied = [];
      // the step, and so the call, still carries what it would write
      const s = must(must(c.state.runs.r1, "run").steps[0], "step");
      expect(s.diff).toEqual(DIFF);
      expect(s.input).toEqual({ path: DIFF.path, content: "{}" });
      await act(() => render(null, root));
    }
  });

  it("opens the file in the Editor by its real path", async () => {
    const opened: [string, number | undefined][] = [];
    await act(() => render(<DiffView diff={DIFF} maskNumbers onOpenInEditor={(p, l) => opened.push([p, l])} />, root));
    const open = must(root.querySelector<HTMLButtonElement>("button[aria-label^='Open ']"), "Open in Editor");
    expect(open.getAttribute("aria-label")).toBe("Open Card •••• 4242 in Editor");
    await act(() => open.click());
    expect(opened).toEqual([[DIFF.path, 1]]);
  });

  it("is shown as written anywhere it is not asked to mask", async () => {
    await act(() => render(<DiffView diff={DIFF} />, root));
    expect(root.textContent).toContain("\"card\": \"4242 4242 4242 4242\"");
    expect(must(root.querySelector(".diff-path"), "path").getAttribute("title")).toBe(DIFF.path);
  });
});
