// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { StreamView, type StreamViewMini } from "../src/ui/stream/Stream";

function need<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Missing ${label}`);
  return value;
}

const AT = 1_000_000;
const kept = { id: "fixture-zebra", text: "Fictional second note #zebra", pinned: false, createdAt: AT + 1, updatedAt: AT + 1 };
const removed = { id: "fixture-amber", text: "Fictional first note #amber", pinned: false, createdAt: AT, updatedAt: AT };
const read = (notes: (typeof kept)[]) => ({ status: "ok" as const, output: { notes }, invocation: "fixture-read" });
const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });

it("keeps Stream keyboard focus when a refreshed list disappears", async () => {
  async function scenario(outsideWins: boolean) {
    const fixture = document.createElement("div");
    const mount = document.createElement("div");
    const outside = document.createElement("button");
    outside.type = "button";
    outside.textContent = "Outside the Stream";
    fixture.append(mount, outside);
    document.body.append(fixture);
    let time = AT + 100;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => time);

    const denied = vi.fn((): never => { throw new Error("Only the two fixture list snapshots are allowed"); });
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(denied);
    let resume: (() => void) | undefined;
    const held = new Promise<ReturnType<typeof read>>((resolve) => { resume = () => resolve(read([kept])); });
    let reads = 0;
    const invoke = vi.fn(async (action: string, input: { limit?: number }, options: { waitMs?: number }) => {
      if (action !== "notes.list.v1" || input.limit !== 500 || options.waitMs !== 0 || reads >= 2) return denied();
      reads++;
      return reads === 1 ? read([removed, kept]) : await held;
    });
    const subscriptions = new Set<"settings" | "room">();
    const mini = {
      settings: { labsStream: true },
      context: { workspace: "fixture-workspace" },
      on(event: string) {
        if (event !== "settings" && event !== "room") return denied();
        subscriptions.add(event);
        return () => { subscriptions.delete(event); };
      },
      invoke,
      request: denied,
    } as unknown as StreamViewMini;
    const lists = () => need(mount.querySelector<HTMLUListElement>(".st-lists"), "lists");
    const button = (name: string) => need(lists().querySelector<HTMLButtonElement>(`button[aria-label='${name}']`), name);
    const shown = () => [...mount.querySelectorAll(".st-text")].map((e) => e.textContent);
    try {
      await act(() => render(<StreamView mini={mini} now={() => time} />, mount));
      await settle();
      const all = button("All, 2 entries");
      const amber = button("#amber, 1 entry");
      const zebra = button("#zebra, 1 entry");
      expect(reads).toBe(1);
      expect(all.tabIndex).toBe(0);
      all.focus();
      const next = new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true });
      await act(() => { all.dispatchEvent(next); });
      expect(next.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(amber);
      await act(() => { amber.click(); });
      expect(amber.getAttribute("aria-pressed")).toBe("true");
      expect(document.activeElement).toBe(amber);
      expect(shown()).toEqual([removed.text]);

      time += 6_000;
      await act(() => { window.dispatchEvent(new Event("focus")); });
      expect(reads).toBe(2);
      expect(amber.isConnected).toBe(true);
      expect(document.activeElement).toBe(amber);
      if (outsideWins) {
        outside.focus();
        expect(document.activeElement).toBe(outside);
      }
      await act(async () => { resume?.(); await held; });
      await settle();

      expect(amber.isConnected).toBe(false);
      expect(button("All, 1 entry")).toBe(all);
      expect(button("#zebra, 1 entry")).toBe(zebra);
      expect(all.getAttribute("aria-pressed")).toBe("true");
      expect(all.tabIndex).toBe(0);
      expect(shown()).toEqual([kept.text]);
      expect(mount.querySelector("a")).toBeNull();
      expect(invoke.mock.calls).toEqual([
        ["notes.list.v1", { limit: 500 }, { waitMs: 0 }],
        ["notes.list.v1", { limit: 500 }, { waitMs: 0 }],
      ]);
      expect(denied).not.toHaveBeenCalled();
      const focusedAsExpected = document.activeElement === (outsideWins ? outside : all);
      await act(() => render(null, mount));
      expect(subscriptions.size).toBe(0);
      return focusedAsExpected;
    } finally {
      await act(() => render(null, mount));
      resume?.();
      fixture.remove();
      clock.mockRestore();
      fetch.mockRestore();
    }
  }

  expect(await scenario(true), "A connected outside control keeps deliberate focus").toBe(true);
  expect(await scenario(false), "The surviving All button receives focus after the focused tag disappears").toBe(true);
});
