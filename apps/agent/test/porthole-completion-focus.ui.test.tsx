// @vitest-environment happy-dom
// Passive view state only. No run is started or stopped, and no browser action is available.
import type { ComponentChildren, JSX } from "preact";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PortholeCard } from "../src/ui/Porthole";

const blocked = vi.hoisted(() => () => { throw new Error("Unexpected Porthole action"); });
vi.mock("../src/ui/images", () => ({ imageFromOutput: blocked }));
vi.mock("@mini/kit", () => {
  const Button = ({ children, label, class: css, onClick, disabled }: {
    children?: ComponentChildren; class?: string; label?: string; disabled?: boolean;
    onClick?: JSX.MouseEventHandler<HTMLButtonElement>;
  }) => <button type="button" class={css} aria-label={label} disabled={disabled} onClick={onClick}>{children}</button>;
  return { Button, IconButton: Button, Icon: () => null, frameHidden: (doc: Document) => doc.documentElement.hasAttribute("data-frame-hidden") };
});

type Props = Parameters<typeof PortholeCard>[0];
let root: HTMLElement;
let outside: HTMLButtonElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  outside = document.body.appendChild(document.createElement("button"));
  outside.textContent = "Outside the run card";
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
});
afterEach(async () => {
  await act(() => render(null, root));
  document.documentElement.removeAttribute("data-frame-hidden");
  outside.remove();
  root.remove();
  vi.restoreAllMocks();
});

it.each(["owned", "outside", "replaced", "parked", "no current card"] as const)(
  "handles passive Porthole completion with %s focus context",
  async context => {
    const now = Date.now();
    const run = { id: "run-a", conversationId: "chat", status: "running", title: "Fixture run", startedAt: now - 1000, steps: [], segments: [] };
    const c = { stop: vi.fn(blocked), mini: { invoke: vi.fn(blocked) } };
    const update = (s: unknown) => act(() => render(<PortholeCard c={c as unknown as Props["c"]} s={s as Props["s"]} />, root));
    await update({ conv: { id: "chat" }, session: { running: true, runId: run.id }, runs: { [run.id]: run }, actions: [] });
    const stop = root.querySelector<HTMLButtonElement>("button.ph-stop");
    const title = root.querySelector<HTMLButtonElement>("button.ph-title");
    if (!stop || !title) throw new Error("Missing fixture run card");
    stop.focus();
    expect(document.activeElement).toBe(stop);
    if (context === "outside") {
      outside.focus();
      expect(document.activeElement).toBe(outside);
    }
    if (context === "parked") document.documentElement.setAttribute("data-frame-hidden", "");
    const id = context === "replaced" ? "run-b" : run.id;
    await update({
      conv: { id: "chat", lastRunId: context === "no current card" ? undefined : id },
      session: { running: false }, actions: [],
      runs: { [id]: { ...run, id, status: "done", endedAt: now } },
    });
    expect(stop.isConnected).toBe(false);
    if (context === "no current card") expect(title.isConnected).toBe(false);
    else expect(root.querySelector("button.ph-title")).toBe(title);
    expect(document.activeElement).toBe(context === "owned" ? title : context === "outside" ? outside : document.body);
    expect(c.stop).not.toHaveBeenCalled();
    expect(c.mini.invoke).not.toHaveBeenCalled();
  },
);
