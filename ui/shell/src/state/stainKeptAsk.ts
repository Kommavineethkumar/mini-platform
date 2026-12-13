// Stain (Labs, off by default; round eighty, a press on a mark opens what Stain kept). A press on a mark in a Notes or Editor
// Preview asks Mini's window to show "What Stain kept" focused on that value (frame/stainNotes.ts checks the ask first). This
// holds the one open ask, and lets the relay hear that a Forget in the sheet went through, so it asks the Agent again.
// A press only shows: it forgets nothing.
//
// The marks come from the Agent's own kept list, not from Mini's origin index, so a Forget in the sheet also asks the Agent,
// as the person, to forget that value for its site (`agent.stain.carried.forget.v1`, apps/agent/src/core/stain-notes.ts),
// and only then tells the relay, so its new answer leaves the mark out. Nothing leaves Mini.
// Round eighty-one: Forget all asks the Agent to forget every value it kept for this workspace (`{ all: true }`), then tells
// the relay, so every mark leaves the open notes and files.
// Round ninety-two: the sheet a press opened offers "Forget this value" for the pressed value whether or not the list has it.
// It asks only the Agent (the same action, `{value, origin}`), and only with the lab on when it reads the switch again; the
// relay is told only once the Agent forgot it, so a mark leaves only after the forget went through.
// Round ninety-five: that forget asks with `undo: true`, so the Agent keeps what it removed for a short while and answers an
// id; the sheet's Undo asks `agent.stain.carried.restore.v1` with it (again only with the lab on), and the relay is told
// only once the Agent put the value back, so its marks come back in the open notes and files.
// Round one hundred and ninety-one: a row's Forget and Forget all ask Mini's own record and the Agent with `undo: true` too, and
// their Undo (`restoreKeptThenTell`) asks Mini's record to put back what went, then the Agent to put back its marks.
import { signal } from "@preact/signals";
import { api } from "../api/client";
import { labById, readLab } from "./labs";

/** The Agent's action that forgets a value for its site from what it wrote into Mini (only the person may call it). */
export const STAIN_FORGET_ACTION = "agent.stain.carried.forget.v1";
/** The Agent's action that undoes a "Forget this value" by the id its forget answered (only the person may call it). */
export const STAIN_RESTORE_ACTION = "agent.stain.carried.restore.v1";

/** The value a mark stands for and the site it came from, as the shell told the frame. `n` tells two asks apart. */
export interface StainKeptAsk { value: string; origin: string; n: number }

/** The sheet the window shows for a press on a mark; null while none is open. */
export const stainKeptAsk = signal<StainKeptAsk | null>(null);

let n = 0;
/** Show "What Stain kept" focused on `value` from `origin` (a second press shows it again, focused on the new value). */
export function askStainKept(value: string, origin: string): void {
  stainKeptAsk.value = { value, origin, n: ++n };
}

/** Close the sheet a press opened. */
export function closeStainKept(): void {
  stainKeptAsk.value = null;
}

/**
 * Where a Forget (or its Undo) that went through was pressed: "sheet" for Mini's own What Stain kept (a row, Forget all,
 * Forget this value, an Undo of one), "agent" for the Agent's own memory sheet, whose frame said so (`stain.forgot`).
 */
export type StainForgotFrom = "sheet" | "agent";

const forgotTaps = new Set<(from: StainForgotFrom) => void>();
/** Hear each Forget (one row or all) that went through in any "What Stain kept" sheet. Returns a function that stops it. */
export function onStainForgot(fn: (from: StainForgotFrom) => void): () => void {
  forgotTaps.add(fn);
  return () => { forgotTaps.delete(fn); };
}
/**
 * A Forget in the sheet went through. Round one hundred and ninety-four: the taps hear where it was pressed, so the Agent's
 * memory sheet is told of a Forget in What Stain kept (frame/stainForgotAgent.ts) and never of its own.
 */
export function stainForgot(from: StainForgotFrom = "sheet"): void {
  for (const fn of [...forgotTaps]) { try { fn(from); } catch (e) { console.error("[mini] stain forgot tap failed", e); } }
}

/**
 * Ask the Agent, as the person, to forget `value` from `origin` in this workspace. Answers how many entries it forgot; throws
 * when the Agent did not do it. Tells no one: the caller calls `stainForgot` once it is done.
 */
export async function forgetStainMark(value: string, origin: string): Promise<number> {
  const r = await api.invoke({ action: STAIN_FORGET_ACTION, input: { value, origin } });
  if (r.status !== "ok") throw new Error(r.status === "denied" ? r.error?.message || "The Agent did not forget it." : "The Agent did not forget it.");
  const forgot = (r.output as { forgot?: unknown } | null)?.forgot;
  return typeof forgot === "number" ? forgot : 0;
}

/**
 * After the sheet forgot a row: ask the Agent to forget the same value too, then tell the relay (whatever the Agent said, so
 * a failure there never undoes or holds up what the sheet forgot). Round one hundred and ninety-one: asked with `undo: true`,
 * so the row's Undo can bring the value's marks back too; answers the Agent's undo id, if it kept one.
 */
