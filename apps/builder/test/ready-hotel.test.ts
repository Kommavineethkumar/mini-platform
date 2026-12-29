// @vitest-environment happy-dom
// Guest rooms, a ready-made app: which rooms are ready, what guests asked for and what was found, used as its plan says under DONE WHEN.
import type { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { findReady } from "../src/core/ready";
import { composePage } from "../src/core/ready/made";
import hotel from "../src/core/ready/pages/hotel";
import { openApp } from "./smokeRun";

type Row = Record<string, unknown> & { id: string };
interface Table { add(v: object): Row; all(): Row[]; get(id: string): Row | null; update(id: string, v: object): void }
type Kept = Record<"rooms" | "asks" | "things", Table>;
const day = (n: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv"); };
const drawn = () => new Promise((r) => setTimeout(r, 20));
/** `people` are the teammates, the first of them oneself, as Mini says it once an app is shared. */
async function use(as: (by: ReturnType<typeof hands>) => Promise<void>, { people = [] as string[], can = true } = {}) {
  const html = composePage(hotel).html.replaceAll("mini.can?.(", "window.can?.(").replace("mini.people ? mini.people() : []", "window.people")
    .replace("const PARTS =", "window.kept = TABLES;\nconst PARTS =")
    .replace("<script>\n// ---- What", `<script>\nwindow.people = ${JSON.stringify(people.map((name, i) => ({ name, me: i === 0 })))};\nwindow.can = () => ${can};\n// ---- What`);
  const { win, close } = await openApp(html, {});
  try { await as(hands(win)); } finally { await close(); }
}
const hands = (win: Window) => {
  const shown = (el: Element) => !el.closest("[hidden]") && (!el.closest("dialog") || (el.closest("dialog") as HTMLDialogElement).open);
  const every = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLInputElement[];
  const tell = (el: HTMLElement, type: string) => (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  const text = (at: string) => every(at).filter(shown).map((el) => (el.textContent ?? "").trim()).join("|");
  const press = async (words: string, within = "body") => {
    const el = every(`${within} button, ${within} input[type=checkbox]`).find((b) => shown(b) && (b.textContent?.trim() === words || b.getAttribute("aria-label") === words));
    if (!el) throw new Error(`Nothing to press: ${words}`);
    el.click(); await drawn();
  };
  const fill = async (values: Record<string, string | boolean>) => {
    for (const [k, v] of Object.entries(values)) { const el = every(`dialog [name="${k}"]`).find(shown); if (!el) throw new Error(`Nothing to type in: ${k}`); if (typeof v === "boolean") el.checked = v; else el.value = v; tell(el, "input"); tell(el, "change"); }
    tell(every("dialog form").find(shown) as HTMLElement, "submit"); await drawn();
  };
  const room = async (name: string) => { const el = every(".tile").find((b) => b.querySelector("strong")?.textContent === name); if (!el) throw new Error(`No room ${name}`); el.click(); await drawn(); };
  /** The rooms under one heading, such as "To clean". */
  const under = (stage: string) => every("#rooms h3").filter((h) => h.firstChild?.textContent === stage).flatMap((h) => [...(h.parentElement?.querySelectorAll(".tile strong") ?? [])].map((x) => x.textContent));
  const kept = (win as unknown as { kept: Kept }).kept;
  const named = (name: string) => kept.rooms.all().find((r) => r.room === name && !r.demo) as Row;
  return { win, text, press, fill, room, under, kept, named };
};
const start = async (by: ReturnType<typeof hands>, list = "101-104") => { await by.press("Add rooms"); await by.fill({ list }); };

describe("Guest rooms", () => {
  it("is found by the words people use for it, and not in place of its neighbours", () => {
    for (const words of ["hotel", "hostel", "guest house", "housekeeping", "lost property", "lost and found"]) expect(findReady(words)[0]?.id, words).toBe("hotel");
    for (const [words, id] of [["meeting rooms", "rooms"], ["room booking", "rooms"], ["landlord", "homes"], ["reception", "frontdesk"]] as const) expect(findReady(words)[0]?.id, words).toBe(id);
  });
  it("takes a room from one guest to the next", async () => {
    await use(async (by) => {
      await start(by);
      expect(by.under("Ready")).toEqual(["101", "102", "103", "104"]);
      expect(by.text("#rooms-wait")).toBe("Nobody has said yet who leaves and who arrives today.");
      await by.press("Plan today");
      await by.fill({ out: "101, 109", into: "101, 102" });
      expect(by.text("#say-error")).toBe("There is no room 109.");
      await by.fill({ out: "101", stay: "101" });
      expect(by.text("#say-error")).toBe("Room 101 is under The guest stays and somewhere else too.");
      await by.fill({ out: "101", into: "101, 102", stay: "103" });
      expect(by.under("Guest still in")).toEqual(["101"]);
      expect(by.under("To clean")).toEqual(["103"]);
      expect(by.text("#rooms-wait")).toBe("1 new guest waits for a room");
      await by.room("101");
      await by.press("They have left"); await by.press("I start"); await by.press("It is done");
      expect(by.under("Ready")).toEqual(expect.arrayContaining(["101", "102"]));
      expect(by.text("#rooms-wait")).toBe("Every new guest has a room");
      await by.room("103");
      await by.press("Not now"); await by.press("They want no cleaning");
      expect(by.under("Done, the guest stays")).toEqual(["103"]);
      expect(by.text("#rooms-sum")).toBe("3 of 3 rooms done");
      await by.press("Undo");
      expect(by.under("Not now")).toEqual(["103"]);
    });
  });
  it("starts the next day by itself: a guest who is in stays, and the rest is empty", async () => {
    await use(async (by) => {
      const put = (room: string, plan: string, state: string) => by.kept.rooms.add({ room, plan, state, planFor: day(-1), who: "Ben" });
      put("1", "Stays", "Ready"); put("2", "New guest", "Ready"); put("3", "Leaves", "Ready"); put("4", "Leaves", "Being cleaned"); put("5", "Leaves, new guest", "To check");
      await by.press("Only mine"); await by.press("Only mine");
      expect(by.under("To clean")).toEqual(["1", "2", "5", "4"].sort());
      expect(by.under("Ready")).toEqual(["3"]);
      // Nothing is written until somebody does something, and then the old day goes with it.
      expect(by.named("1").planFor).toBe(day(-1));
      await by.room("1"); await by.press("It is done");
      expect(by.named("1")).toMatchObject({ planFor: day(0), plan: "Stays", state: "Ready" });
      await by.press("Plan today");
      expect((by.win.document.querySelector('#say [name="stay"]') as unknown as HTMLTextAreaElement).value).toBe("1, 2, 5");
    });
  });
  it("shares the rooms out side by side, and has a second person look at a room before the next guest", async () => {
    await use(async (by) => {
      await start(by, "101-103, 201-203");
      await by.press("Plan today"); await by.fill({ out: "101-103, 201-203", into: "101" });
      await by.press("Share out the rooms"); await by.fill({ who: "Asha, Ben" });
      expect(by.kept.rooms.all().filter((r) => !r.demo).map((r) => r.who)).toEqual(["Asha", "Asha", "Asha", "Ben", "Ben", "Ben"]);
      await by.press("Only mine");
      expect(by.under("Guest still in")).toEqual(["101", "102", "103"]);
      await by.room("101"); await by.press("They have left"); await by.press("It is done");
      expect(by.named("101").state).toBe("To check");
      await by.press("Send it back"); await by.fill({ again: "" });
      expect(by.text("#say-error")).toBe("Write what is missing.");
      await by.fill({ again: "No soap" });
      expect(by.text("#room")).toContain("Sent back: No soap");
      await by.press("It is done"); await by.press("It is ready");
      expect(by.named("101")).toMatchObject({ state: "Ready", again: "", who: "Asha" });
    }, { people: ["Asha", "Ben"] });
  });
  it("closes a room while something is broken in it, and says so for the next shift", async () => {
    await use(async (by) => {
      await start(by);
      await by.press("New request"); await by.fill({ what: "The shower drips", stop: true });
      expect(by.text("#editor .form-error")).toContain("Choose the room that can't be used.");
      await by.fill({ room: by.named("102").id });
      expect(by.under("Can't be used")).toEqual(["102"]);
      await by.press("Copy for the next shift");
      const copied = (by.win.document.querySelector("#copy-text") as unknown as HTMLTextAreaElement).value;
      expect(copied).toContain("- Room 102 · Can't be used");
      expect(copied).toContain("- The shower drips · Room 102 · nobody has it");
      await by.press("Close"); await by.press("Requests (1)");
      await by.press("Done: The shower drips");
      await by.press("Rooms");
      expect(by.under("Can't be used")).toEqual([]);
    });
  });
  it("says what may be the thing a guest looks for, and closes both when it goes back", async () => {
    await use(async (by) => {
      await start(by); await by.press("Lost and found");
      await by.press("Something was found"); await by.fill({ what: "Grey wool scarf", place: "Room 101", kept: "the blue box" });
      await by.press("Something was found"); await by.fill({ what: "Black umbrella", place: "Lift" });
      await by.press("A guest looks for something"); await by.fill({ what: "A scarf, grey", place: "Restaurant" });
      expect(by.text("#wanted")).toContain("It may be: Grey wool scarf");
      expect(by.text("#wanted")).not.toContain("umbrella");
      await by.press("This is it"); await by.fill({ to: "" });
      expect(by.text("#say-error")).toBe("Write who has it now.");
      await by.fill({ to: "The guest of room 204" });
      expect(by.text("#things-sum")).toBe("1 thing kept");
      expect(by.kept.things.all().filter((t) => !t.demo).map((t) => t.state)).toEqual(["Given back", "Here", "Given back"]);
      await by.press("Undo");
      expect(by.text("#things-sum")).toBe("2 things kept");
    });
  });
  it("offers nothing to change to somebody who may only look", async () => {
    await use(async (by) => {
      const buttons = [...by.win.document.querySelectorAll("main button:not([role=tab])")].filter((b) => !b.closest("[hidden], [data-mini-needs]")).map((b) => (b as unknown as HTMLElement).textContent?.trim());
      for (const words of ["Plan today", "Share out the rooms", "Add rooms", "New request", "They have left", "I start", "It is done", "Something was found", "Give it back", "Change"]) expect(buttons, words).not.toContain(words);
    }, { can: false });
  });
});
