// @vitest-environment happy-dom
// Team today with three real people: one Portal, a Mini host for each, and the Dashboard's own page as each of them.
// Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts); it needs `pnpm build` first.
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { SETUP_DISMISSED_KEY } from "../src/core/setup";
import { TEAM_ROOM, dayEnd, type TeamLine } from "../src/core/teamToday";

const DASH = "dev.mini.dashboard", SCHEDULE = "dev.mini.schedule";

/** The Dashboard as one person: its own copy of the modules, on that person's real `mini` and host. */
async function page(m: Mini) {
  await m.kv.set(SETUP_DISMISSED_KEY, true);
  vi.resetModules();
  vi.doMock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: m }));
  const [{ render, h }, { App }, { Store }, { createHost }, { isTeamWorkspace }] = await Promise.all([import("preact"), import("../src/ui/App"), import("../src/store"), import("../src/host"), import("@mini/types/workspace")]);
  const host = createHost({ token: () => "held by mini", hostUrl: () => m.hostUrl } as never);
  const store = new Store({ host, kv: m.kv, settings: {}, workspace: () => m.context.workspace, inOrg: () => isTeamWorkspace(m.context), contextKey: () => JSON.stringify(m.context) });
  const root = document.createElement("div");
  document.body.append(root);
  await store.load();
  render(h(App, { store }), root);
  const card = () => root.querySelector<HTMLElement>('[data-testid="team-today"]');
  const box = () => until("the box", () => card()?.querySelector<HTMLInputElement>(".tt-in"));
  return {
    store, card, box,
    text: () => card()?.textContent ?? "",
    rows: () => [...(card()?.querySelectorAll(".tt-line") ?? [])].map((x) => x.textContent ?? ""),
    async write(words: string) {
      const i = await box();
      i.focus(); i.value = words; i.dispatchEvent(new Event("input", { bubbles: true }));
      i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    },
    async edit() { (await until("my line", () => card()?.querySelector<HTMLElement>(".tt-mine"))).click(); await until("my words in the box", async () => (await box()).value); },
    leave() { render(null, root); store.dispose(); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a line one person writes is on the others' Dashboards at once, and is theirs alone", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [DASH, SCHEDULE] });
  const pages: { leave(): void }[] = [];
  try {
    const [asha, ben, vic] = [t.of("Asha"), t.of("Ben"), t.of("Vic")];
    // Asha has one event with the team and one that is only hers, both later today.
    const now = Date.now(), start = Math.min(now + 90 * 60_000, dayEnd(now) - 10 * 60_000), room4 = start > now + 5 * 60_000;
    const sched = await asha.mini(SCHEDULE);
    const event = (title: string) => ({ title, kind: "review", start, end: start + 5 * 60_000, host: { id: asha.id, name: "Asha" }, attendees: [] });
    const [shared, own] = await Promise.all([sched.collab.room("schedule"), sched.collab.room("schedule-private", { scope: "personal" })]);
    await shared.update("evt1", event("Design review")); await own.update("evt2", event("Dentist"));

    const [ma, mb, mv] = [await asha.mini(DASH), await ben.mini(DASH), await vic.mini(DASH)];
    // The card loads on its own; each page waits for it, so the next page's modules never mix with its own. Vic's comes last.
    const a = await page(ma); pages.push(a); await a.box();
    const b = await page(mb); pages.push(b); await b.box();
    const v = await page(mv); pages.push(v);

    await a.write("Release notes");
    await until("Ben reads it", () => b.rows()[0]?.startsWith("AshaRelease notes"));
    await until("Vic reads it", () => v.rows()[0]?.startsWith("AshaRelease notes"));
    expect(v.card()?.querySelector("input")).toBeNull();
    expect(v.text()).toContain("Only members can add a line.");
    await until("Ben sees that Asha is here", () => b.rows()[0]?.includes("Here now"));
    expect(a.rows()).toEqual([]); // nobody else wrote, and nobody is named for it

    // Together today: the shared event for Asha, and nothing of her own one, on any page.
    if (room4) await until("the shared event", () => a.text().includes("Design review"));
    for (const p of [a, b, v]) expect(p.text()).not.toMatch(/Dentist|private event/i);

    // Edited in place, while Ben is writing: his words and his place in the box stay.
    const typing = await b.box();
    typing.focus(); typing.value = "Invo"; typing.dispatchEvent(new Event("input", { bubbles: true }));
    await a.edit(); await a.write("Release notes and the changelog");
    await until("Ben reads the change", () => b.rows()[0]?.startsWith("AshaRelease notes and the changelog"));
    expect((await b.box()).value).toBe("Invo");
    await b.write("Invoices");
    await until("Asha reads Ben's", () => a.rows()[0]?.startsWith("BenInvoices"));

    // The Portal says who wrote: a line put under another person's name is nobody's, and a viewer cannot write at all.
    const raw = await mb.collab.room<TeamLine>(TEAM_ROOM), look = await mv.collab.room<TeamLine>(TEAM_ROOM);
    expect(raw.get(asha.id)?.by).toBe(asha.id);
    await raw.update(vic.id, { text: "Not from Vic", name: "Vic", until: dayEnd(now) });
    await until("it reaches Asha's host", async () => (await ma.collab.room(TEAM_ROOM)).get(vic.id));
    await expect(look.update(vic.id, { text: "x", name: "Vic", until: dayEnd(now) })).rejects.toMatchObject({ collabCode: "collab_forbidden" });
    expect(a.text()).not.toContain("Not from Vic");

    // Cleared: gone for everyone.
    await a.edit(); await a.write("");
    await until("Ben no longer reads it", () => b.rows().length === 0);

    // Asha leaves and comes back: Ben's line is there, and the box is empty.
    a.leave();
    const again = await page(await asha.mini(DASH)); pages.push(again);
    await until("Ben's line again", () => again.rows()[0]?.startsWith("BenInvoices"));
    expect((await again.box()).value).toBe("");
  } finally { for (const p of pages) p.leave(); await t.end(); }
}, 90_000);
