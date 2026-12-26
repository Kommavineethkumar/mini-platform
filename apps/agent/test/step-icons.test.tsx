// @vitest-environment happy-dom
// A step's leading icon: what the step did (or its app's own icon), with its state as a mark on the corner.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ICONS } from "@mini/kit";
import type { ActionInfo, Step } from "../src/core/types";
import { ExploreBatch, QuietLiveSteps, StepRow } from "../src/ui/parts";
import { appIconSrc, appOfAction, batchGlyph, glyphOverApp, STEP_GLYPHS, StepLead, stepAppId, stepGlyph, stepMark } from "../src/ui/stepIcons";

const step = (o: Partial<Step> = {}): Step => ({ id: "s1", kind: "tool", action: "notes.read.v1", title: "Read a note", status: "ok", startedAt: 1, ...o });

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); });

describe("the glyph for what a step does", () => {
  const table: [string, Partial<Step>, string][] = [
    ["a search", { action: "notes.search.v1" }, "search"],
    ["a recall from memory", { action: "agent.memory.recall.v1" }, "search"],
    ["a file read", { action: "files.read.v1" }, "file"],
    ["a read named read_file", { action: "files.read_file.v1" }, "file"],
    ["a page read", { action: "browser.read.v1" }, "globe"],
    ["a fetch of a URL", { action: "web.fetch.v1", input: { url: "https://example.org" } }, "globe"],
    ["a web search", { action: "web.search.v1" }, "search"],
    ["a tab opened", { action: "browser.open.v1" }, "globe"],
    ["a page navigated", { action: "browser.navigate.v1" }, "globe"],
    ["a click on a page", { action: "browser.click.v1" }, "cursor"],
    ["a screenshot", { action: "browser.screenshot.v1" }, "camera"],
    ["a list", { action: "notes.list.v1" }, "list"],
    ["a list of tabs", { action: "browser.tabs.list.v1" }, "list"],
    ["a write", { action: "editor.write.v1" }, "edit"],
    ["an update", { action: "notes.update.v1" }, "edit"],
    ["a create", { action: "notes.create.v1" }, "create"],
    ["a delete", { action: "files.delete.v1" }, "trash"],
    ["a forget", { action: "agent.memory.forget.v1" }, "trash"],
    ["a mail sent", { action: "mail.send.v1" }, "send"],
    ["a note published", { action: "notes.publish.v1" }, "send"],
    ["a command", { action: "terminal.run.v1" }, "term"],
    ["a terminal's output", { action: "terminal.output.v1" }, "term"],
    ["any call with a command", { action: "shell.exec.v1", input: { command: "ls" } }, "term"],
    ["a test run", { action: "tests.run.v1" }, "term"],
    ["a memory kept", { action: "agent.memory.remember.v1" }, "bookmark"],
    ["a wake set", { action: "agent.bot.wake.set.v1" }, "clock"],
    ["a checklist", { action: "agent.todo.v1" }, "todo"],
    ["a plan", { action: "agent.plan.submit.v1", virtual: "plan" }, "map"],
    ["a review", { action: "agent.review.submit.v1", virtual: "review" }, "eye"],
    ["a restore", { action: "notes.revisions.restore.v1" }, "history"],
    ["a model turn", { kind: "model", action: "claude-x" }, "agent"],
    ["a sub-agent", { action: "agent.delegate.v1", virtual: "delegate" }, "bot"],
    ["a hand-off", { action: "agent.handoff.v1", virtual: "handoff" }, "bot"],
    ["a fan-out", { action: "agent.delegate.v1", virtualKind: "fanout" }, "fanout"],
    ["a question to the person", { action: "agent.ask_user.v1", virtual: "ask" }, "ask"],
    ["an MCP call", { action: "mcp.github.issues.v1" }, "puzzle"],
    ["an app with no verb", { action: "teamboard.task.v1" }, "kanban"],
    ["an unknown call that destroys", { action: "weather.purge_all_now.v1", risk: "destructive" }, "trash"],
    ["an unknown call", { action: "weather.now.v1" }, "tool"],
  ];
  it.each(table)("%s", (_, o, glyph) => {
    expect(stepGlyph(step(o))).toBe(glyph);
  });

  it("names only glyphs that exist, in the kit or drawn here", () => {
    for (const [, o] of table) {
      const g = stepGlyph(step(o));
      expect(Object.hasOwn(ICONS, g) || Object.hasOwn(STEP_GLYPHS, g)).toBe(true);
    }
    // The local glyphs are ones the kit lacks, so neither shadows the other.
    for (const k of Object.keys(STEP_GLYPHS)) expect(Object.hasOwn(ICONS, k)).toBe(false);
  });

  it("gives a batch of reads their shared glyph, else a stack", () => {
    expect(batchGlyph([step({ action: "notes.search.v1" }), step({ action: "recipes.search.v1" })])).toBe("search");
    expect(batchGlyph([step({ action: "notes.search.v1" }), step({ action: "files.read.v1" })])).toBe("layers");
  });
});