export async function forgetMarkThenTell(value: string | undefined, origin: string): Promise<string | undefined> {
  let undo: string | undefined;
  try {
    if (value) {
      const r = await api.invoke({ action: STAIN_FORGET_ACTION, input: { value, origin, undo: true } });
      if (r.status !== "ok") throw new Error(r.status === "denied" ? r.error?.message || "The Agent did not forget it." : "The Agent did not forget it.");
      undo = undoIdOf(r.output);
    }
  } catch (e) {
    console.warn("[mini] stain: the Agent did not forget the value", e);
  }
  stainForgot();
  return undo;
}

/**
 * After the sheet forgot everything: ask the Agent, as the person, to forget every value it kept for this workspace, then tell
 * the relay (whatever the Agent said, so a failure there never undoes or holds up what the sheet forgot). Round one hundred
 * and ninety-one: asked with `undo: true`; answers the Agent's undo id, if it kept one.
 */
export async function forgetAllMarksThenTell(): Promise<string | undefined> {
  let undo: string | undefined;
  try {
    const r = await api.invoke({ action: STAIN_FORGET_ACTION, input: { all: true, undo: true } });
    if (r.status !== "ok") throw new Error(r.status === "denied" ? r.error?.message || "The Agent did not forget them." : "The Agent did not forget them.");
    undo = undoIdOf(r.output);
  } catch (e) {
    console.warn("[mini] stain: the Agent did not forget its values", e);
  }
  stainForgot();
  return undo;
}

/**
 * Round one hundred and ninety-one, the Undo beside a row's Forget or Forget all in What Stain kept: with the lab on, ask Mini's
 * own record to put back what that forget took out (`undo`, the host's id), and only once something came back, the Agent to
 * put back the marks it forgot with it (`agent`, the id its forget answered, if any; its failure is not shown, as the forget's
 * was not), then tell the relay so the marks come back in the open notes and files. Answers "off" with the lab off and
 * "gone" when nothing came back, having asked the Agent and told no one; else how many entries came back. Throws when Mini's
 * own record did not do it, having asked the Agent and told no one.
 */
export async function restoreKeptThenTell(undo: string, agent: Promise<string | undefined> | undefined, labOnNow: () => Promise<boolean> = stainLabOn): Promise<"off" | "gone" | number> {
  if (!(await labOnNow())) return "off";
  const { restored } = await api.restoreStainKept(undo);
  if (!(typeof restored === "number" && restored > 0)) return "gone";
  try {
    const id = await agent;
    if (id && (await restoreValueMarks(id, async () => true)) === "back") return restored;
  } catch (e) {
    console.warn("[mini] stain: the Agent did not bring its values back", e);
  }
  // Mini's own record came back whatever the Agent said: the places and marks are asked again.
  stainForgot();
  return restored;
}

/** Whether the Stain lab is on now (the Agent's `labsStain`), read again on each call; off when it cannot be read. */
export async function stainLabOn(): Promise<boolean> {
  const lab = labById("stain");
  if (!lab) return false;
  try { return await readLab(lab); } catch { return false; }
}

/** The id an Undo of a forget asks with, as the Agent answered it; undefined when it answered none or something else. */
const undoIdOf = (output: unknown): string | undefined => {
  const undo = (output as { undo?: unknown } | null)?.undo;
  return typeof undo === "string" && /^stu_[a-f0-9]{16,32}$/.test(undo) ? undo : undefined;
};

/**
 * Round ninety-two, "Forget this value" from a pressed mark: with the lab on, ask the Agent, as the person, to forget `value`
 * from `origin` in this workspace, then tell the relay so the value's marks leave the open notes and files (their text is
 * never touched). Answers "off" with the lab off, having asked and told no one; once done, the id an Undo can bring the value
 * back with (round ninety-five), when the Agent kept it for one. Throws when the Agent did not forget it, having told no one,
 * so the marks stay.
 */
export async function forgetValueMarks(value: string, origin: string, labOnNow: () => Promise<boolean> = stainLabOn): Promise<"off" | { undo?: string }> {
  if (!(await labOnNow())) return "off";
  const r = await api.invoke({ action: STAIN_FORGET_ACTION, input: { value, origin, undo: true } });
  if (r.status !== "ok") throw new Error(r.status === "denied" ? r.error?.message || "The Agent did not forget it." : "The Agent did not forget it.");
  stainForgot();
  const undo = undoIdOf(r.output);
  return undo ? { undo } : {};
}

/**
 * Round ninety-five, Undo beside a "Forget this value" that went through: with the lab on, ask the Agent, as the person, to
 * put back what that forget removed, then tell the relay so the value's marks come back in the open notes and files. Answers
 * "off" with the lab off, having asked and told no one; "gone" when the Agent had nothing to put back any more (told no one);
 * "back" once done. Throws when the Agent did not do it, having told no one.
 */
export async function restoreValueMarks(undo: string, labOnNow: () => Promise<boolean> = stainLabOn): Promise<"off" | "gone" | "back"> {
  if (!(await labOnNow())) return "off";
  const r = await api.invoke({ action: STAIN_RESTORE_ACTION, input: { undo } });
  if (r.status !== "ok") throw new Error(r.status === "denied" ? r.error?.message || "The Agent did not bring it back." : "The Agent did not bring it back.");
  const restored = (r.output as { restored?: unknown } | null)?.restored;
  if (typeof restored !== "number" || restored <= 0) return "gone";
  // The relay asks the Agent again whenever what it keeps changed, a value put back as much as one forgotten.
  stainForgot();
  return "back";
}
