// @vitest-environment happy-dom
// Ready-made apps for several people: what two of them do about the same thing at the same time.
import type { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { composePage, type ReadyPage } from "../src/core/ready/made";
import frontdesk from "../src/core/ready/pages/frontdesk";
import jobs from "../src/core/ready/pages/jobs";
import { openApp } from "./smokeRun";

type Row = Record<string, unknown> & { id: string };
interface Table { add(v: object): Row; all(): Row[]; get(id: string): Row | null; update(id: string, v: object): Row }
const drawn = () => new Promise((r) => setTimeout(r, 20));
async function use(page: ReadyPage, as: (by: ReturnType<typeof hands>) => Promise<void>) {
  const { win, close } = await openApp(composePage(page).html.replace("const PARTS =", "window.kept = TABLES;\nconst PARTS ="), { "app:me": JSON.stringify("Tom Reed") });
  try { await as(hands(win)); } finally { await close(); }
}
const hands = (win: Window) => {
  const shown = (el: Element) => !el.closest("[hidden]") && (!el.closest("dialog") || (el.closest("dialog") as HTMLDialogElement).open);
  const every = (at: string) => [...win.document.querySelectorAll(at)] as unknown as HTMLInputElement[];
  const text = (at: string) => every(at).filter(shown).map((el) => (el.textContent ?? "").trim()).join("|");
  const press = async (words: string) => {
    const el = every("button").find((b) => shown(b) && (b.textContent?.trim() === words || b.getAttribute("aria-label") === words));
    if (!el) throw new Error(`Nothing to press: ${words}`);
    el.click(); await drawn();
  };
  const fill = async (values: Record<string, string>) => {
    for (const [k, v] of Object.entries(values)) { const el = every(`dialog [name="${k}"]`).find(shown); if (!el) throw new Error(`Nothing to type in: ${k}`); el.value = v; }
    (every("dialog form").find(shown) as unknown as { dispatchEvent(e: unknown): void }).dispatchEvent(new win.Event("submit", { bubbles: true, cancelable: true })); await drawn();
  };
  const tick = async (words: string) => {
    const el = every('input[type="checkbox"]').find((b) => shown(b) && (b.getAttribute("aria-label") ?? b.parentElement?.textContent ?? "").includes(words));
    if (!el) throw new Error(`Nothing to tick: ${words}`);
    el.click(); await drawn();
  };
  return { text, press, fill, tick, kept: (win as unknown as { kept: Record<"jobs" | "logs" | "ticks", Table> }).kept };
};
const ago = (minutes: number) => { const d = new Date(Date.now() - minutes * 60_000); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

describe("Field jobs", () => {
  it("goes on with a job when somebody says what is left after a teammate said Done", async () => {
    await use(jobs, async ({ kept, press, fill, text }) => {
      const gate = kept.jobs.add({ what: "Mend the gate", day: ago(0).slice(0, 10), who: "Tom Reed" });
      kept.logs.add({ line: "Started: Mend the gate", job: gate.id, what: "Started", who: "Tom Reed", on: ago(30) });
      await drawn();
      await press("Not finished: Mend the gate");
      // Ana says Done while Tom still writes.
      kept.logs.add({ line: "Done: Mend the gate", job: gate.id, what: "Done", who: "Ana Costa", on: ago(0) });
      kept.jobs.update(gate.id, { done: true });
      await drawn();
      await fill({ left: "Paint it" });
      expect(kept.jobs.get(gate.id)?.done).toBe(false);
      await press("Left to do");
      expect(text("#left")).toContain("Paint it");
    });
  });
});

describe("Front desk", () => {
  it("takes back only one's own tick, when a teammate ticked the same job", async () => {
    await use(frontdesk, async ({ kept, press, tick, text }) => {
      const plants = kept.jobs.add({ job: "Water the plants", part: "Opening", days: "Every day" });
      await drawn();
      await tick("Water the plants");
      expect(text("body")).toMatch(/Tom Reed ·/);
      kept.ticks.add({ job: plants.id, who: "Ana Costa", month: ago(0).slice(0, 7), days: `${ago(0).slice(8, 10)} 00:01` });
      await drawn();
      await press("Undo");
      expect(kept.ticks.all().filter((t) => t.days).map((t) => t.who)).toEqual(["Ana Costa"]);
      expect(text("body")).toMatch(/Ana Costa ·/);
    });
  });
});
