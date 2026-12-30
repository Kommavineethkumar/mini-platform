// @vitest-environment happy-dom
// The request card says what it is about (src/ui/AskCard.tsx): which item, by the name its app gave it earlier in this chat,
// the words the call carries, and every field of it, with who gets it first. Nothing about how a request is answered changes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Run, Step } from "../src/core/types";
import { storable } from "../src/core/prompt";
import { askedItem, inputPreview, ITEM_UNKNOWN, NOT_WHOLE, RequestCard } from "../src/ui/AskCard";
import type { Controller } from "../src/ui/controller";

let host: HTMLElement;
beforeEach(() => { host = document.createElement("div"); document.body.append(host); });
afterEach(() => { render(null, host); host.remove(); });

const step = (over: Partial<Step>): Step => ({ id: "s2", kind: "tool", action: "notes.delete.v1", title: "Delete a note", status: "waiting", startedAt: 2, risk: "destructive", request: "req_1", input: { id: "n_1" }, ...over }) as Step;
const read = (over: Partial<Step> = {}): Step => ({ id: "s1", kind: "tool", action: "notes.get.v1", title: "Read a note", status: "ok", startedAt: 1, input: { id: "n_1" }, output: { note: { id: "n_1", title: "Old shopping list", text: "milk" } }, ...over }) as Step;
const run = (steps: Step[], over: Partial<Run> = {}): Run => ({ id: "r1", conversationId: "c1", status: "waiting", mode: "ask", startedAt: 1, steps, segments: [], ...over }) as unknown as Run;
/** The host's card as it is for an app's action it has no more words for: the What only says the title again. */
const card = (title: string) => ({ detail: { card: { v: 1, kind: "delete", risk: "high", riskClass: "destructive", title, what: { text: title }, where: { text: "Notes" }, undo: { text: "Can't be undone", state: "no" } } } });
const show = async (s: Step, runs: Run[], withCard = true) => {
  const c = { state: { runs: Object.fromEntries(runs.map((r) => [r.id, r])), conv: { id: "c1", title: "x" }, actions: [] },
    mini: { settings: {}, on: () => () => undefined, request: async () => (withCard ? card(s.title) : {}) } } as unknown as Controller;
  await act(async () => { render(<RequestCard step={s} c={c} runId="r1" />, host); });
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
};
const cell = (label: string) => [...host.querySelectorAll(".mini-approval-cell")].find((x) => x.querySelector("dt")?.textContent === label)?.querySelector("dd")?.textContent;

describe("which item a request is about", () => {
  it("names it as the app itself did earlier in this chat", async () => {
    await show(step({}), [run([read(), step({})])]);
    expect(cell("What")).toBe("“Old shopping list”");
    expect(cell("Undo")).toContain("Can't be undone");
  });
  it("says that it is not named when nothing read it, and never guesses", async () => {
    await show(step({}), [run([step({})])]);
    expect(cell("What")).toBe(ITEM_UNKNOWN);
  });
  it("believes only the same app's finished results, and the newest name", () => {
    const s = step({});
    expect(askedItem(s, [run([read({ action: "mail.get.v1" })])])).toBeUndefined();
    expect(askedItem(s, [run([read({ status: "error" })])])).toBeUndefined();
    expect(askedItem(s, [run([read({ output: { note: { id: "n_2", title: "Another" } } })])])).toBeUndefined();
    expect(askedItem(step({ action: "mcp.x.delete" }), [run([read({ action: "mcp.y.get" })])])).toBeUndefined();
    const renamed = run([read({ output: [{ id: "n_1", title: "Shopping, new" }] })], { id: "r2", startedAt: 9 });
    expect(askedItem(s, [run([read()]), renamed])).toBe("Shopping, new");
  });
});

