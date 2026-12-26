// @vitest-environment happy-dom
// Showing one's work with nothing pretended: a real Portal and a real Mini for each person (tools/e2e/two-people.ts). Asha puts a link
// with a line, Ben and Vic see it, and nobody can put something there in her name.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { wordsIn } from "../src/highlights";
import { ROOM, shownId, type ShownValue } from "../src/shownWorkModel";

const APP = "dev.mini.checkin", LINE = "Shipped the importer", pages: { leave(): Promise<void> }[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });
async function pageOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async importOriginal => ({ ...await importOriginal<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(App, {}), root); });
  const button = (want: RegExp) => [...root.querySelectorAll("button")].find(b => want.test(b.getAttribute("aria-label") ?? b.textContent?.trim() ?? ""));
  const page = {
    root, button, leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
    press: async (want: RegExp) => { const b = await until(`button ${want}`, () => button(want)); await act(async () => { b.click(); }); },
    type: async (at: string, text: string) => { const box = await until(at, () => root.querySelector<HTMLInputElement>(at)); await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); }); },
    card: (label: RegExp) => until(`card ${label}`, () => [...root.querySelectorAll(".wk-card")].find(c => label.test(c.getAttribute("aria-label") ?? ""))),
  };
  pages.push(page);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a link put with a line reaches the others, and only its writer puts it there or takes it off", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), t.of("Vic").mini(APP)]);
    const { update } = await a.portal.request<{ update: { id: string; createdAt: number } }>(asha.account, "POST", `projects/${t.project}/updates`, { health: "on_track", body: `## Completed\n- ${LINE}\n\n## Up next\nNone\n\n## Blockers\nNone`, syncProjectHealth: false });
    const pa = await pageOf(a);
    await pa.press(/^Show your work$/);
    await pa.type(".wk-box input:not([type=file])", "https://example.com/importer-notes");
    await pa.press(/^Add$/);
    await pa.card(/^Open “Importer notes” on example.com/);
    const pb = await pageOf(b), pv = await pageOf(v);
    for (const p of [pb, pv]) { await p.card(/^Open “Importer notes” on example.com/); expect(p.button(/^Take off/)).toBeUndefined(); expect(p.button(/^Show (your work|more)$/)).toBeUndefined(); }

    // In Asha's name from Ben's computer it does not get in, and in his own it does not count.
    const room = await b.collab.room<ShownValue>(ROOM, { scope: "team" }), value: ShownValue = { kind: "link", href: "https://example.com/not-hers", title: "Not hers", on: update.id, said: update.createdAt, words: wordsIn(LINE), line: LINE, name: "Asha" };
    await room.update(shownId(value, asha.id), value).catch(() => {});
    await room.update(shownId(value, ben.id), value);
    await until("it is not there", () => !room.get(shownId(value, asha.id)));

    await pa.press(/^Take off “Importer notes”/);
    await until("gone for Ben and Vic", () => ![pb, pv].some(p => p.root.querySelector(".wk-card")));
    expect(pa.root.textContent).not.toContain("Not hers");
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
