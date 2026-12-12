// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import type { SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

it.each(["refusal", "scope change"] as const)("starts one Creative session and handles %s", async outcome => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: (error?: Error) => void;
  const gate = new Promise<void>((resolve, reject) => { finish = error => error ? reject(error) : resolve(); });
  const first = vi.fn(() => gate), second = vi.fn(async () => {});
  const room = (key: string, update: typeof first) => ({
    scope: { kind: "personal", key, label: { workspace: key } }, status: "ready", update,
  } as unknown as Room<SessionInfo>);
  const original = room("original", first), next = room("other", second);
  const onOpen = vi.fn();
  const state = { entries: [], peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  const show = (target: Room<SessionInfo>) => render(<Home room={target} state={state} error={null} now={Date.now()} onOpen={onOpen} />, root);
  const title = () => root.querySelector('input[placeholder="What is it about?"]') as HTMLInputElement;
  const submit = () => (root.querySelector("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  const fill = (value: string) => { title().value = value; title().dispatchEvent(new Event("input", { bubbles: true })); };
  try {
    await act(() => show(original));
    await act(() => fill("Draft brainstorming"));
    await act(() => { submit(); if (outcome === "refusal") submit(); });
    expect(first).toHaveBeenCalledTimes(1);
    expect(onOpen).not.toHaveBeenCalled();
    if (outcome === "scope change") {
      await act(() => show(next));
      expect(title().value).toBe("");
      await act(() => fill("New workspace session"));
      await act(async () => { finish(); await gate; });
      expect(onOpen).not.toHaveBeenCalled();
      expect(title().value).toBe("New workspace session");
      await act(() => { submit(); });
      expect(second).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ title: "New workspace session" }));
      expect(onOpen).toHaveBeenCalledTimes(1);
    } else {
      await act(async () => { finish(new Error("Fixture declined to start")); await gate.catch(() => {}); });
      expect(root.textContent).toContain("Fixture declined to start");
      expect(title().value).toBe("Draft brainstorming");
    }
  } finally {
    finish();
    await gate.catch(() => {});
    await act(() => render(null, root));
    root.remove();
  }
});
