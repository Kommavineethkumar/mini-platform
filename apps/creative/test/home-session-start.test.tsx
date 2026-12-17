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
  const title = () => root.querySelector('form.new input') as HTMLInputElement;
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
      await act(() => fill("New workspace session"));
      await act(async () => { finish(); await gate; });
      expect(onOpen).not.toHaveBeenCalled();
      expect(title().value).toBe("New workspace session");
      await act(() => { submit(); });
      expect(second).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ title: "New workspace session" }));
      expect(onOpen).toHaveBeenCalledTimes(1);
    } else {
      await act(async () => { finish(new Error("Fixture declined to start")); await gate.catch(() => {}); });
      expect(root.textContent).toContain("Could not start. Try again.");
      expect(title().value).toBe("Draft brainstorming");
    }
  } finally {
    finish();
    await gate.catch(() => {});
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["Search sessions", "Search then leave its field", "a parked frame", "the original start button"] as const)("handles a delayed start refusal with focus on %s", async nextFocus => {
  const root = document.body.appendChild(document.createElement("div"));
  let finish!: (error: Error) => void;
  const gate = new Promise<void>((_, reject) => { finish = error => reject(error); });
  const update = vi.fn(() => gate);
  const room = { scope: { kind: "personal", key: "fixture", label: { workspace: "fixture" } }, status: "live", update } as unknown as Room<SessionInfo>;
  const now = 1_800_000_000_000;
  const entries = Array.from({ length: 20 }, (_, i) => ({
    id: `session-${i}`, seq: i + 1, by: "me", at: now - 2000 - i,
    value: { title: `Weekly plans ${i}`, kind: "brainstorm" as const, by: { id: "me", name: "Inez" }, at: now - 2000 - i },
  }));
  const state: CollabRoomState<SessionInfo, unknown> = { entries, arrangement: {}, peers: [], status: "live", readOnly: false };
  const onOpen = vi.fn();
  try {
    await act(() => render(<Home room={room} state={state} error={null} now={now} onOpen={onOpen} />, root));
    const title = root.querySelector<HTMLInputElement>("form.new input");
    const start = root.querySelector<HTMLButtonElement>("form.new button.start-go");
    const search = root.querySelector<HTMLInputElement>("search.session-search input");
    if (!title || !start || !search) throw new Error("Missing mounted Home form/search");
    await act(() => {
      title.value = "Outing draft";
      title.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(() => {
      start.focus();
      root.querySelector("form.new")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ title: "Outing draft" }));
    expect(start.disabled).toBe(true);

    if (nextFocus === "Search sessions" || nextFocus === "Search then leave its field") {
      await act(() => {
        search.focus();
        search.value = "Weekly";
        search.dispatchEvent(new Event("input", { bubbles: true }));
        search.setSelectionRange(1, 3);
      });
      expect(document.activeElement).toBe(search);
      if (nextFocus === "Search then leave its field") await act(() => search.blur());
    } else if (nextFocus === "a parked frame") {
      document.documentElement.setAttribute("data-frame-hidden", "");
    }
    const active = document.activeElement;
    await act(async () => { finish(new Error("Fixture declined to start")); await gate.catch(() => {}); });
    expect(root.textContent).toContain("Could not start. Try again.");
    expect(title.value).toBe("Outing draft");
    expect(start.disabled).toBe(false);
    expect(onOpen).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledOnce();
    if (nextFocus === "Search sessions" || nextFocus === "Search then leave its field") expect(search.value).toBe("Weekly");
    if (nextFocus === "Search sessions") expect([search.selectionStart, search.selectionEnd]).toEqual([1, 3]);
    expect(document.activeElement).toBe(nextFocus === "the original start button" ? title : active);
  } finally {
    document.documentElement.removeAttribute("data-frame-hidden");
    finish(new Error("fixture completed"));
    await gate.catch(() => {});
    await act(() => render(null, root));
    root.remove();
  }
});
