// @vitest-environment happy-dom
// What somebody said yes to in the ready-made apps: it holds for what they saw and what it cost, and what was pressed by mistake is
// taken back with one press.
import type { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { composePage } from "../src/core/ready/made";
import signoffs from "../src/core/ready/pages/signoffs";
import { openApp } from "./smokeRun";

type Row = Record<string, unknown> & { id: string };
interface Table { add(v: object): Row; all(): Row[]; get(id: string): Row | null; update(id: string, v: object): Row; archive(id: string): void }
const day = (n: number) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return d.toLocaleDateString("sv"); };
const drawn = () => new Promise((r) => setTimeout(r, 20));
/** Opens a page as Tom Reed, with its tables in the test's hands. */
async function use(page: Parameters<typeof composePage>[0], as: (by: ReturnType<typeof hands>) => Promise<void>, seed: Record<string, string> = {}) {
  const { win, close } = await openApp(composePage(page).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Tom Reed"), ...seed });
  try { await as(hands(win)); } finally { await close(); }
}
const hands = (win: Window) => {
  const shown = (el: Element) => !el.closest("[hidden]") && (!el.closest("dialog") || (el.closest("dialog") as HTMLDialogElement).open);
  const every = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLInputElement[];
  const tell = (el: HTMLElement, type: string) => (el as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event(type, { bubbles: true, cancelable: true }));
  const all = (at: string) => every(at).filter(shown).map((el) => (el.textContent ?? "").trim());
  const find = (words: string) => every("button, input[type=checkbox]").find((b) => shown(b) && (b.textContent?.trim() === words || b.getAttribute("aria-label") === words));
  return {
    win, all, text: (at: string) => all(at).join("|"), can: (words: string) => !!find(words),
    kept: (win as unknown as { kept: Record<string, Table> }).kept,
    async press(words: string) { const el = find(words); if (!el) throw new Error(`Nothing to press: ${words}`); el.click(); await drawn(); },
    /** Fills in the open form, by the name or the id of a field, and sends it. */
    async fill(values: Record<string, string>) {
      for (const [k, v] of Object.entries(values)) { const el = [...every(`[name="${k}"]`), ...every(`#${k}`)].find(shown); if (!el) throw new Error(`Nothing to type in: ${k}`); el.value = v; tell(el, "input"); tell(el, "change"); }
      tell(every("dialog form").find(shown) as HTMLElement, "submit"); await drawn();
    },
    copied: () => (win.document.getElementById("copy-text") as unknown as HTMLTextAreaElement).value,
  };
};
const table = (by: ReturnType<typeof hands>, name: string) => by.kept[name] as Table;

describe("Sign-offs", { timeout: 60_000 }, () => {
  const piece = (by: ReturnType<typeof hands>, round: object, rounds = 2) => {
    const c = table(by, "clients").add({ client: "Corner Cafe", says: "Ines Roth", rounds }), p = table(by, "pieces").add({ piece: "Menu", client: c.id, who: "Tom Reed" });
    return table(by, "rounds").add({ piece: p.id, what: "First ideas", page: "https://example.com/one", ...round });
  };
  it("takes back with one press that a round was sent, and that the client wants changes", async () => {
    await use(signoffs, async (by) => {
      const r = piece(by, { state: "Fine to send", checked: "Ana" }), now = () => table(by, "rounds").get(r.id);
      await drawn();
      await by.press("It is sent"); await by.fill({ "say-day": day(3) });
      expect(by.text("#one-where")).toContain("1 of 2 rounds used");
      await by.press("Undo");
      expect(now()).toMatchObject({ state: "Fine to send", sentOn: "", checked: "Ana" });
      expect(by.text("#one-stage")).toBe("Ready to send \u00b7 Round 1");
      await by.press("It is sent"); await by.fill({});
      await by.press("They want changes"); await by.fill({ "say-text": "Bigger prices\nNo soup" });
      expect(table(by, "wishes").all().filter((w) => !w.demo)).toHaveLength(2);
      await by.press("Undo");
      expect(now()).toMatchObject({ state: "With the client", saidOn: "" });
      expect(table(by, "wishes").all().filter((w) => !w.demo)).toHaveLength(0);
    });
  });
  it("lets a client take their changes back later, without a round more", async () => {
    await use(signoffs, async (by) => {
      piece(by, { state: "Changes", sentOn: day(-4), saidBy: "Ines Roth", saidOn: day(-1) });
      await drawn();
      await by.press("Open it again");
      expect(by.text("#one-stage")).toMatch(/^(With the client|No answer yet)/);
      await by.press("They signed it off"); await by.fill({ "say-text": "Leave it as it is." });
      expect(by.text("#one-stage")).toBe("Signed off");
    });
  });
  it("keeps what a client saw: another file or link is the next round", async () => {
    await use(signoffs, async (by) => {
      const r = piece(by, { state: "Signed off", sentOn: day(-4), saidBy: "Ines Roth", saidOn: day(-1) });
      await drawn();
      await by.press("Change Round 1: First ideas"); await by.fill({ page: "https://example.com/two" });
      expect(by.text("#editor .form-error")).toBe("The client has seen this one. Show the next round instead.");
      expect(table(by, "rounds").get(r.id)?.page).toBe("https://example.com/one");
      // Its name may be put right.
      await by.fill({ page: "https://example.com/one", what: "The first menu" });
      expect(table(by, "rounds").get(r.id)?.what).toBe("The first menu");
    });
  });
  it("has somebody look again when what they looked at was exchanged before it was sent", async () => {
    await use(signoffs, async (by) => {
      const r = piece(by, { state: "Fine to send", checked: "Ana" });
      await drawn();
      await by.press("Change Round 1: First ideas"); await by.fill({ what: "Ideas" });
      expect(table(by, "rounds").get(r.id)).toMatchObject({ state: "Fine to send", checked: "Ana" });
      await by.press("Change Round 1: Ideas"); await by.fill({ page: "https://example.com/two" });
      expect(table(by, "rounds").get(r.id)).toMatchObject({ state: "To look at", checked: "" });
      expect(by.text("#one-stage")).toBe("To look at first \u00b7 Round 1");
    });
  });
  it("tells the client how many rounds are left by the ones they have seen", async () => {
    await use(signoffs, async (by) => {
      const r = piece(by, { state: "To look at" }, 3);
      // The first one was put aside here, and never went out.
      table(by, "rounds").add({ piece: r.piece, what: "Better ideas", page: "https://example.com/two", state: "Fine to send", checked: "Ana" });
      await drawn();
      await by.press("Copy a mail");
      expect(by.copied()).toContain("After this one there are 2 more rounds in the price.");
    });
  });
});
