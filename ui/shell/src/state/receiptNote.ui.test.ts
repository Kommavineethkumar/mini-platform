// @vitest-environment happy-dom
// The data receipt's palette command and quiet end-of-day note (labs.receipt, core setting receipt.dailyNote).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { labReceipt } from "./labs";
import { NOTE_DAY_KEY, __resetReceiptNoteForTests, maybeNote, receiptDailyNote, showReceipt } from "./receiptNote";
import { RECEIPT_COMMANDS, RECEIPT_PALETTE_COMMANDS, RECEIPT_SHOW } from "../frame/receiptCommands";
import { layout, paletteOpen, route, toasts } from "./store";

const evening = new Date(2026, 11, 3, 19, 0).getTime();

beforeEach(() => { localStorage.clear(); toasts.value = []; __resetReceiptNoteForTests(); vi.spyOn(document, "hasFocus").mockReturnValue(true); });
afterEach(() => { labReceipt.value = false; vi.restoreAllMocks(); });

it("the palette lists Show today's data receipt only with the lab on, and it opens Settings on the receipt", () => {
  const cmd = RECEIPT_PALETTE_COMMANDS.find((c) => c.name === RECEIPT_SHOW)!;
  expect(cmd.title).toBe("Show today's data receipt");
  expect(cmd.available()).toBe(false);
  RECEIPT_COMMANDS[RECEIPT_SHOW]!();
  expect(layout.value.items.some((i) => i.viewId === "settings")).toBe(false); // off: nothing happens
  labReceipt.value = true;
  expect(cmd.available()).toBe(true);
  paletteOpen.value = true;
  RECEIPT_COMMANDS[RECEIPT_SHOW]!();
  expect(paletteOpen.value).toBe(false);
  expect(route.value).toBe("settings/privacy");
  const item = layout.value.items.find((i) => i.viewId === "settings")!;
  expect(item.params).toMatchObject({ sub: "privacy", row: "receipt" });
});

it("the end-of-day note shows once a day after 6 pm, only when turned on, and opens the receipt", () => {
  labReceipt.value = true;
  expect(maybeNote(evening)).toBe(false); // off by default
  receiptDailyNote.value = true;
  expect(maybeNote(new Date(2026, 11, 3, 9, 0).getTime())).toBe(false); // too early
  expect(maybeNote(evening)).toBe(true);
  expect(localStorage.getItem(NOTE_DAY_KEY)).toBe("2026-12-03");
  expect(maybeNote(evening + 60_000)).toBe(false); // once a day
  const t = toasts.value.at(-1)!;
  expect(t.text).toBe("Your data receipt is ready.");
  expect(t.action).toBe("Show");
  labReceipt.value = false;
  expect(maybeNote(evening + 86_400_000)).toBe(false); // lab off: never
  showReceipt();
  expect(route.value).toBe("settings/privacy");
});
