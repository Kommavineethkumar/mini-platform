// @vitest-environment happy-dom
// The pad an app puts on the paired phone: the wire both ends share (src/phonepad.ts) and the card (ui/PhonePad.tsx).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeSnapshot } from "../src/model";
import { PHONEPAD_STATUS, padCommand, padItem, parsePadDigest, parsePadWire, type PadDigest, type PadWire } from "../src/phonepad";
import type { RemoteCommandResult } from "../src/protocol";
import { PhonePad } from "../src/ui/PhonePad";

const digest = (over: Partial<PadDigest["pad"]> = {}, id = "p-1"): PadDigest => ({
  v: 1, id, app: "Canvas", pad: { title: "Launch plan", line: "Why now", step: { at: 3, of: 12 }, back: true, next: true, notes: "Say hello.\nThen the numbers.", ...over },
});

describe("the wire", () => {
  it("carries a press as a core focus that opens nothing, and reads only that shape back", () => {
    const w: PadWire = { phonepad: 1, pad: "p-1", press: "next", cmd: "c1" };
    expect(padCommand(w)).toEqual({ op: "focus_app", appId: "core", viewId: "phonepad", openIfClosed: false, target: "host", params: w });
    expect(parsePadWire({ ...w, extra: 1 })).toEqual(w);
    for (const bad of [null, {}, { ...w, phonepad: 2 }, { ...w, pad: "a b" }, { ...w, press: "go go" }, { ...w, cmd: "" }]) expect(parsePadWire(bad)).toBeNull();
  });
  it("is taken out of the status items, so the top bar never shows it", () => {
    const other = { appId: "dev.mini.mail", appName: "Mail", text: "3" };
    const snap = normalizeSnapshot({ shell: { statusItems: [other, padItem(digest())] } });
    expect(snap.phonepad).toEqual(digest());
    expect(snap.shell.statusItems).toEqual([other]);
    expect(normalizeSnapshot({ shell: { statusItems: [{ appId: PHONEPAD_STATUS, phonepad: { v: 1, id: "p-1", pad: {} } }] } }).phonepad).toBeNull();
    expect(parsePadDigest({ ...digest(), id: "no id" })).toBeNull();
  });
});

describe("the card", () => {
  let root: HTMLElement, sent: PadWire[], n: number, answer: RemoteCommandResult;
  const send = async (p: PadWire) => { sent.push(p); return answer; };
  const show = (d: PadDigest | null, online = true) => act(async () => { render(<PhonePad digest={d} online={online} send={send} newId={() => `c${++n}`} />, root); });
  const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent === name) as HTMLButtonElement;
  beforeEach(() => { root = document.createElement("div"); document.body.append(root); sent = []; n = 0; answer = { ok: true, status: "ok" } as RemoteCommandResult; });
  afterEach(() => { act(() => { render(null, root); }); root.remove(); vi.unstubAllGlobals(); });

  it("shows nothing until an app puts a pad there", async () => {
    await show(null);
    expect(root.innerHTML).toBe("");
  });
  it("says where the talk is, with the notes, and sends which button was pressed", async () => {
    await show(digest());
    expect(root.querySelector("section")?.getAttribute("aria-label")).toBe("Canvas: Launch plan");
    expect(root.querySelector(".pp-at")?.textContent).toBe("3 of 12");
    expect(root.querySelector(".pp-title")?.textContent).toBe("Why now");
    expect(root.querySelector(".pp-notes")?.textContent).toBe("Say hello.\nThen the numbers.");
    await act(async () => { button("Next").click(); });
    await act(async () => { button("Back").click(); });
    expect(sent).toEqual([{ phonepad: 1, pad: "p-1", press: "next", cmd: "c1" }, { phonepad: 1, pad: "p-1", press: "back", cmd: "c2" }]);
  });
  it("cannot go past the ends, or press while the computer is away", async () => {
    await show(digest({ next: false }));
    expect(button("Next").disabled).toBe(true);
    expect(button("Back").disabled).toBe(false);
    await show(digest(), false);
    expect([button("Next").disabled, button("Back").disabled]).toEqual([true, true]);
    expect(root.querySelector("[role=status]")?.textContent).toBe("Waiting for your computer.");
  });
  it("draws an app's own buttons, and a switch says how it stands", async () => {
    await show(digest({ back: undefined, next: undefined, buttons: [{ id: "hand", label: "Raise hand", on: true }, { id: "clap", label: "Clap" }] }));
    expect(root.querySelector(".pp-steps")).toBeNull();
    expect(button("Raise hand").getAttribute("aria-pressed")).toBe("true");
    expect(button("Clap").hasAttribute("aria-pressed")).toBe(false);
    await act(async () => { button("Clap").click(); });
    expect(sent[0].press).toBe("clap");
  });
  it("says why when the computer refused, and lets go of it with the next pad", async () => {
    answer = { ok: false, status: "denied", error: { code: "forbidden", message: "This command is outside your paired access scope." } } as RemoteCommandResult;
    await show(digest());
    await act(async () => { button("Next").click(); });
    expect(root.querySelector("[role=status]")?.textContent).toBe("This command is outside your paired access scope.");
    await show(digest({}, "p-2"));
    expect(root.querySelector("[role=status]")?.textContent).toBe("");
  });
  it("keeps the phone's screen on only while a pad shows", async () => {
    const release = vi.fn(async () => {}), request = vi.fn(async () => ({ release }));
    vi.stubGlobal("navigator", { wakeLock: { request } });
    await show(digest());
    await show(digest({ step: { at: 4, of: 12 } }));
    expect(request).toHaveBeenCalledTimes(1);
    await show(null);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
