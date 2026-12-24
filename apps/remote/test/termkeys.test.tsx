/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { LiveOutput } from "../src/ui/LiveOutput";
import { TERM_KEYS, keyInput } from "../src/termkeys";
import { emptySnapshot } from "../src/model";
import type { RemoteCtl } from "../src/ui/state";

const roots: HTMLElement[] = [];
afterEach(() => { for (const r of roots.splice(0)) { render(null, r); r.remove(); } });

function mount(over: { hostOnline?: boolean; ok?: boolean } = {}) {
  const send = vi.fn(async () => (over.ok === false ? { ok: false, error: { code: "x", message: "Your desktop is busy." } } : { ok: true }));
  const snapshot = { ...emptySnapshot(), hostOnline: over.hostOnline, sessions: [{ id: "pty_1", appId: "dev.mini.terminal", title: "zsh", kind: "terminal", status: "running", startedAt: 1 }] };
  const ctl = { snapshot, send, haptic: vi.fn(), source: {}, commandLifecycle: "" } as unknown as RemoteCtl;
  const root = document.createElement("div");
  document.body.append(root);
  roots.push(root);
  render(<LiveOutput ctl={ctl} />, root);
  return { root, send };
}

const pickTerminal = async (root: HTMLElement) => {
  const select = root.querySelector("select") as HTMLSelectElement;
  await act(() => { select.value = "pty_1"; select.dispatchEvent(new Event("change", { bubbles: true })); });
};
const keyButton = (root: HTMLElement, label: string) => [...root.querySelectorAll<HTMLButtonElement>(".term-key")].find((b) => b.textContent === label) as HTMLButtonElement;

describe("terminal keys on the phone", () => {
  it("sends each key's own bytes, without Enter", () => {
    const byId = Object.fromEntries(TERM_KEYS.map((k) => [k.id, k.data]));
    expect(byId["ctrl-c"]).toBe("\x03");
    expect(byId.esc).toBe("\x1b");
    expect(byId.up).toBe("\x1b[A");
    expect(keyInput("pty_1", TERM_KEYS[0] as (typeof TERM_KEYS)[number])).toEqual({ sessionId: "pty_1", data: "\x1b" });
    expect(new Set(TERM_KEYS.map((k) => k.id)).size).toBe(TERM_KEYS.length);
  });

  it("shows the key bar only when a terminal is the target", async () => {
    const { root } = mount();
    expect(root.querySelector(".term-keys")).toBeNull();
    await pickTerminal(root);
    expect(root.querySelector(".term-keys")).not.toBeNull();
    expect(root.querySelectorAll(".term-key").length).toBe(TERM_KEYS.length);
  });

  it("presses Ctrl-C in the chosen session through terminal.input.v1", async () => {
    const { root, send } = mount();
    await pickTerminal(root);
    await act(async () => { keyButton(root, "Ctrl-C").click(); await Promise.resolve(); await Promise.resolve(); });
    expect(send).toHaveBeenCalledWith({ op: "invoke_action", action: "terminal.input.v1", input: { sessionId: "pty_1", data: "\x03" } }, "term-key:ctrl-c");
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Pressed Ctrl-C on your computer");
  });

  it("asks for a second tap before Ctrl-D ends the shell", async () => {
    const { root, send } = mount();
    await pickTerminal(root);
    await act(async () => { keyButton(root, "Ctrl-D").click(); await Promise.resolve(); });
    expect(send).not.toHaveBeenCalled();
    expect(root.querySelector('[role="status"]')?.textContent).toContain("again");
    await act(async () => { keyButton(root, "Ctrl-D").click(); await Promise.resolve(); await Promise.resolve(); });
    expect(send).toHaveBeenCalledWith({ op: "invoke_action", action: "terminal.input.v1", input: { sessionId: "pty_1", data: "\x04" } }, "term-key:ctrl-d");
  });

  it("says why a key failed in plain words", async () => {
    const { root } = mount({ ok: false });
    await pickTerminal(root);
    await act(async () => { keyButton(root, "Tab").click(); await Promise.resolve(); await Promise.resolve(); });
    expect(root.querySelector('[role="status"]')?.textContent).toBe("Your desktop is busy.");
  });

  it("disables the keys while the desktop is offline", async () => {
    const { root } = mount({ hostOnline: false });
    await pickTerminal(root);
    expect(keyButton(root, "Esc").disabled).toBe(true);
  });
});
