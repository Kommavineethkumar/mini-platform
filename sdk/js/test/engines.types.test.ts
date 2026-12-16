// The browser engine types of @mini/types (CONTRACT § 3.6; CHANGE_REQUESTS EN5). Type-level checks (`pnpm typecheck`), plus
// the shipped Chromium pack's manifest read as an `EngineBlock` at run time.
import { readFileSync } from "node:fs";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  ENGINE_PROTOCOL,
  engineBlock,
  type EngineBlock,
  type EngineEntry,
  type EnginesList,
  type HostEvent,
  type InputEvent,
  type Manifest,
  type WebviewFrameEvent,
  type WebviewInputArgs,
  type WebviewInputEvent,
  type WebviewNavigatedEvent,
} from "@mini/types";

describe("engine types", () => {
  it("types the manifest engine block, and the shipped Chromium pack fits it", () => {
    expectTypeOf<Manifest["engine"]>().toEqualTypeOf<EngineBlock | undefined>();
    const manifest = JSON.parse(readFileSync(new URL("../../../apps/browser-chromium/manifest.json", import.meta.url), "utf8")) as Manifest;
    const block = engineBlock(manifest) as EngineBlock | undefined;
    expect(block?.protocol).toBe(ENGINE_PROTOCOL);
    expect(block?.family).toBe("chromium");
    for (const a of Object.values(block?.artifacts ?? {})) {
      expect(a?.url.startsWith("https://")).toBe(true);
      expect(a?.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it("takes exactly the input shapes the host maps (mouse, wheel, key, text, ime)", () => {
    const events: WebviewInputEvent[] = [
      { type: "mouse", action: "down", x: 1, y: 2, button: "left", buttons: 1, clickCount: 1, modifiers: 8 },
      { type: "wheel", x: 1, y: 2, deltaX: 0, deltaY: 40 },
      { type: "key", action: "down", key: "a", code: "KeyA", keyCode: 65 },
      { type: "text", text: "pasted" },
      { type: "ime", text: "かな", selectionStart: 0, selectionEnd: 2 },
      { type: "ime", text: "かな", commit: true },
    ];
    const args: WebviewInputArgs = { id: "cr_1", events };
    expect(args.events.map((e) => e.type)).toEqual(["mouse", "wheel", "key", "text", "ime", "ime"]);
    expectTypeOf<InputEvent>().toEqualTypeOf<WebviewInputEvent>();
    // @ts-expect-error no other event type exists, so an app cannot reach the engine's own protocol
    const raw: WebviewInputEvent = { type: "cdp", method: "Input.dispatchMouseEvent" };
    expect(raw).toBeTruthy();
  });

  it("types the frame and engine events an app can subscribe to, and the registry answer", () => {
    expectTypeOf<HostEvent<"webview.frame">["seq"]>().toEqualTypeOf<number>();
    expectTypeOf<HostEvent<"engine.progress">["phase"]>().toEqualTypeOf<"downloading" | "verifying" | "unpacking" | "ready" | "error">();
    expectTypeOf<HostEvent<"engine.changed">>().toHaveProperty("to");
    expectTypeOf<WebviewFrameEvent["mime"]>().toEqualTypeOf<"image/jpeg" | "image/png">();
    expectTypeOf<WebviewNavigatedEvent["canGoBack"]>().toEqualTypeOf<boolean | undefined>();
    expectTypeOf<EnginesList["engines"]>().toEqualTypeOf<EngineEntry[]>();
  });
});
