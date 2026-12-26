/** @vitest-environment happy-dom */
// "Send to your desktop" shows the Send to picker only when there is a choice, and says how a command went in plain words.
import { afterEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { LiveOutput } from "../src/ui/LiveOutput";
import { emptySnapshot } from "../src/model";
import type { RemoteCtl } from "../src/ui/state";

const roots: HTMLElement[] = [];
afterEach(() => { for (const r of roots.splice(0)) { render(null, r); r.remove(); } });

const TERMINAL = { id: "pty_1", appId: "dev.mini.terminal", title: "zsh", kind: "terminal", status: "running", startedAt: 1 };

function mount(over: { apps?: unknown[]; sessions?: unknown[]; lifecycle?: string; pending?: boolean } = {}) {
  let resolve: (v: { ok: boolean }) => void = () => {};
  const send = vi.fn(() => (over.pending ? new Promise<{ ok: boolean }>((r) => { resolve = r; }) : Promise.resolve({ ok: true })));
  const snapshot = { ...emptySnapshot(), sessions: over.sessions ?? [], ...(over.apps ? { apps: over.apps } : {}) } as ReturnType<typeof emptySnapshot>;
  const ctl = { snapshot, send, haptic: vi.fn(), source: {}, commandLifecycle: over.lifecycle ?? "" } as unknown as RemoteCtl;
  const root = document.createElement("div");
  document.body.append(root);
  roots.push(root);
  act(() => { render(<LiveOutput ctl={ctl} />, root); });
  return { root, send, done: () => resolve({ ok: true }) };
}

const sendButton = (root: HTMLElement) => {
  const b = [...root.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim() === "Send to desktop");
  if (!b) throw new Error("no Send to desktop button");
  return b;
};
const typePrompt = async (root: HTMLElement, text: string) => {
  const area = root.querySelector("textarea");
  if (!area) throw new Error("no prompt box");
  await act(() => { area.value = text; area.dispatchEvent(new Event("input", { bubbles: true })); });
};

describe("send to your desktop", () => {
  it("has no picker with nothing to choose, and Send starts a new agent chat", async () => {
    const { root, send } = mount();
    expect(root.querySelector("h2")?.textContent).toBe("Send to your desktop");
    expect(root.querySelector("select")).toBeNull();
    await typePrompt(root, "hello");
    await act(async () => { sendButton(root).click(); await Promise.resolve(); });
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ op: "invoke_action", action: "agent.ask.v1", input: { prompt: "hello" } }), expect.anything());
  });

  it("says once, under the box, that the Agent is not there, and keeps the words", async () => {
    const { root, send } = mount({ apps: [{ id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.sync.v1", title: "Sync notes" }] }] });
    await typePrompt(root, "Book a table");
    await act(async () => { sendButton(root).click(); await Promise.resolve(); });
    expect(send).not.toHaveBeenCalled();
    expect(root.querySelector('[role="status"]')?.textContent).toMatch(/^The Agent is not in Mini on your computer, or it is turned off\./);
    expect(root.querySelector("textarea")?.value).toBe("Book a table");
  });

  it("a dropped file that the window is not given says where files go, and a dropped link still lands", () => {
    const drop = (root: HTMLElement, uri: string) => {
      const e = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: { files: [], types: ["text/uri-list", "text/html"], getData: (k: string) => (k === "text/uri-list" ? uri : "") } });
      act(() => { root.querySelector("textarea")?.dispatchEvent(e); });
      return e.defaultPrevented;
    };
    const { root } = mount();
    expect(drop(root, "https://harbour.example/")).toBe(false);
    expect(root.querySelector('[role="status"]')?.textContent ?? "").not.toContain("dropped");
    expect(drop(root, "")).toBe(true);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("A file can't be dropped here. Open the Agent, press Add, then Attach files.");
    expect(root.querySelector("textarea")?.value).toBe("");
  });

  it("shows the Send to picker in plain words once a terminal is running", () => {
    const { root } = mount({ sessions: [TERMINAL] });
    const select = root.querySelector<HTMLSelectElement>('select[aria-label="Send to"]');
    expect(select).not.toBeNull();
    expect([...(select?.options ?? [])].map((o) => o.textContent)).toEqual(["New agent chat", "zsh · Terminal"]);
  });

  it("says Sending… while a command is on its way, never a raw lifecycle word", async () => {
    const { root, done } = mount({ lifecycle: "sending", pending: true });
    await typePrompt(root, "hi");
    await act(() => { sendButton(root).click(); });
    const line = root.querySelector('[role="status"]')?.textContent ?? "";
    expect(line).toBe("Sending…");
    expect(line).not.toContain("Command");
    await act(async () => { done(); await Promise.resolve(); });
  });
});
