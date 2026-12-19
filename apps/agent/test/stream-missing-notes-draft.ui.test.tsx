// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { StreamView, type StreamViewMini } from "../src/ui/stream/Stream";

function need<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Missing ${label}`);
  return value;
}

it("does not offer posting while Notes is missing and a local Stream draft is retained", async () => {
  const mount = document.createElement("div");
  document.body.append(mount);
  const denied = vi.fn((): never => { throw new Error("Only the three synthetic list reads are permitted"); });
  const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(denied);
  const draft = "Fictional scratch wording";
  let time = 1_000_000;
  const clock = vi.spyOn(Date, "now").mockImplementation(() => time);
  const now = () => time;
  const ok = { status: "ok" as const, output: { notes: [] }, invocation: "fictional-list" };
  const missing = Object.assign(new Error("Fictional missing Notes view"), { code: "not_found" });
  let reads = 0;
  const invoke = vi.fn(async (action: string, input: { limit?: number }, options: { waitMs?: number }) => {
    if (action !== "notes.list.v1" || input.limit !== 500 || options.waitMs !== 0 || reads >= 3) return denied();
    reads++;
    if (reads === 2) throw missing;
    return ok;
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
  const box = () => need(mount.querySelector<HTMLTextAreaElement>(".st-composer textarea"), "Stream draft");
  const post = () => need(mount.querySelector<HTMLButtonElement>(".st-composer button[type='submit']"), "Post button");
  const hint = () => {
    const cue = need(mount.querySelector<HTMLElement>(".st-composer .st-hint"), "draft hint");
    expect(box().getAttribute("aria-describedby")).toBe(cue.id);
    return cue.textContent ?? "";
  };
  const settle = () => act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); });
  const refresh = async () => {
    time += 6_000;
    await act(() => { window.dispatchEvent(new Event("focus")); });
    await settle();
  };
  try {
    await act(() => render(<StreamView mini={mini} now={now} />, mount));
    await settle();
    const orig = box();
    expect(reads).toBe(1);
    expect(orig.disabled).toBe(false);
    expect(post().disabled).toBe(true);
    expect(hint()).toContain("Enter posts.");
    await act(() => {
      orig.value = draft;
      orig.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(orig.value).toBe(draft);
    expect(post().disabled).toBe(false);
    expect(invoke.mock.calls.map(([action]) => action)).toEqual(["notes.list.v1"]);
    expect(mount.querySelector(".st-entry")).toBeNull();

    await refresh();
    expect(reads).toBe(2);
    expect(box()).toBe(orig);
    expect(orig.value).toBe(draft);
    expect(orig.disabled).toBe(true);
    expect(post().disabled).toBe(true);
    expect(mount.querySelector('.st-note[role="status"]')?.textContent).toContain("Notes is not installed here.");
    const unavailableHint = hint();

    await refresh();
    expect(box()).toBe(orig);
    expect(orig.value).toBe(draft);
    expect(orig.disabled).toBe(false);
    expect(post().disabled).toBe(false);
    expect(hint()).toContain("Enter posts.");
    expect(mount.querySelector(".st-entry")).toBeNull();
    expect(invoke.mock.calls).toEqual([
      ["notes.list.v1", { limit: 500 }, { waitMs: 0 }],
      ["notes.list.v1", { limit: 500 }, { waitMs: 0 }],
      ["notes.list.v1", { limit: 500 }, { waitMs: 0 }],
    ]);
    expect(denied).not.toHaveBeenCalled();
    await act(() => render(null, mount));
    expect(subscriptions.size).toBe(0);
    expect(unavailableHint, "A disabled draft must not announce an available posting shortcut").not.toContain("Enter posts.");
  } finally {
    await act(() => render(null, mount));
    mount.remove();
    fetch.mockRestore();
    clock.mockRestore();
  }
});
