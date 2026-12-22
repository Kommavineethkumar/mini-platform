// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import type { Kv } from "@mini/sdk";
import { AnnotateLayer } from "../src/AnnotateLayer";
import { storedQueue } from "../src/annotate";
import type { ShapeId } from "../src/model";

const sdk = vi.hoisted(() => ({
  call: vi.fn(async () => { throw new Error("Unexpected Agent call"); }),
  openView: vi.fn(() => { throw new Error("Unexpected Agent view"); }),
  toast: vi.fn(() => { throw new Error("Unexpected toast"); }),
}));
vi.mock("@mini/sdk", () => ({ MiniApiError: Error, mini: { call: sdk.call, ui: { openView: sdk.openView, toast: sdk.toast } } }));

let host: HTMLDivElement;
beforeEach(() => { vi.clearAllMocks(); host = document.createElement("div"); document.body.append(host); });
afterEach(() => { render(null, host); host.remove(); });

it.each(["tray", "outside", "composing", "keyCode 229"])("handles Escape while focus belongs to %s", async (mode) => {
  const shape = "fx:1" as ShapeId;
  const target = { shape, label: "Fixture shape", kind: "rect" as const, rect: { x: 5, y: 5, w: 80, h: 50 } };
  const stored = storedQueue([{ ...target, id: "q1", n: 1, text: "Fixture annotation", created: 1, checked: true }]);
  const get = vi.fn(async (_key: string, _workspace?: string) => stored);
  const unexpected = vi.fn(async () => { throw new Error("Unexpected storage operation"); });
  const kv: Kv = { get: <T,>(key: string, workspace?: string) => get(key, workspace) as Promise<T>, set: unexpected, delete: unexpected, list: unexpected, compareExchange: unexpected };
  const onError = vi.fn(), onComposeClose = vi.fn();
  const foreground = vi.spyOn(document, "hasFocus").mockReturnValue(true);
  const outside = document.createElement("button");
  document.body.append(outside);
  try {
    await act(async () => { render(<AnnotateLayer storage={{ kv, workspace: "ws_fixture", key: "fixture_queue" }}
      composeFor={null} onComposeClose={onComposeClose} describe={() => target}
      vp={{ x: 0, y: 0, zoom: 1 }} stageWidth={() => 800} pinsRef={() => {}} placePins={() => {}} onError={onError} />, host); });
    await vi.waitFor(() => expect(host.querySelector("button.annot-pill")).not.toBeNull());
    const disclosure = host.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"][aria-expanded="false"]');
    if (!disclosure) throw new Error(`Missing queued annotation disclosure: ${host.textContent}`);
    await act(() => disclosure.click());
    const tray = host.querySelector('.annot-tray[role="dialog"]');
    const remove = tray?.querySelector<HTMLButtonElement>('button[aria-label="Remove #1"]');
    if (!tray || !remove) throw new Error("Missing annotation tray control");
    const active = mode === "outside" ? outside : remove;
    active.focus();
    expect(document.activeElement).toBe(active);
    const keydown = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true, isComposing: mode === "composing" });
    if (mode === "keyCode 229") Object.defineProperty(keydown, "keyCode", { value: 229 });
    await act(() => { active.dispatchEvent(keydown); });
    const staysOpen = mode === "composing" || mode === "keyCode 229";
    expect(tray.isConnected).toBe(staysOpen);
    expect(remove.isConnected).toBe(staysOpen);
    expect(host.querySelector('button[aria-haspopup="dialog"]')).toBe(disclosure);
    expect(disclosure.getAttribute("aria-expanded")).toBe(String(staysOpen));
    expect(document.activeElement).toBe(mode === "tray" ? disclosure : active);
    expect(get).toHaveBeenCalledExactlyOnceWith("fixture_queue", "ws_fixture");
    expect(unexpected).not.toHaveBeenCalled();
    expect(sdk.call).not.toHaveBeenCalled();
    expect(sdk.openView).not.toHaveBeenCalled();
    expect(sdk.toast).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(onComposeClose).not.toHaveBeenCalled();
  } finally {
    outside.remove();
    foreground.mockRestore();
  }
});
