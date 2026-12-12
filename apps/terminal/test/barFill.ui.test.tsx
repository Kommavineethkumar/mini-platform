// @vitest-environment happy-dom
// The bar knows the pane, filled in from the pane (CONTRACT § 5): when the bar asks through `mini.bar.onFill`, Terminal answers
// with the session that has the keyboard in this pane, by name, for its own session actions only. Nothing is typed or read.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { SessionView } from "../src/sessions";

vi.mock("@mini/sdk", () => ({ mini: {} }));
const { terminalFill, useBarFill } = await import("../src/barFill");
type Ask = { action: string; fields: readonly string[] };

const S = (id: string, more: Partial<SessionView> = {}): SessionView => ({ id, title: "zsh", cwd: "/home/me/harbour", ended: false, exitCode: null, ...more });

describe("terminalFill", () => {
  const ctx = { sessions: [S("pty_1"), S("pty_2", { customName: "Build", running: true }), S("pty_3", { ended: true })], activeId: "pty_1" };
  it("fills the session id with the session that has the keyboard", () => {
    expect(terminalFill({ action: "terminal.input.v1", fields: ["sessionId", "data"] }, ctx)).toEqual({ sessionId: { value: "pty_1", label: "“zsh”, the session in this pane" } });
    expect(terminalFill({ action: "terminal.output.v1", fields: ["sessionId", "lines"] }, { ...ctx, activeId: "pty_2" })).toEqual({ sessionId: { value: "pty_2", label: "“Build”, which is running a command" } });
  });
  it("fills nothing for another action, no session field, no session or an ended one", () => {
    expect(terminalFill({ action: "terminal.start.v1", fields: ["cwd"] }, ctx)).toBeNull();
    expect(terminalFill({ action: "terminal.input.v1", fields: ["data"] }, ctx)).toBeNull();
    expect(terminalFill({ action: "terminal.input.v1", fields: ["sessionId"] }, { ...ctx, activeId: null })).toBeNull();
    expect(terminalFill({ action: "terminal.input.v1", fields: ["sessionId"] }, { ...ctx, activeId: "pty_3" })).toBeNull();
    expect(terminalFill({ action: "terminal.input.v1", fields: ["sessionId"] }, { sessions: null, activeId: "pty_1" })).toBeNull();
  });
});

describe("useBarFill", () => {
  let root: HTMLElement | null = null;
  afterEach(() => { if (root) { act(() => render(null, root as HTMLElement)); root.remove(); root = null; } });
  it("answers from what the view holds when the bar asks, and stops when it goes", () => {
    let handler: ((req: Ask) => unknown) | null = null;
    const off = vi.fn();
    const bar = { onFill: (h: (req: Ask) => unknown) => { handler = h; return off; } };
    let active = "pty_1";
    const sessions = [S("pty_1"), S("pty_2", { title: "node" })];
    function Probe() { useBarFill(() => ({ sessions, activeId: active }), bar as never); return null; }
    root = document.createElement("div"); document.body.appendChild(root);
    act(() => render(<Probe />, root as HTMLElement));
    const ask = (): unknown => (handler as unknown as (req: Ask) => unknown)({ action: "terminal.input.v1", fields: ["sessionId"] });
    expect(ask()).toEqual({ sessionId: { value: "pty_1", label: "“zsh”, the session in this pane" } });
    active = "pty_2";
    act(() => render(<Probe />, root as HTMLElement));
    expect(ask()).toEqual({ sessionId: { value: "pty_2", label: "“node”, the session in this pane" } });
    act(() => render(null, root as HTMLElement));
    expect(off).toHaveBeenCalledTimes(1);
  });
});
