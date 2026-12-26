// @vitest-environment happy-dom
// A tool step that failed because its server is not running says so in plain words and offers the Tools list; any other
// failure keeps the host's message and has no button. The stored error is never changed.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Step } from "../src/core/types";
import type { Controller } from "../src/ui/controller";
import { mcpFailureWords, stoppedServer } from "../src/core/mcpStepWords";
import { StepRow } from "../src/ui/parts";
import { NumbersMasked, shownMasked } from "../src/ui/numbersShown";

const step = (error: string, over: Partial<Step> = {}): Step => ({
  id: "s1", kind: "tool", action: "mcp.github.search", title: "search", status: "error", startedAt: 1, input: {}, error, ...over,
});
const root = document.createElement("div");
document.body.appendChild(root);
afterEach(() => { render(null, root); });

describe("the words (pure)", () => {
  it("names the server for each way the host says it stopped", () => {
    for (const why of ["the server stopped.", "the server was stopped.", "the server is not running."]) {
      expect(stoppedServer(`MCP server github: ${why}`)).toBe("github");
    }
    expect(mcpFailureWords("MCP server github: the server stopped.")).toContain("The github tool stopped");
  });
  it("never claims the step did not run: the call may already have started", () => {
    for (const why of ["the server stopped.", "the server was stopped.", "the server is not running."]) {
      const words = mcpFailureWords(`MCP server github: ${why}`) ?? "";
      expect(words).not.toMatch(/did not run|never ran|not run/i);
      expect(words).toContain("may not have finished");
    }
  });
  it("explains a dropped connection, a refused sign-in and an unreachable tool, without claiming the step did not run", () => {
    const dropped = mcpFailureWords("MCP server notes: answered HTTP 404. Reconnected.") ?? "";
    expect(dropped).toContain("The notes tool dropped its connection");
    expect(dropped).toContain("may not have finished");
    expect(dropped).not.toMatch(/did not run|never ran/i);
    for (const status of ["401", "403"]) {
      expect(mcpFailureWords(`MCP server notes: answered HTTP ${status}.`)).toContain("Sign in to it again");
    }
    expect(mcpFailureWords("MCP server notes: could not be reached: connection refused")).toContain("could not reach the notes tool");
    expect(mcpFailureWords("MCP server notes: answered HTTP 500.")).toBeUndefined();
    const slow = mcpFailureWords("MCP server notes did not answer tools/call within 30 s.") ?? "";
    expect(slow).toContain("The notes tool took too long to answer");
    expect(slow).toContain("may not have finished");
  });
  it("says only what the host did after a 404: reconnected, could not reconnect, or not known", () => {
    const failed = mcpFailureWords("MCP server notes: answered HTTP 404. Could not reconnect.") ?? "";
    expect(failed).toContain("could not reach the notes tool at its address");
    expect(failed).toContain("may not have finished");
    expect(failed).not.toMatch(/Mini reconnected/);
    const unknown = mcpFailureWords("MCP server notes: answered HTTP 404.") ?? "";
    expect(unknown).toContain("may not have finished");
    expect(unknown).not.toMatch(/Mini reconnected|could not reach/);
  });
  it("does not tell a person to sign in again when Mini already did, and still does when it did not", () => {
    const renewed = mcpFailureWords("MCP server notes: answered HTTP 401. Signed in again.") ?? "";
    expect(renewed).toContain("Mini signed in again");
    expect(renewed).toContain("may not have finished");
    expect(renewed).toContain("Ask again.");
    expect(renewed).not.toContain("Sign in to it again");
    expect(mcpFailureWords("MCP server notes: answered HTTP 401.")).toContain("Sign in to it again");
  });
  it("leaves every other failure alone", () => {
    expect(mcpFailureWords("MCP server github: reported: bad token")).toBeUndefined();
    expect(mcpFailureWords("MCP server github did not answer tools/call within 30 s. Extra.")).toBeUndefined();
    expect(mcpFailureWords(undefined)).toBeUndefined();
  });
});