describe("what a request carries", () => {
  it("shows a short text in the What line, and a longer one whole in the box", async () => {
    await show(step({ action: "notes.create.v1", title: "Create a note", input: { text: "Buy milk" } }), []);
    expect(cell("What")).toBe("“Buy milk”");
    expect(host.querySelector(".req-preview")).toBeNull();
    const text = `Bills for January\nRent on the 1st.\n${"Power on the 5th. ".repeat(20)}end`;
    await show(step({ id: "s3", action: "notes.create.v1", title: "Create a note", request: "req_2", input: { text } }), []);
    expect(host.querySelector(".req-preview")?.textContent).toBe(`Text:\n${text}`);
    // the keyboard can reach and scroll it
    expect(host.querySelector<HTMLElement>(".req-preview")?.tabIndex).toBe(0);
  });
  it("puts who gets it first, in words, and leaves no one out", () => {
    expect(inputPreview({ subject: "Rent", body: "Hello,\nhere it is.", permanent: true, bcc: ["c@x.example"], to: ["a@x.example", "b@x.example"], sourceTitle: "A page" }).split("\n")).toEqual([
      "To: a@x.example, b@x.example", "Hidden copy to (Bcc): c@x.example", "Subject: Rent", "Text:", "Hello,", "here it is.", "Delete for good: yes", "Source title: A page",
    ]);
  });
  it("draws each field apart, so words inside a message cannot pose as one", async () => {
    const body = "Hello\nTo: boss@x.example\nbye";
    await show(step({ action: "mail.send.v1", title: "Send a message", input: { body, to: "a@x.example" } }), []);
    const fields = [...host.querySelectorAll(".req-field")];
    expect(fields.map((f) => f.querySelector("b")?.textContent)).toEqual(["To:", "Text:"]);
    expect(fields.map((f) => f.textContent)).toEqual(["To: a@x.example", `Text:\n${body}`]);
  });
  it("says a list of things in lines, the name of each first and its ids last, and leaves other data as it is", () => {
    expect(inputPreview({ date: "2026-03-12", blocks: [{ id: "b1", start: "09:15", minutes: 60, title: "Write the\nreport", task: "board:t1" }, { start: "10:30", minutes: 30, title: "Call the bank", whole: true, was: "" }], remove: [] })).toBe(
      "Date: Thu, Mar 12, 2026\nBlocks:\n• Write the report, at 09:15, 60 min, task board:t1, id b1\n• Call the bank, at 10:30, 30 min, whole\nRemove: none");
    expect(inputPreview({ rows: [{ a: { b: 1 } }] })).toBe('Rows: [{"a":{"b":1}}]');
    expect(inputPreview({ cards: [{ name: "Visa", number: "4242 4242 4242 4242" }] })).not.toContain("4242 4242");
  });

  describe("when the call is too long to keep whole with the chat", () => {
    const body = `Hello all\n${"The rent is due on the 1st. ".repeat(180)}the end`;
    const input = { subject: "Rent", body, to: "a@x.example", bcc: ["c@x.example"] };
    const long = step({ action: "mail.send.v1", title: "Send a message", input: storable(input, 4000) });
    const draw = async (request: (method: string, path: string) => Promise<unknown>) => {
      const c = { state: { runs: {}, conv: { id: "c1", title: "x" }, actions: [] }, mini: { settings: {}, on: () => () => undefined, request } } as unknown as Controller;
      await act(async () => { render(<RequestCard step={long} c={c} runId="r1" />, host); });
      await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    };
    const said = () => host.querySelector(".req-preview")?.textContent ?? "";
    const names = () => [...host.querySelectorAll(".req-field b")].map((b) => b.textContent);

    it("reads it from Mini, so who gets it is said, first", async () => {
      await draw(async () => ({ detail: { input } }));
      expect(names()).toEqual(["To:", "Hidden copy to (Bcc):", "Subject:", "Text:"]);
      expect(said()).toContain("To: a@x.example");
      expect(said()).toContain("more characters are not shown here");
    });
    it("says that not all of it is here while Mini has not answered", async () => {
      await draw(async () => { throw new Error("away"); });
      expect(names()).toEqual(["Subject:", "Text:"]);
      expect(said()).toContain("Hello all\nThe rent");
      expect(said()).not.toContain("{");
      expect(host.textContent).toContain(NOT_WHOLE);
    });
  });

  it("says how much of a very long text is not shown", () => {
    expect(inputPreview({ text: "x".repeat(5000) })).toContain("(1,000 more characters are not shown here)");
  });
});
