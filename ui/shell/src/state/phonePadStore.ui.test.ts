// @vitest-environment happy-dom
// The pad an app puts on the paired phone (state/phonePadStore.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lockedNow } from "./audience";
import { parseAppMessage } from "./bridgeMsg";
import { __resetPhonePadForTests, phonePadDigest, phonePadForgot, phonePadSaid, takePadFromPhone } from "./phonePadStore";
import { apps } from "./store";

vi.mock("./audience", async (real) => {
  const { signal } = await import("@preact/signals");
  return { ...(await real<typeof import("./audience")>()), lockedNow: signal(false) };
});
const locked = lockedNow as unknown as { value: boolean };

const CANVAS = "dev.mini.canvas";
const deck = { title: "Launch", step: { at: 1, of: 3 }, back: false, next: true, notes: "Say hello" };
let cmd = 0;
const press = (what: string, over: object = {}) => takePadFromPhone({ phonepad: 1, pad: phonePadDigest.value?.id, press: what, cmd: `c${++cmd}`, ...over });

beforeEach(() => { apps.value = [{ id: CANVAS, enabled: true, scope: { kind: "local" }, manifest: { id: CANVAS, name: "Canvas", capabilities: [], views: [] } }] as never; });
afterEach(() => { __resetPhonePadForTests(); locked.value = false; });

describe("what the phone gets", () => {
  it("is the newest pad, and the one before it again when that ends", () => {
    expect(phonePadDigest.value).toBeNull();
    phonePadSaid("l", CANVAS, deck, () => {});
    expect(phonePadDigest.value).toMatchObject({ v: 1, app: "Canvas", pad: deck });
    const first = phonePadDigest.value?.id;
    phonePadSaid("r", "dev.mini.gone", { title: "Session" }, () => {});
    expect(phonePadDigest.value).toMatchObject({ app: "", pad: { title: "Session" } });
    phonePadForgot("r");
    expect(phonePadDigest.value?.id).toBe(first);
    phonePadSaid("l", CANVAS, { ...deck, step: { at: 2, of: 3 } }, () => {});
    expect(phonePadDigest.value).toMatchObject({ id: first, pad: { step: { at: 2, of: 3 } } });
    phonePadSaid("l", CANVAS, null, () => {});
    expect(phonePadDigest.value).toBeNull();
  });
  it("is nothing while Mini is locked", () => {
    phonePadSaid("l", CANVAS, deck, () => {});
    locked.value = true;
    expect(phonePadDigest.value).toBeNull();
  });
});

describe("a press", () => {
  it("reaches the view once, and only for what its pad offers now", () => {
    const heard = vi.fn();
    phonePadSaid("l", CANVAS, deck, heard);
    press("next", { cmd: "same" });
    press("next", { cmd: "same" });
    press("back");
    press("anything");
    press("next", { pad: "another" });
    takePadFromPhone({ press: "next" });
    expect(heard.mock.calls).toEqual([["next"]]);
  });
  it("does nothing while Mini is locked, or once the pad is gone", () => {
    const heard = vi.fn();
    phonePadSaid("l", CANVAS, deck, heard);
    const pad = phonePadDigest.value?.id;
    locked.value = true;
    press("next", { pad });
    locked.value = false;
    phonePadForgot("l");
    phonePadSaid("l", CANVAS, deck, heard);
    press("next", { pad });
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("the app's message", () => {
  it("is checked, and null takes the pad away", () => {
    const win = {};
    const said = (pad: unknown) => parseAppMessage({ data: { mini: 1, type: "phone.show", pad }, source: win, origin: "null" } as never, win);
    expect(said({ ...deck, extra: 1 })).toEqual({ type: "phone.show", pad: deck });
    expect(said(null)).toEqual({ type: "phone.show", pad: null });
    for (const bad of [undefined, {}, "x", { title: "" }]) expect(said(bad)).toBeNull();
  });
});