describe("the app a step belongs to", () => {
  const actions = [
    { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes" },
    { id: "agent.memory.remember.v1", appId: "dev.mini.agent", appName: "Agent" },
  ] as ActionInfo[];
  it("is the app that offers the action, or one whose actions share its first word", () => {
    expect(appOfAction("notes.create.v1", actions)).toBe("dev.mini.notes");
    expect(appOfAction("notes.delete.v1", actions)).toBe("dev.mini.notes");
  });
  it("is none for the Agent's own actions and for an action no app offers", () => {
    expect(appOfAction("agent.memory.remember.v1", actions)).toBeUndefined();
    expect(appOfAction("weather.now.v1", actions)).toBeUndefined();
    expect(appOfAction("notes.create.v1", undefined)).toBeUndefined();
  });
  it("draws its icon from Mini's own host, never from a third party", () => {
    expect(appIconSrc("http://127.0.0.1:4000/", "dev.mini.notes")).toBe("http://127.0.0.1:4000/api/v1/apps/dev.mini.notes/icon");
  });
});

describe("which leads a step's row, its app's icon or its glyph", () => {
  const actions = [
    { id: "files.read.v1", appId: "dev.mini.files", appName: "Files" },
    { id: "notes.create.v1", appId: "dev.mini.notes", appName: "Notes" },
    { id: "mail.send.v1", appId: "dev.mini.mail", appName: "Mail" },
    { id: "pay.charge.v1", appId: "dev.mini.pay", appName: "Pay" },
  ] as ActionInfo[];
  // [what the step does, the step, what leads: the app's id, or the glyph]
  const table: [string, Partial<Step>, string][] = [
    ["a read", { action: "files.read.v1" }, "dev.mini.files"],
    ["a note made", { action: "notes.create.v1" }, "dev.mini.notes"],
    ["an update", { action: "notes.update.v1", risk: "write_local" }, "dev.mini.notes"],
    ["a delete", { action: "files.delete.v1", title: "Delete old.log" }, "trash"],
    ["a remove", { action: "notes.remove.v1" }, "trash"],
    ["a delete classed as destructive", { action: "files.delete.v1", risk: "destructive" }, "trash"],
    ["a write classed as destructive", { action: "files.write.v1", risk: "destructive" }, "edit"],
    ["a mail sent", { action: "mail.send.v1" }, "send"],
    ["a note published", { action: "notes.publish.v1" }, "send"],
    ["a payment classed as send and publish", { action: "pay.charge.v1", risk: "send_publish" }, "send"],
    ["a reply sent through mail", { action: "mail.reply.v1", risk: "send_publish" }, "send"],
  ];
  it.each(table)("%s", (_, o, lead) => {
    const st = step(o);
    const app = stepAppId(st, actions);
    expect(app ?? stepGlyph(st)).toBe(lead);
    expect(glyphOverApp(st)).toBe(app === undefined);
  });

  it("is always the glyph for a step that is not an app's tool call", () => {
    expect(stepAppId(step({ action: "notes.create.v1", virtual: "plan" }), actions)).toBeUndefined();
    expect(stepAppId(step({ kind: "model", action: "notes.create.v1" }), actions)).toBeUndefined();
  });

  it("draws the bin, not the Files icon, on a delete, and the Files icon on a read", async () => {
    // Every app icon loads at once, so a row that may show one does.
    const RealImage = globalThis.Image;
    class LoadingImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) { queueMicrotask(() => this.onload?.()); }
    }
    globalThis.Image = LoadingImage as never;
    try {
      const c = { state: { actions }, init: { hostUrl: "http://127.0.0.1:1" } } as never;
      const lead = async (o: Partial<Step>) => {
        await act(async () => { render(<StepRow step={step(o)} c={c} />, root); await Promise.resolve(); });
        await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
        return root.querySelector("button.step .sicon") as HTMLElement;
      };
      const read = await lead({ id: "r", action: "files.read.v1", title: "Read old.log" });
      expect(read.querySelector("img")?.getAttribute("src")).toBe("http://127.0.0.1:1/api/v1/apps/dev.mini.files/icon");
      render(null, root);
      const del = await lead({ id: "d", action: "files.delete.v1", title: "Delete old.log" });
      expect(del.getAttribute("data-glyph")).toBe("trash");
      expect(del.querySelector("img")).toBeNull();
    } finally {
      globalThis.Image = RealImage;
    }
  });

  it("keeps the glyph until the app's icon has loaded", async () => {
    await act(() => render(<StepLead glyph="create" status="ok" src="http://127.0.0.1:1/api/v1/apps/x/icon" />, root));
    expect(root.querySelector(".sicon img")).toBeNull();
    expect(root.querySelector(".sicon")?.getAttribute("data-glyph")).toBe("create");
    expect(root.querySelector(".sglyph svg")).not.toBeNull();
  });
});

