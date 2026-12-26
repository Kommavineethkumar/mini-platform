// A pad on the paired phone (`mini.phone`, CONTRACT § 5 "A pad on the phone").
import { describe, expect, it, vi } from "vitest";
import { PAD_BUTTONS_MAX, PAD_NOTES_MAX, padOffers, parsePadPress, parsePhonePad } from "@mini/types/phonePad";
import { readyMini, tick } from "./harness";

const shows = (fromApp: { type?: string; pad?: unknown }[]) => fromApp.filter((m) => m.type === "phone.show").map((m) => m.pad);

describe("the checks (shared with the shell and Remote)", () => {
  it("keeps what it knows, cleans the words and drops the rest", () => {
    expect(parsePhonePad({ title: " Launch\n plan\u202e ", line: "Why now", step: { at: 3, of: 12 }, back: true, next: false, notes: "One\r\n\r\n\r\n\r\ntwo\u0007", params: { x: 1 } }))
      .toEqual({ title: "Launch plan", line: "Why now", step: { at: 3, of: 12 }, back: true, next: false, notes: "One\n\ntwo" });
    for (const bad of [null, "x", [], {}, { title: " " }, { title: 4 }]) expect(parsePhonePad(bad)).toBeNull();
  });
  it("leaves out a step or a button that is not one", () => {
    for (const step of [{ at: 0, of: 3 }, { at: 4, of: 3 }, { at: 1.5, of: 3 }, "3/12"]) expect(parsePhonePad({ title: "T", step })).toEqual({ title: "T" });
    expect(parsePhonePad({ title: "T", buttons: [{ id: "hand", label: "Raise hand", on: false }, { id: "hand", label: "Again" }, { id: "next", label: "Mine" }, { id: "a b", label: "x" }, { id: "x" }, null] })?.buttons)
      .toEqual([{ id: "hand", label: "Raise hand", on: false }]);
    expect(parsePhonePad({ title: "T", buttons: Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, label: "B" })) })?.buttons).toHaveLength(PAD_BUTTONS_MAX);
  });
  it("cuts long notes and says so", () => {
    const cut = parsePhonePad({ title: "T", notes: "é".repeat(PAD_NOTES_MAX + 50) })?.notes ?? "";
    expect(cut).toHaveLength(PAD_NOTES_MAX);
    expect(cut.endsWith("…")).toBe(true);
  });
  it("offers only what can be pressed now", () => {
    const pad = { title: "T", back: false, next: true, buttons: [{ id: "hand", label: "Hand" }] };
    expect(["back", "next", "hand", "other"].map((p) => padOffers(pad, p))).toEqual([false, true, true, false]);
    for (const bad of ["", "a b", "x".repeat(41), 4, null]) expect(parsePadPress(bad)).toBeNull();
  });
});

describe("mini.phone over the bridge", () => {
  it("says the pad once per change, and null when it ends", async () => {
    const { mini, shell } = await readyMini();
    const pad = { title: "Launch", step: { at: 1, of: 3 }, next: true };
    mini.phone.show(pad);
    mini.phone.show({ ...pad });
    mini.phone.show({ ...pad, step: { at: 2, of: 3 } });
    mini.phone.show(null);
    mini.phone.show(null);
    await tick(5);
    expect(shows(shell.fromApp)).toEqual([pad, { ...pad, step: { at: 2, of: 3 } }, null]);
  });
  it("hears a press while a pad shows, and none after", async () => {
    const { mini, shell } = await readyMini();
    const heard = vi.fn();
    const stop = mini.phone.onPress(heard);
    shell.send({ type: "phone.press", press: "next" });
    await tick(5);
    expect(heard).not.toHaveBeenCalled();
    mini.phone.show({ title: "Launch", next: true });
    shell.send({ type: "phone.press", press: "next" });
    shell.send({ type: "phone.press", press: "no way" });
    await tick(5);
    expect(heard.mock.calls).toEqual([["next"]]);
    stop();
    shell.send({ type: "phone.press", press: "next" });
    await tick(5);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
