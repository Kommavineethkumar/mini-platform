// @vitest-environment happy-dom
// Thanks and highlights with nothing pretended: a real Portal and a real Mini for each person (tools/e2e/two-people.ts). Ben marks and
// thanks, Asha hears of it once, Vic only reads, and nobody can speak in somebody else's name.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { ROOM, thanksId, wordsIn, type HighlightValue } from "../src/highlights";

const APP = "dev.mini.checkin", LINE = "Shipped the importer";
const pages: { leave(): Promise<void> }[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** Check-ins as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async importOriginal => ({ ...await importOriginal<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(App, {}), root); });
  const button = (want: RegExp) => [...root.querySelectorAll("button")].find(b => want.test(b.getAttribute("aria-label") ?? b.textContent?.trim() ?? ""));
  const page = {
    root, button,
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
    press: async (want: RegExp) => { const b = await until(`button ${want}`, () => button(want)); await act(async () => { b.click(); }); },
    type: async (at: string, text: string) => { const box = await until(at, () => root.querySelector<HTMLTextAreaElement>(at)); await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
  pages.push(page);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a mark and thanks reach the others, once for whoever was thanked, and are each person's own", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    const { update } = await a.portal.request<{ update: { id: string; createdAt: number } }>(asha.account, "POST", `projects/${t.project}/updates`, { health: "on_track", body: `## Completed\n- ${LINE}\n- Wrote notes\n\n## Up next\nNone\n\n## Blockers\nNone`, syncProjectHealth: false });
    const pb = await pageOf(b);
    await pb.press(new RegExp(`^Highlight “${LINE}”`));
    await pb.press(/^Thank Asha/);
    await pb.type(".hl-box textarea", "Saved me a day");
    await pb.press(/^Send thanks/);
    await pb.says(`You thanked Asha for ${LINE}`);

    const pa = await pageOf(a), pv = await pageOf(v);
    await pa.says("Ben thanked you");
    await pa.says(`Ben thanked you for ${LINE}`);
    await pv.says(`Ben thanked Asha for ${LINE}`);
    expect(pv.button(/^Thank Asha/)).toBeUndefined();
    await pa.press(/^Dismiss$/);
    await pa.leave();
    const again = await pageOf(a);
    await again.says(`Ben thanked you for ${LINE}`);
    expect(again.root.querySelector(".hl-news")).toBeNull();

    // The agent reads the same from this computer's copy.
    const listed = await a.call<{ known: boolean; highlights: { line: string; author: string; highlight: boolean; thanks: string[] }[] }>("checkin.highlights.list.v1", {});
    expect(listed).toMatchObject({ known: true, highlights: [{ line: LINE, author: "Asha", highlight: true, thanks: ["Ben: “Saved me a day”"] }] });

    // Thanks in Ben's name from Vic's or Asha's computer do not get in.
    const room = await a.collab.room<HighlightValue>(ROOM, { scope: "team" }), forged = thanksId(update.id, wordsIn("Wrote notes"), ben.id);
    await room.update(forged, { kind: "thanks", on: update.id, said: update.createdAt, words: wordsIn("Wrote notes"), line: "Wrote notes", to: asha.id, toName: "Asha", text: "Not from Ben", name: "Ben" }).catch(() => {});
    await until("it is not there", () => !room.get(forged));

    // Asha takes her own line off the highlights; the thanks stay.
    await again.press(new RegExp(`^Highlight “${LINE}”`));
    await until("off for Ben", () => pb.button(new RegExp(`^Highlight “${LINE}”`))?.getAttribute("aria-pressed") === "false");
    await pb.says("Saved me a day");
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
