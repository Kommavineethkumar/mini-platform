// @vitest-environment happy-dom
// A team note for today (labs) with three real people: one Portal, a Mini host for each, and Notes' own page as each of them.
// Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts); it needs `pnpm build` first.
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { Note } from "../src/core";
import { dayOf, dayTitle } from "../src/today/model";
import { teamDayId } from "../src/today/team";

const NOTES = "dev.mini.notes";
const TODAY = dayOf(new Date()), ID = teamDayId(TODAY), T = `${dayTitle(TODAY)}\n\n`;

/** Notes as one person: its own copy of the modules, on that person's real `mini`. */
async function page(m: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: m }));
  const [{ render, h }, { App }] = await Promise.all([import("preact"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  const way = await until("Today", () => root.querySelector<HTMLButtonElement>(".day-way button"));
  const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]');
  const strip = (name: string) => [...root.querySelectorAll<HTMLButtonElement>(".day-strip button")].find((b) => b.textContent === name);
  return {
    way, box, strip, text: () => box()?.value, said: () => root.querySelector(".day-said")?.textContent ?? "",
    /** The open note as it is drawn for reading: what someone who may only look is shown. */
    drawn: () => root.querySelector(".editor .preview")?.textContent ?? "",
    asked: () => !!root.querySelector('[data-testid="conflict-banner"]'), rows: () => root.querySelectorAll(".item").length,
    async type(more: string) { const ta = await until("the note", box); ta.value += more; ta.dispatchEvent(new Event("input", { bubbles: true })); },
    leave() { render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("everyone who presses Today lands in one note, and nobody's words are written over", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [NOTES] });
  const pages: { leave(): void }[] = [];
  try {
    const on = { labsTeamToday: true, labsToday: true };
    const [a, b, v] = [await t.of("Asha").mini(NOTES, on), await t.of("Ben").mini(NOTES, on), await t.of("Vic").mini(NOTES, on)];
    const room = await a.collab.room<Note>("notes");
    const pa = await page(a); pages.push(pa);
    const pb = await page(b); pages.push(pb);
    const pv = await page(v); pages.push(pv);

    // A viewer first: there is none yet, and pressing makes none.
    pv.way.click();
    await until("the words for a viewer", () => pv.said().includes("No note for today yet"));
    expect(room.entries()).toHaveLength(0);

    // Both at once: neither has heard of the other's note when they press.
    pa.way.click(); pb.way.click();
    for (const p of [pa, pb]) await until("the day's note", () => p.text() === T);
    await until("one note", () => room.entries().length === 1);
    expect(room.entries()[0]?.id).toBe(ID);

    // Both write their line at once.
    pa.strip("Write my line")?.click(); pb.strip("Write my line")?.click();
    await until("Asha's line", () => pa.text()?.includes("- Asha: ")); await until("Ben's line", () => pb.text()?.includes("- Ben: "));
    await pa.type("pictures are in"); await pb.type("copy is ready");
    const both = () => { const x = room.get(ID)?.value.text ?? ""; return x.includes("- Asha: pictures are in") && x.includes("- Ben: copy is ready") ? x : null; };
    const text = await until("both lines", both);
    expect(text.split("\n")).toHaveLength(4);
    for (const p of [pa, pb]) await until("the same words for both", () => p.text() === text);

    // The viewer comes last, after words were written.
    pv.way.click();
    await until("the viewer to read it", () => ["Ben: copy is ready", "Asha: pictures are in"].every((line) => pv.drawn().includes(line)));
    expect(pv.box()).toBeNull();
    expect(pv.strip("Write my line")).toBeUndefined();

    // Someone deletes it; the next press starts an empty one, for everyone.
    await room.remove(ID);
    await until("Ben's note to close", () => !pb.box());
    pb.way.click();
    await until("an empty note", () => pb.text() === T);
    await until("the same one for Asha", () => room.get(ID)?.value.text === T);

    // No Portal for a while: what Ben writes meanwhile arrives when it is back.
    await t.portal.stop();
    await pb.type("- Ben: written on the train");
    await new Promise((r) => setTimeout(r, 1500));
    await t.portal.start();
    await until("Ben's words to arrive", () => room.get(ID)?.value.text.includes("written on the train"), 40000);
    for (const p of [pa, pb, pv]) { expect(p.asked()).toBe(false); expect(p.rows()).toBe(1); }
    room.close();
  } finally { for (const p of pages.splice(0)) p.leave(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 120_000);