describe("the state on the icon", () => {
  it("is a mark of its own shape for every state but done", () => {
    expect(stepMark("ok")).toBeUndefined();
    expect(stepMark("running")).toBe("running");
    expect(stepMark("running", true)).toBe("quiet");
    expect(stepMark("waiting")).toBe("waiting");
    expect(stepMark("error")).toBe("error");
    expect(stepMark("denied")).toBe("denied");
    expect(stepMark("stopped")).toBe("stopped");
  });

  const marks = async (s: Step["status"], quiet = false) => {
    await act(() => render(<QuietLiveSteps.Provider value={quiet}><StepRow step={step({ action: "files.delete.v1", title: "Delete old.log", status: s, error: s === "error" ? "Locked." : undefined })} /></QuietLiveSteps.Provider>, root));
    return root.querySelector("button.step .sicon") as HTMLElement;
  };

  it.each([["error"], ["denied"], ["stopped"], ["waiting"]] as [Step["status"]][])("%s: the identity glyph stays, with its mark", async (s) => {
    const icon = await marks(s);
    expect(icon.getAttribute("data-glyph")).toBe("trash");
    expect(icon.getAttribute("data-mark")).toBe(s);
    expect(icon.querySelector(`.smark[data-m="${s}"] svg`)).not.toBeNull();
    expect(icon.getAttribute("aria-hidden")).toBe("true");
  });

  it("done: the plain glyph, no mark", async () => {
    const icon = await marks("ok");
    expect(icon.getAttribute("data-glyph")).toBe("trash");
    expect(icon.hasAttribute("data-mark")).toBe(false);
    expect(icon.querySelector(".smark")).toBeNull();
  });

  it("running: the one spinner on the glyph, or a still ring inside something that already spins", async () => {
    let icon = await marks("running");
    expect(icon.querySelectorAll(".smark .mini-spin")).toHaveLength(1);
    expect(icon.getAttribute("data-glyph")).toBe("trash");
    icon = await marks("running", true);
    expect(root.querySelector(".mini-spin")).toBeNull();
    expect(icon.hasAttribute("data-quiet")).toBe(true);
    expect(icon.querySelector('.smark[data-m="quiet"] circle')).not.toBeNull();
  });

  it("failure and denial are still said in words, not only by the mark", async () => {
    await marks("error");
    expect(root.querySelector(".step-state")?.textContent).toBe("Failed");
    await marks("denied");
    expect(root.querySelector(".step-state")?.textContent).toBe("Not allowed");
  });

  it("is the small size in a compact list", async () => {
    await act(() => render(<StepRow step={step()} compact />, root));
    expect(root.querySelector(".sicon")?.getAttribute("data-size")).toBe("sm");
    expect(root.querySelector(".sglyph svg")?.getAttribute("width")).toBe("12");
  });

  it("an explore batch's head wears the reads' glyph and the run's spinner while they go", async () => {
    const reads = [step({ id: "a", action: "notes.search.v1" }), step({ id: "b", action: "notes.search.v1", status: "running" })];
    await act(() => render(<ExploreBatch steps={reads} />, root));
    const icon = root.querySelector(".explore-head .sicon") as HTMLElement;
    expect(icon.getAttribute("data-glyph")).toBe("search");
    expect(icon.querySelectorAll(".mini-spin")).toHaveLength(1);
  });

  it("the stylesheet gives each state its tone and cuts the mark out of the icon", () => {
    const css = readFileSync(resolve(__dirname, "../src/ui/agent.css"), "utf8");
    expect(css).toMatch(/\.sicon\[data-mark\] > \.sglyph \{[^}]*mask: radial-gradient/);
    expect(css).toMatch(/\.smark\[data-m="error"\] \{ color: var\(--danger\); \}/);
    expect(css).toMatch(/\.smark\[data-m="waiting"\] \{ color: var\(--agent\); \}/);
    expect(css).toMatch(/:root\[data-motion="reduced"\] \.smark \{ animation: none; \}/);
  });
});
