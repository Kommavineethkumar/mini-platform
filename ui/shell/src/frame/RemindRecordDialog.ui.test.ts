// @vitest-environment happy-dom
// Choosing when Mini reminds you of a made app's record (frame/RemindRecordDialog.tsx).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RemindersOf } from "../state/recordDue";
import type { CollabScope } from "@mini/types";

const state = vi.hoisted(() => ({ remindersOf: vi.fn(), setLead: vi.fn(), toast: vi.fn() }));
vi.mock("../state/recordDue", () => ({ remindersOf: state.remindersOf, setLead: state.setLead }));
vi.mock("../state/store", async (real) => ({ ...(await real<typeof import("../state/store")>()), toast: state.toast }));
const { RemindRecordDialog, hearsLine } = await import("./RemindRecordDialog");
const { remindSheet } = await import("../state/recordDueOpen");

const SARA = { id: "u1", name: "Sara Lind" }, BEN = { id: "u2", name: "Ben Ode" };
const read = (o: Partial<RemindersOf> = {}): RemindersOf => ({ title: "Renew the lease", app: "Desk", dues: ["due tomorrow"], hears: [BEN], mine: false, lead: -1, over: [7], here: false, ...o });
let root: HTMLDivElement;
const words = () => document.body.textContent ?? "";
const radios = () => [...document.querySelectorAll<HTMLInputElement>('input[name="remind-lead"]')];
const choices = () => radios().map((r) => `${r.checked ? "* " : ""}${r.closest("label")?.textContent?.trim()}`);
const press = (name: string) => act(async () => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === name); if (!b) throw new Error(`no button ${name}`); b.click(); });
async function open(answer: RemindersOf | null | Error) {
  state.remindersOf.mockImplementation(async () => { if (answer instanceof Error) throw answer; return answer; });
  remindSheet.value = { scope: { key: "ws", self: SARA } as unknown as CollabScope, app: "made.desk", key: "record:tasks:r1" } as NonNullable<typeof remindSheet.value>;
  await act(async () => { render(h(RemindRecordDialog, {}), root); });
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); state.setLead.mockResolvedValue(undefined); });
afterEach(() => { act(() => render(null, root)); root.remove(); remindSheet.value = null; vi.clearAllMocks(); });

describe("the reminders of a record", () => {
  it("say when it is due and who hears, and keep this person's own choice", async () => {
    await open(read());
    expect(words()).toContain("Reminders for Renew the lease"); expect(words()).toContain("Due tomorrow.");
    expect(words()).toContain("Mini reminds Ben on the day. You can be reminded too.");
    // A week before has gone by.
    expect(choices()).toEqual(["On the day", "The day before", "* Don't remind me"]);
    await act(async () => { radios()[1]?.click(); });
    await press("Save");
    expect(state.setLead).toHaveBeenCalledWith(expect.objectContaining({ key: "ws" }), "made.desk", "record:tasks:r1", 1);
    expect(state.toast).toHaveBeenCalledWith("Mini reminds you the day before.", { icon: "bell" });
    expect(remindSheet.value).toBeNull();
  });
  it("write nothing when nothing changed, and stay open with the reason when it could not be kept", async () => {
    await open(read({ mine: true, hears: [SARA], lead: 0 }));
    expect(choices()[0]).toBe("* On the day");
    await press("Save");
    expect(state.setLead).not.toHaveBeenCalled(); expect(remindSheet.value).toBeNull();
    state.setLead.mockRejectedValueOnce(new Error("You are offline. Try again when you are back."));
    await open(read());
    await act(async () => { radios()[0]?.click(); });
    await press("Save");
    expect(words()).toContain("You are offline. Try again when you are back."); expect(remindSheet.value).not.toBeNull();
  });
  it("offer no choice when there is none left, or nothing is due", async () => {
    await open(read({ over: [0, 1, 7] }));
    expect(words()).toContain("It is too late to be reminded for this date."); expect(radios()).toEqual([]);
    await press("Close"); expect(remindSheet.value).toBeNull();
    await open(null);
    expect(words()).toContain("Nothing is due here"); expect(radios()).toEqual([]);
  });
  it("can be read again after a failure, and say where a guest's choice is kept", async () => {
    await open(new Error("offline"));
    expect(words()).toContain("Mini could not read this");
    state.remindersOf.mockResolvedValue(read({ here: true }));
    await press("Try again");
    await act(async () => { await Promise.resolve(); });
    expect(words()).toContain("Mini keeps this on this computer");
  });
  it("name who hears in one line", () => {
    const P = (name: string) => ({ id: name, name });
    expect(hearsLine({ hears: [SARA], mine: true }, "u1")).toBe("Mini reminds you, and nobody else.");
    expect(hearsLine({ hears: [], mine: false }, "u1")).toBe("Only you are told what you choose here.");
    expect(hearsLine({ hears: [SARA, BEN], mine: true }, "u1")).toBe("Mini reminds you and Ben. Your choice changes only your own reminder.");
    expect(hearsLine({ hears: ["Al", "Bo", "Cy", "Di"].map(P), mine: false }, "u1")).toBe("Mini reminds Al, Bo and 2 others on the day. You can be reminded too.");
  });
});
