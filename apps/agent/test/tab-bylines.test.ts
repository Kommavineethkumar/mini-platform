// The line under a tab action's step: counts only ("Closed 2 tabs, kept 1"), never a page title, address or tab id.
import { describe, expect, it } from "vitest";
import { runTurn } from "../src/core/loop";
import { tabByline } from "../src/core/prompt";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

const close = (o: unknown) => tabByline("browser.tabs.close.v1", o);

describe("tabByline: closing tabs", () => {
  it("counts the tabs closed", () => {
    expect(close({ ok: true, closed: 3, closedIds: ["a", "b", "c"], skipped: [] })).toBe("Closed 3 tabs");
  });
  it("uses the singular for one tab", () => {
    expect(close({ ok: true, closed: 1, closedIds: ["a"], skipped: [] })).toBe("Closed 1 tab");
  });
  it("says how many were kept", () => {
    expect(close({ ok: true, closed: 2, closedIds: ["a", "b"], skipped: [{ id: "c", reason: "pinned" }] })).toBe("Closed 2 tabs, kept 1");
  });
  it("says so when nothing closed", () => {
    expect(close({ ok: true, closed: 0, closedIds: [], skipped: [] })).toBe("Closed no tabs");
    expect(close({ ok: true, closed: 0, closedIds: [], skipped: [{ id: "x", reason: "pinned" }, { id: "y", reason: "agent" }, { id: "z", reason: "blank" }] })).toBe("Closed no tabs, kept 3");
  });
  it("counts the closed ids when the count is missing", () => {
    expect(close({ closedIds: ["a", "b"] })).toBe("Closed 2 tabs");
  });
  it("falls back when no count can be read", () => {
    expect(close({ closed: "2" })).toBeUndefined();
    expect(close({ closed: 1.5 })).toBeUndefined();
    expect(close({ closed: -1 })).toBeUndefined();
    expect(close({})).toBeUndefined();
  });
  it("ignores a skipped list that is not a list", () => {
    expect(close({ closed: 2, skipped: "pinned" })).toBe("Closed 2 tabs");
  });
});

describe("tabByline: opening, looking, reading", () => {
  it("says a tab opened, or did not", () => {
    expect(tabByline("browser.open.v1", { opened: true, tabId: "t9" })).toBe("Opened a tab");
    expect(tabByline("browser.open.v1", { opened: false })).toBe("Did not open a tab");
    expect(tabByline("browser.open.v1", { tabId: "t9" })).toBeUndefined();
  });
  it("counts the tabs it looked at", () => {
    expect(tabByline("browser.tabs.list.v1", { tabs: new Array(12).fill({ id: "x" }) })).toBe("Looked at 12 tabs");
    expect(tabByline("browser.tabs.list.v1", { tabs: [{ id: "x" }] })).toBe("Looked at 1 tab");
    expect(tabByline("browser.tabs.list.v1", { tabs: [] })).toBe("Looked at no tabs");
    expect(tabByline("browser.tabs.list.v1", {})).toBeUndefined();
  });
  it("says a page was read, without its name", () => {
    expect(tabByline("browser.read.v1", { url: "https://x.test/", title: "Secret", text: "hi" })).toBe("Read a page");
    expect(tabByline("browser.page.transcript.v1", { available: true, title: "Secret", text: "hi" })).toBe("Read a video's captions");
    expect(tabByline("browser.page.transcript.v1", { available: false, reason: "no_captions" })).toBe("Looked for captions, found none");
    expect(tabByline("browser.page.transcript.v1", { note: "x" })).toBeUndefined();
    expect(tabByline("browser.read.v1", "text")).toBeUndefined();
    expect(tabByline("browser.read.v1", { note: "no text" })).toBeUndefined();
  });
  it("says the web was searched, never what for or what came back", () => {
    expect(tabByline("browser.search.v1", { ok: true, query: "secret plans", results: [{ title: "Secret", url: "https://x.test/", snippet: "s" }], count: 1 })).toBe("Searched the web");
    expect(tabByline("browser.search.v1", { ok: false, reason: "blocked", hint: "h", query: "secret plans" })).toBe("Searched the web, no usable results");
    expect(tabByline("browser.search.v1", { reason: "no_results" })).toBeUndefined();
    expect(tabByline("browser.search.v1", "text")).toBeUndefined();
  });
  it("does not claim a dry run's stand-in output happened", () => {
    const sim = { dryRun: true, simulated: true, simulatedAction: "browser.read.v1", description: "Dry run" };
    expect(tabByline("browser.read.v1", sim)).toBeUndefined();
    expect(tabByline("browser.open.v1", { ...sim, opened: true })).toBeUndefined();
    expect(tabByline("browser.tabs.close.v1", { ...sim, closed: 2 })).toBeUndefined();
  });
});

describe("tabByline: everything else", () => {
  it("leaves other actions and unusable output to the generic line", () => {
    expect(tabByline("mail.send.v1", { closed: 2 })).toBeUndefined();
    for (const bad of [undefined, null, "x", 3, true, ["a"]]) expect(tabByline("browser.tabs.close.v1", bad)).toBeUndefined();
  });
  it("never lets a title, address or id into the line", () => {
    const line = close({ closed: 1, closedIds: ["t-SECRET"], skipped: [{ id: "u-SECRET", reason: "https://secret.test" }] }) ?? "";
    expect(line).toBe("Closed 1 tab, kept 1");
    expect(line).not.toMatch(/SECRET|secret|http/);
  });
});

describe("the step line in a run", () => {
  const ran = async (id: string, sanitized: string, output: unknown) => {
    const p = new FakePlatform({
      actions: [action(id, "local")],
      script: [[tool("tu1", sanitized, {}), done("tool_use")], [text("Done."), done()]],
      invoke: () => ({ status: "ok", output, invocation: "inv_1" }),
    });
    const r = await runTurn(p, { text: "Look at my tabs", options: opts() });
    return r.run.steps.find((s) => s.kind === "tool");
  };
  it("stores the count-only line as the step's summary", async () => {
    const tabs = [{ id: "t1", url: "https://secret.test/", title: "Secret" }, { id: "t2", url: "https://b.test/", title: "B" }];
    const step = await ran("browser.tabs.list.v1", "browser__tabs__list__v1", { tabs });
    expect(step).toMatchObject({ status: "ok", summary: "Looked at 2 tabs" });
  });
  it("keeps the generic line for an action that has no byline", async () => {
    const step = await ran("notes.create.v1", "notes__create__v1", { id: "n_1" });
    expect(step?.summary).toBe("id n_1");
  });
});
