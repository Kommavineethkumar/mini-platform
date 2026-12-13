// @vitest-environment happy-dom
// Round two hundred and twenty-four: a routing number inside other words is found where a label introduces it
// (`routingNumbersIn`, `abaValid`) and masked by its last three (`numbersMasked`, `digitsMasked`); an unlabelled nine-digit
// number, a zip+4, a phone number and a labelled number failing the check stay as written. The thread step's diff after it
// runs and the Changes pane show their diff with `maskNumbers`, while Open in Editor keeps the real path.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { abaCheck, abaValid, digitsHidden, digitsMasked, numbersMasked, routingNumbersIn } from "../src/core/stain-number";
import type { Run, Step, StepDiff } from "../src/core/types";
import { ChangesPane } from "../src/ui/ChangesPane";
import type { Controller, UiState } from "../src/ui/controller";
import { DiffView } from "../src/ui/DiffView";
import { StepRow } from "../src/ui/parts";

function must<T>(v: T | null | undefined, what = "value"): T {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
}
const found = (t: string) => routingNumbersIn(t).map((s) => t.slice(s.index, s.end));

describe("routingNumbersIn: a labelled routing number inside other words", () => {
  it("finds one a label introduces, in a key and value, after a few words, in one or in three groups", () => {
    for (const [text, want] of [
      ['"routing": "021000021"', "021000021"],
      ["routingNumber=021000021", "021000021"],
      ["bank_routing: 021 000 021", "021 000 021"],
      ["bankRouting 021/000/021", "021/000/021"],
      ["ABA 021-000-021", "021-000-021"],
      ['"abaNumber": "021000021"', "021000021"],
      ["RTN: 021000021", "021000021"],
      ["transit no. 021000021", "021000021"],
      ["Our routing number is 021.000.021.", "021.000.021"],
      ["Routing (for wires and ACH payments) 021000021", "021000021"],
      ["routing ０２１００００２１", "０２１００００２１"],
    ] as const) {
      expect(found(text), text).toEqual([want]);
    }
  });

  it("labels only the first number after a label, and finds a card and a routing number apart", () => {
    expect(found("Routing 021000021, account 123456789")).toEqual(["021000021"]);
    expect(found("card 4242 4242 4242 4242 and routing 021000021")).toEqual(["021000021"]);
  });

  it("leaves unlabelled, glued, longer and failing numbers alone", () => {
    for (const text of [
      "Order 021000021 shipped", // a nine-digit order number with no label
      "021000021", // a whole value: numberKind's to read, not free text's
      "Routing desk, ZIP 94105-1234", // a zip+4 after a label
      "Routing help: 415-555-0132", // a phone number after a label
      "routing +1 415 555 0132",
      "routing 021000022", // labelled, failing the check
      "routing 000000000", // all zero
      "routing 990000000", // passes the sum, no bank has that prefix
      "routing 0210000210", // ten digits
      "routing v021000021", "routing 021000021abc", "routing x/021000021", // glued
      "routing 021 000 021 5", // a fourth group
      "routing 021.000.021-rc1", "routing pkg.021.000.021", // a version
      "Routing changed on 2024-01-02, then 021000021", // a digit between the label and the number
      `routing ${"x".repeat(41)} 021000021`, // too far
      "database 021000021", "ABACUS 021000021", "subrouting 021000021", "transit notice 021000021", // not a label
    ]) {
      expect(found(text), text).toEqual([]);
    }
  });

  it("reads the check with the host's prefixes", () => {
    expect(abaValid("021000021")).toBe(true);
    expect(abaValid("011000015")).toBe(true);
    expect(abaValid("021000022")).toBe(false);
    expect(abaValid("000000000")).toBe(false);
    expect(abaCheck("990000000")).toBe(true);
    expect(abaValid("990000000")).toBe(false);
    expect(abaValid("02100002")).toBe(false);
  });
});

