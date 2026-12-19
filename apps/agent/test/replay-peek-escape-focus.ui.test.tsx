// @vitest-environment happy-dom
import { render } from "preact";
import { useState } from "preact/hooks";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { BranchInfo, Conversation } from "../src/core/types";
import { ReplayBranchPeek } from "../src/ui/ReplayBranchPeek";

function need<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Missing ${label}`);
  return value;
}

it("returns focus after Escape from Replay's read-only branch look", async () => {
  async function scenario(mode: "close" | "outside" | "escape") {
    const host = document.createElement("div");
    document.body.append(host);
    const closed = vi.fn();
    const denied = vi.fn((): never => { throw new Error("This fixture does not switch, read files, compare, rewind or fetch"); });
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(denied);
    const shown: BranchInfo = {
      id: "fixture-on-screen", label: "On screen", createdAt: 1, updatedAt: 1,
      items: [{ id: "fixture-a", kind: "user", text: "Fictional current turn", at: 1 }], history: [],
    };
    const aside: BranchInfo = {
      id: "fixture-aside", label: "Sketch", createdAt: 1, updatedAt: 1,
      items: [{ id: "fixture-b", kind: "user", text: "Fictional earlier sketch", at: 1 }], history: [],
    };
    const conv: Conversation = {
      id: "fixture-chat", title: "Fictional chat", createdAt: 1, updatedAt: 1,
      items: shown.items, history: [], branches: [shown, aside], activeBranchId: shown.id,
    };
    const before = JSON.stringify(conv);
    function Fixture({ available }: { available: boolean }) {
      const [open, setOpen] = useState(false);
      const [fakeLocal] = useState(() => ({
        closeReplayPeek() { closed(); setOpen(false); },
        replayPeekSwitch: denied,
        replayPeekFiles: denied,
      }));
      const replayPeek = open && available ? { convId: conv.id, branchId: aside.id, runs: {}, n: 1 } : undefined;
      return (
        <>
          <button type="button" data-fixture="opener" aria-label="Look at Sketch in Replay without switching" onClick={() => setOpen(true)}>Look</button>
          <button type="button" data-fixture="outside">Outside the Look</button>
          <ReplayBranchPeek c={fakeLocal} s={replayPeek ? { replayPeek } : {}} conv={conv} locked />
        </>
      );
    }
    const draw = (available: boolean) => act(() => render(<Fixture available={available} />, host));
    const peek = () => host.querySelector<HTMLElement>(".ag-replay-peek");
    const opener = () => need(host.querySelector<HTMLButtonElement>('button[data-fixture="opener"]'), "opener");
    const outside = () => need(host.querySelector<HTMLButtonElement>('button[data-fixture="outside"]'), "outside control");
    try {
      await draw(true);
      expect(peek()).toBeNull();
      const look = opener();
      look.focus();
      expect(document.activeElement).toBe(look);
      await act(() => { look.click(); });
      const panel = need(peek(), "read-only branch panel");
      expect(document.activeElement).toBe(panel);
      expect(panel.querySelector("h3")?.textContent).toBe("The branch “Sketch”, set aside");
      expect(panel.textContent).toContain("Fictional earlier sketch");
      expect(panel.textContent).toContain("looking without switching");
      const buttons = [...panel.querySelectorAll("button")];
      expect(buttons.map((button) => button.textContent?.trim())).toEqual(["Switch to this branch", "Close"]);
      expect(buttons[0]?.disabled).toBe(true);

      const external = outside();
      if (mode === "outside") {
        external.focus();
        expect(document.activeElement).toBe(external);
        await draw(false);
        expect(closed).not.toHaveBeenCalled();
      } else if (mode === "close") {
        const close = need(buttons.find((button) => button.textContent?.trim() === "Close") ?? null, "Close");
        close.focus();
        await act(() => { close.click(); });
        expect(closed).toHaveBeenCalledTimes(1);
      } else {
        const escapeKey = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
        await act(() => { panel.dispatchEvent(escapeKey); });
        expect(escapeKey.defaultPrevented).toBe(true);
        expect(closed).toHaveBeenCalledTimes(1);
      }

      expect(peek()).toBeNull();
      expect(panel.isConnected).toBe(false);
      expect(opener()).toBe(look);
      expect(JSON.stringify(conv)).toBe(before);
      expect(denied).not.toHaveBeenCalled();
      return document.activeElement === (mode === "outside" ? external : look);
    } finally {
      await act(() => render(null, host));
      host.remove();
      fetch.mockRestore();
    }
  }

  await scenario("close");
  expect(await scenario("outside"), "The deliberate outside focus is preserved").toBe(true);
  expect(await scenario("escape"), "Escape restores the original connected Look button").toBe(true);
});