describe("the row", () => {
  const ctl = () => {
    const openView = vi.fn();
    return { c: { mini: { ui: { openView } }, state: { runs: {} } } as unknown as Controller, openView };
  };

  it("replaces the raw message and opens the Tools list", () => {
    const { c, openView } = ctl();
    act(() => { render(<StepRow step={step("MCP server github: the server stopped.")} c={c} />, root); });
    expect(root.textContent).toContain("The github tool stopped");
    expect(root.textContent).not.toContain("MCP server github:");
    const btn = [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Open tools"));
    act(() => { btn?.click(); });
    expect(openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "mcp-servers" } });
  });

  const toolsButton = () => [...root.querySelectorAll("button")].find((b) => b.textContent?.includes("Open tools"));
  const rowButton = () => root.querySelector<HTMLButtonElement>("button.step");

  it("says it for a tool that takes a command argument, closed and opened", () => {
    const { c, openView } = ctl();
    const s = step("MCP server shell: the server stopped.", { action: "mcp.shell.run.v1", input: { command: "ls" } });
    act(() => { render(<StepRow step={s} c={c} />, root); });
    expect(rowButton()?.getAttribute("data-family")).toBe("command");
    expect(root.textContent).toContain("The shell tool stopped");
    expect(root.textContent).not.toContain("MCP server shell:");
    expect(root.querySelectorAll(".step-err")).toHaveLength(1);
    act(() => { toolsButton()?.click(); });
    expect(openView).toHaveBeenCalledWith({ app: "core", view: "settings", params: { section: "mcp-servers" } });

    act(() => { rowButton()?.click(); });
    expect(root.querySelector(".step-error")?.textContent).toContain("The shell tool stopped");
    expect(root.textContent).not.toContain("MCP server shell:");
    expect([...root.querySelectorAll("button")].filter((b) => b.textContent?.includes("Open tools"))).toHaveLength(1);
  });

  it("puts the button under the error, closed and opened", () => {
    const { c } = ctl();
    const follows = (a: Element | null | undefined, b: Element | null | undefined) =>
      !!a && !!b && !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    act(() => { render(<StepRow step={step("MCP server github: the server stopped.")} c={c} />, root); });
    expect(follows(root.querySelector(".step-err"), toolsButton())).toBe(true);
    act(() => { rowButton()?.click(); });
    expect(root.querySelector(".step-err")).toBeNull();
    expect(follows(root.querySelector(".step-error"), toolsButton())).toBe(true);
    expect(root.querySelector(".step-detail")?.contains(toolsButton() ?? null)).toBe(true);
  });

  it("keeps existing display masking after explaining a stopped tool in both captions", () => {
    const { c, openView } = ctl();
    const fixture = "4242-4242-4242-4242";
    const raw = `MCP server ${fixture}: the server stopped.`;
    const words = `The ${fixture} tool stopped, so this step may not have finished. Start it again in Settings › Agent › Tools for the agent before you ask again.`;
    const s = step(raw, { action: "mcp.fixture.read", title: "Read fixture" });
    const show = (masked: boolean) => act(() => { render(<NumbersMasked.Provider value={masked}><StepRow step={s} c={c} /></NumbersMasked.Provider>, root); });
    const caption = (expanded: boolean) => root.querySelector(expanded ? ".step-error" : ".step-err")?.textContent;
    show(false);
    expect(caption(false)).toBe(words);
    show(true);
    expect(shownMasked(words)).not.toBe(words);
    expect(caption(false)).toBe(shownMasked(words));
    expect(caption(false)).not.toContain(fixture);
    expect(caption(false)).toContain("may not have finished");
    expect(toolsButton()).toBeDefined();
    act(() => { rowButton()?.click(); });
    expect(caption(true)).toBe(shownMasked(words));
    expect(caption(true)).not.toContain(fixture);
    expect(toolsButton()).toBeDefined();
    show(false);
    expect(caption(true)).toBe(words);
    expect(s.error).toBe(raw);
    expect(openView).not.toHaveBeenCalled();
  });

  it("keeps other errors as they are, with no button", () => {
    const { c } = ctl();
    act(() => { render(<StepRow step={step("MCP server github: reported: bad token")} c={c} />, root); });
    expect(root.textContent).toContain("reported: bad token");
    expect(root.textContent).not.toContain("Open tools");
  });

  it("shows the words without a button when there is no controller", () => {
    act(() => { render(<StepRow step={step("MCP server github: the server stopped.")} />, root); });
    expect(root.textContent).toContain("The github tool stopped");
    expect(root.textContent).not.toContain("Open tools");
  });
});