describe("masking a labelled routing number by its last three", () => {
  it("masks it tight in text the card shows, and leaves the false positives as written", () => {
    expect(numbersMasked("routing 021000021 is labelled")).toBe("routing •••••• 021 is labelled");
    expect(numbersMasked('"routing": "021-000-021"')).toBe('"routing": "•••••• 021"');
    expect(numbersMasked("Card 4242 4242 4242 4242, routing 021000021, account 123456789"))
      .toBe("Card •••• 4242, routing •••••• 021, account 123456789");
    for (const v of ["Order 021000021", "ZIP 94105-1234", "Routing help: 415-555-0132", "routing 021000022", "date: 10.12.2026"]) {
      expect(numbersMasked(v), v).toBe(v);
    }
  });

  it("hides its digits in place in a diff line, keeping the line's length", () => {
    for (const [line, want] of [
      ['  "routing": "021000021",', '  "routing": "••••••021",'],
      ["ABA 021-000-021", "ABA •••-•••-021"],
      ["routing ０２１００００２１", "routing ••••••０２１"],
    ] as const) {
      expect(digitsMasked(line), line).toBe(want);
      expect(digitsMasked(line).length, line).toBe(line.length);
    }
    for (const line of ['  "order": "021000021",', "ZIP 94105-1234", "Routing help: 415-555-0132", "routing 021000022"]) {
      expect(digitsMasked(line), line).toBe(line);
    }
    expect(digitsHidden("routing 021000021").size).toBe(6);
  });
});

// ---------------------------------------------------------------- in a real DOM

let root: HTMLElement;
let copied: string[] = [];
beforeEach(() => {
  root = document.createElement("div"); document.body.append(root);
  copied = [];
  vi.spyOn(navigator.clipboard, "writeText").mockImplementation(async (t: string) => { copied.push(t); });
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
});

const DIFF: StepDiff = {
  path: "bank/021000021/pay.json", additions: 2, deletions: 1,
  unified: ["@@ -1,3 +1,4 @@", " {", "-  \"routing\": \"021000021\",", "+  \"routing\": \"011000015\",", "+  \"order\": \"021000021\",", " }"].join("\n"),
};

describe("a masked diff with a labelled routing number", () => {
  it("shows and copies it masked, leaves an unlabelled number, and opens the real path", async () => {
    const opened: string[] = [];
    await act(() => render(<DiffView diff={DIFF} maskNumbers onOpenInEditor={(p) => opened.push(p)} />, root));
    const cells = [...root.querySelectorAll("tr.diff-row")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent));
    expect(cells[2]).toEqual(["2", "", "−removed   \"routing\": \"••••••021\","]);
    expect(cells[3]).toEqual(["", "2", "+added   \"routing\": \"••••••015\","]);
    expect(cells[4]).toEqual(["", "3", "+added   \"order\": \"021000021\","]);
    await act(() => must(root.querySelector<HTMLButtonElement>("button[aria-label='Copy diff']"), "Copy diff").click());
    expect(copied.length).toBe(1);
    expect(must(copied[0], "copied")).toContain("+  \"routing\": \"••••••015\",");
    expect(must(copied[0], "copied")).not.toContain("011000015");
    await act(() => must(root.querySelector<HTMLButtonElement>("button[aria-label^='Open ']"), "Open in Editor").click());
    expect(opened).toEqual([DIFF.path]);
  });
});

// A diff with a card number and a labelled routing number, as a step that ran or the Changes pane shows it.
const PATCH = [
  "@@ -1,3 +1,4 @@", " {", "-  \"card\": \"4242 4242 4242 4242\",", "+  \"card\": \"5555/5555/5555/4444\",", "+  \"routing\": \"021000021\",", " }",
].join("\n");
const FULL = ["4242 4242", "5555/5555", "021000021"];
const shownCells = () => [...root.querySelectorAll("tr.diff-row")].map((tr) => [...tr.querySelectorAll("td")].map((td) => td.textContent).join("|"));

