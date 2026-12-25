// @vitest-environment happy-dom
// A team note's earlier versions and a deleted one, with real people: one Portal, a Mini host for each, and Notes' own page.
// Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts); it needs `pnpm build` first.
import type { PastValue } from "@mini/past";
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { Note } from "../src/core";

const NOTES = "dev.mini.notes";

/** Notes as one person: its own copy of the modules, on that person's real `mini`. */
async function page(m: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: m }));
  const [{ render, h }, { App }] = await Promise.all([import("preact"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  await until("the list", () => root.querySelector(".item"));
  const said = (b: Element) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "";
  const box = () => root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Note text"]');
  return {
    root, box,
    press: async (name: string, where: ParentNode = root) => (await until(name, () => [...where.querySelectorAll<HTMLButtonElement>("button")].find((b) => said(b).startsWith(name) && !b.disabled))).click(),
    open: async () => { root.querySelector<HTMLElement>(".item")?.click(); return until("the note", box); },
    write(text: string) { const ta = box(); if (!ta) throw new Error("no text box"); ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); },
    step: async (key: string) => (await until("the versions", () => root.querySelector('#note-history [role="slider"]'))).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })),
    who: () => root.querySelector(".mk-rewind-sum")?.textContent ?? "",
    leave() { render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a passage somebody deleted comes back beside what others wrote since, and so does a deleted note", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [NOTES] });
  const pages: { leave(): void }[] = [];
  try {
    const [a, b, v] = [await t.of("Asha").mini(NOTES), await t.of("Ben").mini(NOTES), await t.of("Vic").mini(NOTES)];
    const room = await a.collab.room<Note>("notes"), past = await a.collab.room<PastValue<Note>>("notes-past");
    const at = Date.now();
    await room.update("n_plan", { id: "n_plan", text: "Plan\n\nFood\n- bread\n\nPlaces\n- park", pinned: false, createdAt: at, updatedAt: at });
    const text = () => room.get("n_plan")?.value.text;
    const pa = await page(a); pages.push(pa);
    const pb = await page(b); pages.push(pb);
    const pv = await page(v); pages.push(pv);
    await pa.open(); await pb.open();
    // Someone who may only read sees it laid out, with no text box.
    pv.root.querySelector<HTMLElement>(".item")?.click();
    await until("the note to read", () => pv.root.querySelector(".panes.mode-preview")?.textContent?.includes("bread"));

    // Ben takes the food out; what was there is kept as he does.
    pb.write("Plan\n\nPlaces\n- park");
    await until("Ben's edit", () => text() === "Plan\n\nPlaces\n- park");
    await until("what he took away", () => past.entries().some((e) => e.value.kind === "was" && e.value.value.text.includes("- bread")));
    // Asha adds a place, then finds the food gone and brings only that back.
    await until("Ben's edit for Asha", () => pa.box()?.value === text());
    pa.write("Plan\n\nPlaces\n- park\n- river");
    await until("Asha's place", () => text()?.endsWith("- river"));
    await pa.press("History"); await pa.step("Home");
    await until("whose it was", () => pa.who().includes("Before Ben changed it"));
    await pa.press("Bring back: Food");
    await until("both", () => text() === "Plan\n\nFood\n- bread\n\nPlaces\n- park\n- river");

    // The viewer sees the same versions and can press nothing.
    await pv.press("History"); await pv.step("Home");
    await until("the viewer's version", () => pv.who().includes("Before Ben changed it") && pv.root.querySelector(".past-passages"));
    expect([...pv.root.querySelectorAll(".past-passages button, .history-note button, .mk-rewind button")]).toHaveLength(0);

    // Ben deletes the note; Asha, who had it open, brings it back for everyone.
    await pb.press("More");
    (await until("Delete", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => /^Delete/.test(x.textContent ?? "")))).click();
    const asks = await until("the question", () => document.querySelector('[role="dialog"]'));
    expect(asks.textContent).toContain("For 30 days it can be brought back");
    await pb.press("Delete", asks);
    await until("it to go", () => !room.get("n_plan"));
    await pa.press("Recently deleted");
    const list = await until("the deleted ones", () => { const d = document.querySelector('[role="dialog"]'); return d?.textContent?.includes("Deleted by Ben") ? d : null; });
    await pa.press("Bring back Plan", list);
    await until("it to be back", () => text() === "Plan\n\nFood\n- bread\n\nPlaces\n- park\n- river");
    await until("it to be off the list", () => past.entries().every((e) => e.value.kind !== "gone"));
    room.close(); past.close();
  } finally { for (const p of pages.splice(0)) p.leave(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 100_000);
