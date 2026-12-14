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
  it("leaves every other failure alone", () => {
    expect(mcpFailureWords("MCP server github: reported: bad token")).toBeUndefined();
    expect(mcpFailureWords("MCP server github did not answer tools/call within 30 s.")).toBeUndefined();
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