describe("a step's diff in the thread once it ran", () => {
  it("is masked, copies masked, and leaves the step as it ran", async () => {
    const diff: StepDiff = { path: "pay.json", unified: PATCH, additions: 2, deletions: 1 };
    const step = { id: "s1", kind: "tool", action: "files.write.v1", title: "Write pay.json", status: "ok", startedAt: 1, endedAt: 2,
      input: { path: "pay.json", content: "{}" }, diff: structuredClone(diff) } as Step;
    await act(() => render(<StepRow step={step} />, root));
    await act(() => must(root.querySelector<HTMLButtonElement>("button.step"), "step").click());
    const cells = shownCells();
    expect(cells).toContain("2||−removed   \"card\": \"•••• •••• •••• 4242\",");
    expect(cells).toContain("|3|+added   \"routing\": \"••••••021\",");
    const text = must(root.querySelector(".diff"), "diff").textContent ?? "";
    for (const full of FULL) expect(text, full).not.toContain(full);
    await act(() => must(root.querySelector<HTMLButtonElement>("button[aria-label='Copy diff']"), "Copy diff").click());
    for (const full of FULL) expect(must(copied[0], "copied"), full).not.toContain(full);
    expect(step.diff).toEqual(diff);
  });

  it("masks a write with no diff yet, shown from its new text", async () => {
    const step = { id: "s2", kind: "tool", action: "files.write.v1", title: "Write pay.json", status: "ok", startedAt: 1,
      input: { path: "pay.json", content: "routing: 021000021\norder: 021000021" } } as Step;
    await act(() => render(<StepRow step={step} />, root));
    await act(() => must(root.querySelector<HTMLButtonElement>("button.step"), "step").click());
    expect(shownCells()).toEqual(["|1|+added routing: ••••••021", "|2|+added order: 021000021"]);
  });
});

describe("the Changes pane's diff", () => {
  it("is masked, while Stage hunk names the real hunk", async () => {
    const repo = "/fixture-repo";
    const gitStageHunk = vi.fn(async () => ({}));
    const c = {
      gitRepo: () => ({ repo }),
      gitChanges: async () => ({ status: { repo, branch: "b", ahead: 0, behind: 0, files: [{ path: "pay.json", index: ".", worktree: "M", unstaged: true }] }, diff: { files: [], patch: null } }),
      gitPatch: async () => ({ patch: PATCH, additions: 2, deletions: 1, patchHash: "h1" }),
      gitStageHunk, gitStage: vi.fn(), gitDiscard: vi.fn(),
    } as unknown as Controller;
    const s = { conv: { id: "c1", lastRunId: "r1" }, sessions: { c1: { running: false, runId: "r1", queue: [] } }, runs: { r1: { id: "r1", steps: [] } as unknown as Run } } as unknown as UiState;
    await act(async () => render(<ChangesPane c={c} s={s} />, root));
    await vi.waitFor(() => expect(root.querySelector('button.ag-change-name[title="pay.json"]')).not.toBeNull());
    await act(async () => must(root.querySelector<HTMLButtonElement>('button.ag-change-name[title="pay.json"]'), "row").click());
    await vi.waitFor(() => expect(root.querySelector(".diff")).not.toBeNull());
    const cells = shownCells();
    expect(cells).toContain("|2|+added   \"card\": \"••••/••••/••••/4444\",");
    expect(cells).toContain("|3|+added   \"routing\": \"••••••021\",");
    const text = must(root.querySelector(".diff"), "diff").textContent ?? "";
    for (const full of FULL) expect(text, full).not.toContain(full);
    const stage = must([...root.querySelectorAll<HTMLButtonElement>(".diff button")].find((b) => b.textContent === "Stage hunk"), "Stage hunk");
    await act(async () => stage.click());
    expect(gitStageHunk).toHaveBeenCalledWith({ repo, path: "pay.json", hunkHeader: "@@ -1,3 +1,4 @@", patchHash: "h1" }, false);
  });
});
