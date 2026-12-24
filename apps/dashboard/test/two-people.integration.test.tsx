// @vitest-environment happy-dom
// Team today, the shared lists, notices, questions and goals with real people: one Portal, a Mini host for each, and the Dashboard's own page as each of them.
// Runs only with MINI_E2E_BINARY (tools/e2e/two-people.ts); it needs `pnpm build` first.
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import { SETUP_DISMISSED_KEY } from "../src/core/setup";
import { TEAM_ROOM, dayEnd, type TeamLine } from "../src/core/teamToday";

const DASH = "dev.mini.dashboard", SCHEDULE = "dev.mini.schedule";

/** The Dashboard as one person: its own copy of the modules, on that person's real `mini` and host. */
async function page(m: Mini, schedule?: () => unknown) {
  await m.kv.set(SETUP_DISMISSED_KEY, true);
  vi.resetModules();
  vi.doMock("@mini/sdk", async (load) => ({ ...(await load<object>()), mini: m }));
  const [{ render, h }, { App }, { Store }, { createHost }, { isTeamWorkspace }] = await Promise.all([import("preact"), import("../src/ui/App"), import("../src/store"), import("../src/host"), import("@mini/types/workspace")]);
  const host = createHost({ token: () => "held by mini", hostUrl: () => m.hostUrl } as never);
  const store = new Store({ host, kv: m.kv, settings: {}, workspace: () => m.context.workspace, inOrg: () => isTeamWorkspace(m.context), contextKey: () => JSON.stringify(m.context) });
  // What Schedule would tell this person of who is away; without it, the Schedule that is installed is asked.
  if (schedule) { const ask = store.readOther.bind(store); store.readOther = async (id, ...o) => (id === "schedule.events.list.v1" ? schedule() : ask(id, ...o)); }
  const root = document.createElement("div");
  document.body.append(root);
  await store.load();
  render(h(App, { store }), root);
  const card = () => root.querySelector<HTMLElement>('[data-testid="team-today"]');
  const box = () => until("the box", () => card()?.querySelector<HTMLInputElement>(".tt-in"));
  return {
    store, card, box, root,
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

it.skipIf(!process.env.MINI_E2E_BINARY)("team links: one list on everyone's Dashboard, changed by two people at once and by nobody who may only look", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [DASH] });
  const pages: { leave(): void }[] = [];
  const open = async (who: string) => {
    const m = await t.of(who).mini(DASH);
    await m.kv.set("dashboard.v1", { v: 1, items: [{ id: "tl", ref: { t: "builtin", id: "team-links" }, size: "l" }], customs: {}, edited: true, seeded: [] });
    const p = await page(m); pages.push(p);
    const tile = () => p.root.querySelector<HTMLElement>('[data-kind="team-links"]');
    const press = async (name: string) => (await until(name, () => [...p.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name && !b.disabled))).click();
    const titles = () => [...(tile()?.querySelectorAll(".tl-t") ?? [])].map((x) => x.textContent).join(", ");
    await until(`${who}'s tile`, () => tile()?.textContent?.match(/Keep the links|No team links yet/) || titles());
    // The sheet loads on its own as well, so each writer opens it before the next page's modules take over.
    if (who !== "Vic" && !titles()) { await press("Add a link"); await until("the sheet", () => p.root.textContent?.includes("sees and can change these links.")); }
    return {
      m, p, press, titles, text: () => p.root.textContent ?? "",
      async add(url: string, title: string) {
        const field = (n: string) => until(n, () => p.root.querySelector<HTMLInputElement>(`[name="${n}"]`));
        for (const [n, v] of [["team-link-address", url], ["team-link-new-title", title]] as const) { const i = await field(n); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); }
        await new Promise((r) => setTimeout(r, 50));
        (await field("team-link-address")).form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      },
    };
  };
  try {
    const a = await open("Asha"), b = await open("Ben"), v = await open("Vic");

    // Both add at the same moment: both links are there, in one order for everyone.
    await Promise.all([a.add("docs.example.com/rota", "Rota"), b.add("board.example.com", "Board")]);
    await until("both links everywhere", () => [a, b, v].every((x) => x.titles().split(", ").length === 2));
    expect(new Set([a.titles(), b.titles(), v.titles()]).size).toBe(1);
    await until("who added it", () => b.text().includes("Added by Asha") && b.text().includes("Added by you"));

    // Asha renames while Ben moves the same link: both stay, and it is still Asha's.
    const [first = "", last = ""] = a.titles().split(", ");
    await a.press(`Edit ${last}`);
    const box = await until("the title box", () => a.p.root.querySelector<HTMLInputElement>('[name="team-link-title"]'));
    box.value = "Renamed"; box.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    await Promise.all([b.press(`Move ${last} up`), Promise.resolve(box.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })))]);
    await until("the rename and the move", () => [a, b, v].every((x) => x.titles() === `Renamed, ${first}`));

    // Ben removes it, Asha renames it while it is gone from his list, and his Undo brings back the link with her title.
    const rooms = await a.m.collab.room<Record<string, unknown>>("team-links", { presenceMs: 0 });
    const title = await until("the title", () => rooms.entries().find((e) => e.id.startsWith("title.")));
    await b.press("Remove Renamed");
    await until("it is gone for Vic", () => v.titles() === first);
    await rooms.update(title.id, { title: "Named while gone", name: "Asha" });
    await b.press("Undo removing Renamed");
    await until("it is back with the later title", () => [a, b, v].every((x) => x.titles() === `Named while gone, ${first}`));
    expect(b.text()).toContain("Put back by you");

    // Asha changes where it goes: everyone's list says so and opens the new address; the link is still whose it was.
    await a.press("Edit Named while gone");
    const url = await until("the address box", () => a.p.root.querySelector<HTMLInputElement>('[name="team-link-url"]'));
    url.value = "wiki.example.org/x"; url.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    url.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await until("the new site everywhere", () => [a, b, v].every((x) => x.p.root.querySelector('[data-kind="team-links"] .tl-to')?.textContent === "wiki.example.org"));
    await until("who changed it", () => b.text().includes("Address changed by Asha"));

    // What must not be opened is not shown, whoever wrote it, and a viewer can write nothing.
    await rooms.update("link.bad", { url: "javascript:alert(1)", title: "Bad", name: "Asha", pos: "1" });
    await rooms.update("link.good", { url: "https://good.example.com/", title: "Good", name: "Asha", pos: "1" });
    await until("the good one", () => v.titles().startsWith("Good"));
    for (const x of [a, b, v]) expect(x.titles()).not.toContain("Bad");
    expect(v.p.root.querySelector('[data-kind="team-links"] .tl-foot')).toBeNull();
    const look = await v.m.collab.room("team-links", { presenceMs: 0 });
    await expect(look.update("link.vic", { url: "https://example.com/", title: "Vic", name: "Vic", pos: "2" })).rejects.toMatchObject({ collabCode: "collab_forbidden" });
    expect(look.presence()).toEqual([]);

    // Leaving and coming back finds the list.
    a.p.leave();
    const again = await open("Asha");
    await until("the list again", () => again.titles().startsWith("Good, Named while gone"));
  } finally { for (const p of pages) p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a notice: Asha puts it up, Ben sees it and says Got it, she sees his name, and taken down it is gone for him", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [DASH] });
  const pages: { leave(): void }[] = [];
  const open = async (who: string) => {
    const m = await t.of(who).mini(DASH), p = await page(m);
    pages.push(p);
    const box = () => p.root.querySelector<HTMLElement>('[data-testid="notices"]');
    const by = (name: string, sel = "button") => [...document.querySelectorAll<HTMLButtonElement>(sel)].find((b) => (p.root.contains(b) || b.closest(".mini-portal, .mini-menu")) && (b.getAttribute("aria-label") ?? b.textContent) === name && !b.disabled);
    const press = async (name: string, sel?: string) => (await until(`${name} for ${who}`, () => by(name, sel))).click();
    // The page loads its notices on its own; the next page's modules must not take over before that.
    const { notices } = await import("../src/noticesState");
    await until(`${who}'s notices`, () => notices(p.store).rows.value);
    if (who === "Asha") { await press("More for Team today"); await press("Put up a notice…", '[role="menuitem"]'); await until("the sheet", () => p.root.querySelector(".nd textarea")); }
    return { m, p, box, by, press, text: () => box()?.textContent ?? "" };
  };
  try {
    const a = await open("Asha"), b = await open("Ben"), v = await open("Vic");
    for (const x of [a, b, v]) expect(x.box()).toBeNull(); // no notice, nothing there

    const area = await until("the box", () => a.p.root.querySelector<HTMLTextAreaElement>(".nd textarea"));
    area.value = "Freeze starts Tuesday 6 PM"; area.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    await a.press("Put it up");
    await until("Ben sees it", () => b.text().includes("Freeze starts Tuesday 6 PMAsha put this up"));
    await until("Vic sees it", () => v.text().includes("Freeze starts Tuesday 6 PM"));
    expect(b.text()).toContain("If you press Got it, Asha sees that you have seen this.");
    expect(v.by("Got it")).toBeUndefined();
    await until("Asha's own", () => a.text().includes("You put this up") && a.text().includes("The names of people who press Got it show here."));

    // Ben tells her, Vic only hides it: Asha reads Ben's name, and nothing anywhere of Vic.
    await v.press("Hide");
    await until("folded for Vic", () => v.text().includes("1 notice folded away"));
    await b.press("Got it");
    await until("folded for Ben", () => b.text().includes("1 notice folded away"));
    await until("Asha sees Ben", () => a.text().includes("Got it: Ben"));
    expect(a.text()).not.toContain("Vic");
    const raw = await b.m.collab.room<Record<string, unknown>>("notices", { presenceMs: 0 }), look = await v.m.collab.room("notices", { presenceMs: 0 });
    expect(raw.entries().map((e) => e.id.split(".")[0]).sort()).toEqual(["notice", "seen"]);
    expect(raw.presence()).toEqual([]);

    // Ben's page written over hers, or saying Got it for Vic, shows nowhere as hers or his; a viewer can write nothing.
    const mine = raw.entries().find((e) => e.id.startsWith("notice."));
    if (!mine) throw new Error("no notice");
    const key = mine.id.split(".")[1];
    await raw.update(`seen.${key}.${t.of("Vic").id}`, { to: mine.by, rev: 1, name: "Vic" });
    await raw.update(`notice.fake.${mine.by}`, { ...mine.value, text: "Not from Asha" });
    await until("it reaches Asha's host", async () => (await a.m.collab.room("notices", { presenceMs: 0 })).get(`notice.fake.${mine.by}`));
    for (const x of [a, b, v]) expect(x.text()).not.toMatch(/Not from Asha|Got it:.*Vic/);
    await expect(look.update(`seen.${key}.${t.of("Vic").id}`, { to: mine.by, rev: 1, name: "Vic" })).rejects.toMatchObject({ collabCode: "collab_forbidden" });

    // Changed: it is back for Ben, and asks anew.
    await a.press("More for your notice"); await a.press("Edit…", '[role="menuitem"]');
    const again = await until("the box again", () => a.p.root.querySelector<HTMLTextAreaElement>(".nd textarea"));
    expect(again.value).toBe("Freeze starts Tuesday 6 PM");
    again.value = "Freeze starts Wednesday"; again.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((r) => setTimeout(r, 50));
    await a.press("Save");
    await until("Ben is asked again", () => b.text().includes("Freeze starts Wednesday") && b.by("Got it"));
    await until("nobody has seen this one", () => !a.text().includes("Got it: Ben"));

    // Taken down: gone for everyone.
    await a.press("More for your notice"); await a.press("Take down for everyone", '[role="menuitem"]');
    await until("gone everywhere", () => [a, b, v].every((x) => x.box() === null));
  } finally { for (const p of pages) p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("dates: Asha adds one, everyone counts to it, Ben moves it and removes it with a way back, and a viewer only reads", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [DASH] });
  const pages: { leave(): void }[] = [];
  const day = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const open = async (who: string) => {
    const m = await t.of(who).mini(DASH), p = await page(m);
    pages.push(p);
    const card = () => p.root.querySelector<HTMLElement>('[data-testid="team-dates"]');
    const by = (name: string, sel = "button") => [...document.querySelectorAll<HTMLButtonElement>(sel)].find((b) => (p.root.contains(b) || b.closest(".mini-portal, .mini-menu")) && (b.getAttribute("aria-label") ?? b.textContent) === name && !b.disabled);
    const press = async (name: string, sel?: string) => (await until(`${name} for ${who}`, () => by(name, sel))).click();
    const item = (name: string) => press(name, '[role="menuitem"]');
    const field = (name: string) => until(name, () => p.root.querySelector<HTMLInputElement>(`[name="date-${name}"]`));
    // The page loads its card on its own; the next page's modules must not take over before that. The sheet as well.
    const { teamDates } = await import("../src/teamDatesState");
    await until(`${who}'s dates`, () => teamDates(p.store).rows.value);
    await import("../src/ui/DateDialog");
    return {
      m, p, card, by, press, item, field,
      lines: () => [...(card()?.querySelectorAll(".cu-line") ?? [])].map((l) => `${l.querySelector(".cu-left")?.textContent}: ${l.querySelector(".tt-text")?.textContent}`).join(", "),
      async type(name: string, v: string) { const i = await field(name); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 50)); },
    };
  };
  try {
    const a = await open("Asha");
    await a.press("More for Team today"); await a.item("Add a date for the team…"); await a.field("title");
    const b = await open("Ben");
    await b.press("More for Team today"); await b.item("Add a date for the team…"); await b.field("title"); await b.press("Cancel");
    const v = await open("Vic");
    for (const x of [a, b, v]) expect(x.card()).toBeNull(); // no date, nothing there

    await a.type("title", "Release 2.4"); await a.type("day", day(9)); await a.press("Add");
    await until("everyone counts to it", () => [a, b, v].every((x) => x.lines() === "in 9 days: Release 2.4"));
    expect(v.by("More for Release 2.4")).toBeUndefined();

    // Ben moves it, and it is moved for everyone; the sheet says whose it was.
    await b.press("More for Release 2.4"); await b.item("Change…");
    await until("whose it is", () => b.p.root.textContent?.includes("Added by Asha"));
    await b.type("day", day(1)); await b.press("Save");
    await until("moved for everyone", () => [a, b, v].every((x) => x.lines() === "tomorrow: Release 2.4"));

    // Both change it at once: the one who comes second is told, and nothing is lost unseen.
    await a.press("More for Release 2.4"); await a.item("Change…"); await a.type("title", "Release 2.5");
    await b.press("More for Release 2.4"); await b.item("Change…"); await b.type("day", day(3)); await b.press("Save");
    await until("Asha's page has it", () => a.lines() === "in 3 days: Release 2.4");
    await a.press("Save");
    await until("Asha is told", () => a.p.root.querySelector('[role="alert"]')?.textContent?.startsWith("Ben just changed it to “Release 2.4”"));
    await a.press("Cancel");

    // Removed for everyone, and back for everyone.
    await b.press("More for Release 2.4"); await b.item("Remove for everyone");
    await until("gone everywhere", () => [a, b, v].every((x) => x.card() === null));
    // The Undo of what came before may still be there until the Portal has this.
    await until("its own Undo", () => b.p.root.textContent?.includes("Release 2.4 is removed for everyone."));
    await b.press("Undo");
    await until("back everywhere", () => [a, b, v].every((x) => x.lines() === "in 3 days: Release 2.4"));

    // What is no date, or must not be opened, shows nowhere; one long over is cleared by whoever may write; a viewer writes nothing.
    const raw = await a.m.collab.room<Record<string, unknown>>("dates", { presenceMs: 0 }), look = await v.m.collab.room("dates", { presenceMs: 0 });
    await raw.update("date.bad", { title: "Bad", day: day(2), name: "Asha", url: "javascript:alert(1)" });
    await raw.update("date.over", { title: "Over", day: day(-60), name: "Asha" });
    await raw.update("date.was", { title: "Retro", day: day(-1), name: "Asha" });
    await until("yesterday's", () => [a, b, v].every((x) => x.lines() === "yesterday: Retro, in 3 days: Release 2.4"));
    await until("the old one is cleared", async () => !(await v.m.collab.room("dates", { presenceMs: 0 })).get("date.over"));
    expect(raw.get("date.was")).toBeTruthy();
    await expect(look.update("date.vic", { title: "Vic", day: day(1), name: "Vic" })).rejects.toMatchObject({ collabCode: "collab_forbidden" });
    expect(look.presence()).toEqual([]);

    // Leaving and coming back finds them.
    a.p.leave();
    const again = await open("Asha");
    await until("the dates again", () => again.lines() === "yesterday: Retro, in 3 days: Release 2.4");
  } finally { for (const p of pages) p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("ask the team: everyone's counts move as people answer, a mind can change, words stay once answered, and the outcome is the same for all", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cy", { name: "Vic", role: "viewer" }], apps: [DASH] });
  const pages: { leave(): void }[] = [];
  const open = async (who: string) => {
    const m = await t.of(who).mini(DASH), p = await page(m);
    pages.push(p);
    const box = () => p.root.querySelector<HTMLElement>('[data-testid="questions"]');
    const by = (name: string, sel = "button") => [...document.querySelectorAll<HTMLButtonElement>(sel)].find((b) => (p.root.contains(b) || b.closest(".mini-portal, .mini-menu")) && (b.getAttribute("aria-label") ?? b.textContent) === name && !b.disabled);
    const press = async (name: string, sel?: string) => (await until(`${name} for ${who}`, () => by(name, sel))).click();
    const field = (name: string) => until(name, () => p.root.querySelector<HTMLInputElement>(`[name="question-${name}"]`));
    // The page loads its questions on its own; the next page's modules must not take over before that. The sheet as well.
    const { questions } = await import("../src/questionsState");
    await until(`${who}'s questions`, () => questions(p.store).rows.value);
    if (who === "Asha") { await press("More for Team today"); await press("Ask the team…", '[role="menuitem"]'); await field("ask"); }
    return {
      m, p, box, by, press, field, text: () => box()?.textContent ?? "",
      answer: async (words: string) => (await until(`${words} for ${who}`, () => [...(box()?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])].find((r) => r.querySelector(".qs-t")?.textContent === words))).click(),
      /** "Thai 1: Ben, Pizza 0" */
      counts: () => [...(box()?.querySelectorAll(".qs-a") ?? [])].map((a) => { const who = [...a.querySelectorAll(".qs-who bdi")].map((x) => x.textContent).sort().join(" "); return `${a.querySelector(".qs-t")?.textContent} ${Number.parseInt(a.querySelector(".qs-n")?.textContent ?? "0", 10)}${who && `: ${who}`}`; }).join(", "),
      async type(name: string, v: string) { const i = await field(name); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 50)); },
    };
  };
  try {
    const a = await open("Asha"), b = await open("Ben"), c = await open("Cy"), v = await open("Vic");
    for (const x of [a, b, c, v]) expect(x.box()).toBeNull(); // no question, nothing there

    await a.type("ask", "Where for lunch on Friday?"); await a.type("answer-0", "Thai"); await a.type("answer-1", "Pizza"); await a.press("Ask");
    await until("everyone reads it", () => [a, b, c, v].every((x) => x.counts() === "Thai 0, Pizza 0"));
    expect(b.text()).toContain("Asha asks. Open until the end of tomorrow. Everyone sees who chose what.");
    expect(v.box()?.querySelector('[role="radio"]')).toBeNull();
    expect(v.text()).toContain("Only members can answer.");

    // Ben and Cy answer at the same moment, and Ben changes his mind at once.
    await Promise.all([b.answer("Thai"), c.answer("Thai")]);
    await b.answer("Pizza");
    await until("the counts everywhere", () => a.counts() === "Thai 1: Cy, Pizza 1: Ben" && v.counts() === a.counts() && b.counts() === "Thai 1: Cy, Pizza 1: You" && c.counts() === "Thai 1: You, Pizza 1: Ben");

    // Answered: Asha can change when it closes, and nothing else.
    await a.press("More for your question"); await a.press("Change…", '[role="menuitem"]');
    await until("why", () => a.p.root.textContent?.includes("Somebody has answered, so the question and its answers stay as they are."));
    expect(a.p.root.querySelector('[name="question-ask"]')).toBeNull();
    await a.press("Cancel");

    // An answer for Vic, or a question as Asha, from another hand shows nowhere; a viewer can write nothing.
    const raw = await b.m.collab.room<Record<string, unknown>>("questions", { presenceMs: 0 }), look = await v.m.collab.room("questions", { presenceMs: 0 });
    const asked = raw.entries().find((e) => e.id.startsWith("ask."));
    if (!asked) throw new Error("no question");
    const key = asked.id.split(".")[1], forVic = `answer.${key}.${t.of("Vic").id}`, value = { to: asked.by, rev: 1, picks: [0], name: "Vic" };
    expect(raw.entries().map((e) => e.id.split(".")[0]).sort()).toEqual(["answer", "answer", "ask"]);
    await raw.update(forVic, value); await raw.update(`ask.fake.${asked.by}`, { ...asked.value, ask: "Not from Asha" });
    await until("it reaches Asha's host", async () => (await a.m.collab.room("questions", { presenceMs: 0 })).get(`ask.fake.${asked.by}`));
    for (const x of [a, b, c, v]) { expect(x.text()).not.toContain("Not from Asha"); expect(x.text()).not.toContain("Vic"); }
    await expect(look.update(forVic, value)).rejects.toMatchObject({ collabCode: "collab_forbidden" });
    expect(raw.presence()).toEqual([]);

    // Cy leaves and comes back, and his answer is there. He takes it back.
    c.p.leave();
    const again = await open("Cy");
    await until("his answer", () => again.counts() === "Thai 1: You, Pizza 1: Ben");
    await again.press("Take back my answer");
    await until("one answer left", () => [a, v].every((x) => x.counts() === "Thai 0, Pizza 1: Ben"));

    // Asha closes it: the same outcome for everyone, and nobody can answer any more. Undone, it is open with its answers.
    await a.press("More for your question"); await a.press("Close it now", '[role="menuitem"]');
    await until("the outcome", () => [a, b, again, v].every((x) => x.box()?.querySelector(".qs-out")?.textContent === "Pizza, 1 of 1"));
    expect(b.box()?.querySelector('[role="radio"]')).toBeNull();
    await a.press("Undo");
    await until("open again", () => b.counts() === "Thai 0, Pizza 1: You" && b.box()?.querySelector('[role="radio"]'));
    await a.press("More for your question"); await a.press("Take down for everyone", '[role="menuitem"]');
    await until("gone everywhere", () => [a, b, again, v].every((x) => x.box() === null));
  } finally { for (const p of pages) p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("team goals: presses at the same moment all count, offline and coming back too, a typed number is one number, and adding up old steps moves nothing", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [DASH] });
  const pages: { leave(): void }[] = [];
  const open = async (who: string) => {
    const m = await t.of(who).mini(DASH), p = await page(m);
    pages.push(p);
    const card = () => p.root.querySelector<HTMLElement>('[data-testid="team-goals"]');
    const by = (name: string, sel = "button") => [...document.querySelectorAll<HTMLButtonElement>(sel)].find((b) => (p.root.contains(b) || b.closest(".mini-portal, .mini-menu")) && (b.getAttribute("aria-label") ?? b.textContent) === name && !b.disabled);
    const press = async (name: string, sel?: string) => (await until(`${name} for ${who}`, () => by(name, sel))).click();
    const field = (name: string) => until(name, () => p.root.querySelector<HTMLInputElement>(`[name="goal-${name}"]`));
    // The page loads its card on its own; the next page's modules must not take over before that. Each sheet is opened once as well.
    const [{ teamGoals }, { modal }] = await Promise.all([import("../src/goalsState"), import("../src/ui/ctx")]);
    const goals = teamGoals(p.store);
    await until(`${who}'s goals`, () => goals.rows.value);
    modal.value = { t: "goal", key: "none" };
    await until("the goal's sheet", () => p.root.textContent?.includes("This goal is no longer there."));
    modal.value = { t: "goal-edit" };
    await field("title");
    modal.value = null;
    const flat = (e: Element | null | undefined) => { const c = e?.cloneNode(true) as HTMLElement | undefined; for (const x of c?.querySelectorAll('[aria-hidden="true"]') ?? []) x.remove(); return (c?.textContent ?? "").replace(/\s+/g, " ").trim(); };
    return {
      m, p, goals, card, by, press, field, flat,
      item: (name: string) => press(name, '[role="menuitem"]'),
      where: () => flat(card()?.querySelector(".gl-where")), meta: () => flat(card()?.querySelector(".gl-meta")), text: () => flat(card()),
      alert: () => p.root.querySelector('[role="dialog"] [role="alert"]')?.textContent,
      steps: () => [...p.root.querySelectorAll(".gp-step")].map(flat),
      async type(name: string, v: string) { const i = await field(name); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 50)); },
    };
  };
  try {
    const a = await open("Asha"), b = await open("Ben"), v = await open("Vic"), all = [a, b, v];
    for (const x of all) expect(x.card()).toBeNull(); // no goal, nothing there
    const everywhere = (what: string, says: string) => until(`${what}: ${says}`, () => all.every((x) => x.where() === says));

    await a.press("More for Team today"); await a.item("Add a goal for the team…");
    await a.type("title", "Customers interviewed"); await a.type("target", "20"); await a.type("unit", "customers"); await a.type("at", "4"); await a.press("Add");
    await everywhere("the new goal", "4 of 20 customers");
    expect(v.by("One more")).toBeUndefined();
    expect(v.text()).toContain("Added by Asha");

    // Both press in the same moment, three times over: all six count, for everyone.
    for (let i = 0; i < 3; i++) await Promise.all([a.press("One more"), b.press("One more")]);
    await everywhere("six presses", "10 of 20 customers");
    expect(v.meta()).toMatch(/^(Asha|Ben), /);
    const raw = await b.m.collab.room<Record<string, unknown>>("goals", { presenceMs: 0 }), look = await v.m.collab.room("goals", { presenceMs: 0 });
    const goal = await until("the goal's entry", () => raw.entries().find((e) => e.id.startsWith("goal.")));
    const key = goal.id.slice(5);

    // Asha types 15 and Ben 16 at the same moment: it is one of the two, not 21. Only one of them was first, and the other is told.
    for (const [x, n] of [[a, "15"], [b, "16"]] as const) { await x.press("Customers interviewed"); await x.type("to", n); }
    await a.type("note", "The panel day");
    await Promise.all([a.press("Save"), b.press("Save")]);
    const second = await until("one is told", () => [a, b].find((x) => x.alert())), was = second === a ? "16" : "15";
    expect(second.alert()).toBe(`${second === a ? "Ben" : "Asha"} just typed a number, and it is at ${was} of 20 customers now. Save again to use yours.`);
    await until("the other one's sheet is closed", () => !(second === a ? b : a).p.root.querySelector('[role="dialog"]'));
    // Whoever was second may still save theirs. From here on it is 15.
    if (was === "16") { await second.type("to", "15"); await second.press("Save"); } else await second.press("Cancel");
    await everywhere("the typed number", "15 of 20 customers");

    // The Portal is away. Both go on, each on their own; it comes back, and everything they did counts.
    await t.portal.stop();
    for (let i = 0; i < 2; i++) await a.press("One more");
    for (let i = 0; i < 3; i++) await b.press("One more");
    // A Mini finds out when it next has something to send.
    await until("both are told they are offline", () => [a, b].every((x) => x.text().includes("What you do is sent when Mini is back online.")), 45_000);
    await until("each sees their own", () => a.where() === "17 of 20 customers" && b.where() === "18 of 20 customers");
    expect(a.meta()).toContain("not sent yet");
    // Asha also types a number, over what she sees: Ben's presses, on their way, count on top of it.
    await a.press("Customers interviewed"); await a.type("to", "17.5"); await a.press("Save");
    await until("hers", () => a.where() === "17.5 of 20 customers");
    await t.portal.start();
    await until("everything counts", () => all.every((x) => x.where().startsWith("20.5 of 20 customers") && !x.text().includes("Offline")), 45_000);
    expect(v.where()).toBe("20.5 of 20 customers Reached, and 0.5 past it");

    // Away once more, and both type a number: one of the two is the number for everyone, and the other person is told.
    await t.portal.stop();
    for (const [x, n] of [[a, "8"], [b, "9"]] as const) { await x.press("Customers interviewed"); await x.type("to", n); await x.press("Save"); await until("their own", () => x.where() === `${n} of 20 customers`, 45_000); }
    // The line that tells it goes away by itself, maybe before the third Mini is back: it is looked for from here on.
    const told = new Set<unknown>(), watching = setInterval(() => { for (const x of [a, b]) if (x.p.root.textContent?.includes("Someone else set “Customers interviewed” while you were offline, so theirs was kept.")) told.add(x); }, 40);
    pages.push({ leave: () => clearInterval(watching) });
    await t.portal.start();
    const kept = await until("one number", () => { const [first = "", ...rest] = all.map((x) => x.where()); return rest.every((w) => w === first) && all.every((x) => !x.text().includes("Offline")) ? first : ""; }, 45_000);
    expect(["8 of 20 customers", "9 of 20 customers"]).toContain(kept);
    const loser = kept.startsWith("8") ? b : a;
    await until("the other is told", () => told.has(loser));
    clearInterval(watching);
    await loser.press("Customers interviewed"); await loser.type("to", "20.5"); await loser.press("Save");
    await until("set again", () => all.every((x) => x.where().startsWith("20.5 ")));

    // A press taken back is taken back for everyone.
    await b.press("One more");
    await until("one more", () => v.where().startsWith("21.5 "));
    // Undo is offered once the Portal has the press: until then the Undo of what came before may still be there.
    await until("its own Undo", () => b.p.root.textContent?.includes("Customers interviewed: 21.5 of 20 customers."));
    await b.press("Undo");
    await until("and back", () => all.every((x) => x.where().startsWith("20.5 ")));

    // Leaving and coming back finds it, with who did what.
    a.p.leave();
    const again = await open("Asha"); all[0] = again;
    await until("the goal again", () => again.where().startsWith("20.5 "));
    await again.press("Customers interviewed");
    const steps = await until("the last steps", () => (again.steps().length ? again.steps() : null));
    expect(steps.some((s) => /^(You|Ben) From \d+ to \d+/.test(s))).toBe(true);
    await again.press("Cancel");

    // Many presses later the older ones are added up, by whoever made them, while the other goes on pressing. On nobody's page
    // does the number ever go back on the way.
    const mine = await again.m.collab.room<Record<string, unknown>>("goals", { presenceMs: 0 });
    for (let i = 0; i < 30; i++) await mine.update(`step.${key}.old${i}`, { d: 1000, name: "Asha" }, { ifSeq: 0 });
    await until("thirty more", () => all.every((x) => x.where().startsWith("50.5 ")));
    const seen = [again, b, v].map(() => [] as number[]), watch = setInterval(() => { [again, b, v].forEach((x, i) => { seen[i]?.push(Number.parseFloat(x.where())); }); }, 5);
    Object.assign(again.goals, { now: () => Date.now() + 3_600_000 });
    again.goals.tick();
    for (let i = 0; i < 5; i++) await b.press("One more");
    await until("the older ones are cleared", () => { const at = raw.entries(); return at.some((e) => e.id === `sum.${key}.${t.of("Asha").id}`) && !raw.get(`step.${key}.old0`); });
    await until("five more", () => all.every((x) => x.where().startsWith("55.5 ")));
    clearInterval(watch);
    for (const s of seen) { expect(Math.max(...s)).toBeLessThanOrEqual(55.5); expect(s).toEqual([...s].sort((x, y) => x - y)); }
    expect(raw.entries().filter((e) => e.id.startsWith("step.") && e.by === t.of("Asha").id).length).toBeLessThanOrEqual(20);

    // Nobody can add up for somebody else, and a viewer can write nothing.
    await mine.update(`sum.${key}.${t.of("Ben").id}`, { n: -99_000, in: raw.entries().filter((e) => e.id.startsWith("step.") && e.by === t.of("Ben").id).map((e) => e.id.split(".")[2]), upto: 9999 });
    await until("it reaches Vic's host", () => look.get(`sum.${key}.${t.of("Ben").id}`));
    for (const x of all) expect(x.where()).toMatch(/^55\.5 /);
    await expect(look.update(`step.${key}.vic`, { d: 1000, name: "Vic" })).rejects.toMatchObject({ collabCode: "collab_forbidden" });
    expect(raw.presence()).toEqual([]);

    // Removed for everyone, and back for everyone with everything that was counted.
    await b.press("More for Customers interviewed"); await b.item("Remove for everyone");
    await until("gone everywhere", () => all.every((x) => x.card() === null));
    await until("its own Undo", () => b.p.root.textContent?.includes("Customers interviewed is removed for everyone."));
    await b.press("Undo");
    await until("back everywhere", () => all.every((x) => x.where().startsWith("55.5 ")));
  } finally { for (const p of pages) p.leave(); await t.end(); }
}, 200_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a goal that counts itself: a task finished on Board moves it for everyone, a removed project leaves a sentence, and without the Portal the last number stays with its time", async () => {
  const BOARD = "dev.mini.teamboard", t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [DASH, BOARD] });
  const pages: { leave(): void }[] = [];
  const open = async (who: string) => {
    const m = await t.of(who).mini(DASH), p = await page(m);
    pages.push(p);
    const flat = (e: Element | null | undefined) => { const c = e?.cloneNode(true) as HTMLElement | undefined; for (const x of c?.querySelectorAll('[aria-hidden="true"]') ?? []) x.remove(); return (c?.textContent ?? "").replace(/\s+/g, " ").trim(); };
    const by = (name: string, sel = "button") => [...document.querySelectorAll<HTMLButtonElement>(sel)].find((b) => (p.root.contains(b) || b.closest(".mini-portal, .mini-menu")) && (b.getAttribute("aria-label") ?? b.textContent) === name && !b.disabled);
    const press = async (name: string, sel?: string) => (await until(`${name} for ${who}`, () => by(name, sel))).click();
    const field = (name: string) => until(name, () => p.root.querySelector<HTMLInputElement>(`[name="goal-${name}"]`));
    const select = (label: string) => until(label, () => { const l = [...p.root.querySelectorAll("label")].find((x) => x.textContent === label); return l && (document.getElementById(l.htmlFor) as HTMLSelectElement | null); });
    const [{ teamGoals }, { modal }] = await Promise.all([import("../src/goalsState"), import("../src/ui/ctx")]);
    const goals = teamGoals(p.store);
    await until(`${who}'s goals`, () => goals.rows.value);
    modal.value = { t: "goal", key: "none" };
    await until("the goal's sheet", () => p.root.textContent?.includes("This goal is no longer there."));
    modal.value = { t: "goal-edit" };
    await field("title");
    modal.value = null;
    const row = (title: string) => [...p.root.querySelectorAll(".gl-row")].find((r) => r.querySelector(".tt-text")?.textContent === title);
    return {
      m, p, goals, modal, press, field, select, by,
      where: (title: string) => flat(row(title)?.querySelector(".gl-where")), meta: (title: string) => flat(row(title)?.querySelector(".gl-meta")), sheet: () => flat(p.root.querySelector('[role="dialog"]')),
      async type(name: string, v: string) { const i = await field(name); i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 50)); },
      async choose(label: string, option: string) { const o = await until(option, async () => [...(await select(label)).options].find((x) => x.textContent === option)), s = await select(label); s.value = o.value; s.dispatchEvent(new Event("change", { bubbles: true })); await new Promise((r) => setTimeout(r, 50)); },
    };
  };
  try {
    const site: string = (await t.admin("POST", `/workspaces/${t.workspace}/projects`, { name: "Website" })).project.id;
    const add = async (path: string, title: string, labels: string[] = []): Promise<string> => (await t.admin("POST", `${path}/tasks`, { title, labels })).task.id;
    const on = `/projects/${site}`, copy = await add(on, "Write the copy", ["Launch"]), art = await add(on, "Choose the pictures", ["launch"]);
    await add(on, "Tidy the drawer"); await add(`/workspaces/${t.workspace}`, "Pay the invoice");
    const move = (id: string, column: string) => t.admin("POST", `/tasks/${id}/move`, { column });

    const a = await open("Asha"), b = await open("Ben"), v = await open("Vic"), all = [a, b, v];
    const everywhere = (what: string, title: string, says: string | RegExp, ms?: number) => until(`${what}: ${says}`, () => all.every((x) => (typeof says === "string" ? x.where(title) === says : says.test(x.where(title)))), ms);

    // Asha makes a goal of the project's tasks with a label, and reads what it comes to before she adds it.
    a.modal.value = { t: "goal-edit" };
    await a.type("title", "Launch the site");
    (await until("the box", () => a.p.root.querySelector<HTMLInputElement>('[role="dialog"] input[type="checkbox"]'))).click();
    await a.choose("Tasks in", "Website");
    await until("all of them", () => a.sheet().includes("Now: 0 of 3 tasks."));
    await a.choose("With the label", "Launch");
    await until("two of them", () => a.sheet().includes("Now: 0 of 2 tasks."));
    await a.press("Add");
    await everywhere("the new goal", "Launch the site", "0 of 2 tasks");
    expect(v.meta("Launch the site")).toBe("Tasks with the label “Launch” in Website");
    const raw = await b.m.collab.room<Record<string, unknown>>("goals", { presenceMs: 0 });
    const kept = await until("its entry", () => raw.entries().find((e) => e.id.startsWith("goal.")));
    expect(kept.value).toMatchObject({ tasks: { project: site, label: "Launch" } });
    expect(JSON.stringify(raw.entries())).not.toMatch(/Website|Write the copy/);

    // Somebody finishes one on Board: it moves for all three, the viewer too, and nobody pressed anything here.
    const columns: { id: string }[] = (await t.admin("GET", `${on}/board`)).board.columns, done = columns[columns.length - 1].id, first = columns[0].id;
    await move(copy, done);
    await everywhere("one finished", "Launch the site", "1 of 2 tasks", 45_000);
    await v.press("Launch the site");
    await until("Vic reads what is left", () => /Left ?Choose the pictures Nobody yet.*changed in the last 7 days ?Write the copy just now/.test(v.sheet()));
    expect(v.sheet()).not.toMatch(/Tidy the drawer|Pay the invoice/);
    await v.press("Close");
    await move(art, done);
    await everywhere("reached", "Launch the site", "2 of 2 tasks Reached", 45_000);
    await move(art, first);
    await everywhere("reopened", "Launch the site", "1 of 2 tasks", 45_000);
    expect(raw.get(kept.id)?.seq).toBe(kept.seq); // all of it without a word in the shared entry

    // Without the Portal: the last number and when it was read, never a 0. Back again it goes on.
    await t.portal.stop();
    for (const x of all) x.goals.tasks.again(site);
    await until("the last known", () => all.every((x) => x.where("Launch the site") === "1 of 2 tasks" && x.meta("Launch the site").startsWith("As last read ")), 45_000);
    await t.portal.start();
    await until("read again", async () => { for (const x of all) if (x.meta("Launch the site").startsWith("As last read ")) x.goals.tasks.again(site); await new Promise((r) => setTimeout(r, 500)); return all.every((x) => x.meta("Launch the site").startsWith("Tasks with the label")); }, 45_000);

    // The project goes: one sentence for everyone, with no number and no name, also not from before.
    await t.admin("DELETE", `/projects/${site}`);
    await until("gone", () => all.every((x) => x.where("Launch the site") === "No number to show"), 45_000);
    for (const x of all) {
      expect(x.meta("Launch the site")).toBe("You can't see the tasks this goal counts, or their project was removed.");
      expect(x.p.root.querySelector('[data-testid="team-goals"]')?.textContent).not.toMatch(/Website|label|of 2/);
      await until("nothing of it is kept", async () => { const c = await x.m.kv.get("dashboard.goals.counts.last") as { counts?: object } | null; return Object.keys(c?.counts ?? {}).length === 0; });
    }

    // Ben, who may change goals, lets it count the workspace's own board instead.
    await b.press("Launch the site"); await b.press("Choose other tasks…"); await b.choose("Tasks in", "Studio"); await b.choose("With the label", "Any label"); await b.press("Save");
    await everywhere("the other board", "Launch the site", "0 of 1 task");
  } finally { for (const p of pages) p.leave(); await t.end(); }
}, 240_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("duties: two people change the same turn at once and one of them is told, and a viewer only reads", async () => {
  const BOARD = "dev.mini.teamboard";
  const t = await team({ people: ["Asha", "Ben", "Cleo", { name: "Vic", role: "viewer" }], apps: [DASH, SCHEDULE, BOARD] });
  const pages: { leave(): void }[] = [];
  const open = async (who: string) => {
    const m = await t.of(who).mini(DASH), p = await page(m); pages.push(p);
    if (who !== "Vic") await p.box();
    const all = <T extends HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
    const lines = () => [...(p.card()?.querySelectorAll(".du-say") ?? [])].map((x) => x.textContent ?? "");
    const menu = async (name: string) => { (await until(name, () => [...p.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === name))).click(); };
    // One page at a time has a menu open, so the rows on screen are its own.
    const row = (name: string) => until(name, () => all('[role="menuitem"]').find((x) => x.textContent === name));
    const pick = async (from: string, name: string) => { await menu(from); (await row(name)).click(); await until("the menu closes", () => !all('[role="menuitem"]').length); };
    return { m, p, lines, menu, row, pick, why: () => p.card()?.querySelector(".du-why")?.textContent ?? "", press: async (name: string) => { (await until(name, () => [...p.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name && !b.disabled))).click(); } };
  };
  try {
    const a = await open("Asha");
    // Asha sets it up from the team as Board lists it.
    await a.pick("More for Team today", "Add a duty that goes round…");
    const title = await until("the sheet", () => a.p.root.querySelector<HTMLInputElement>('[name="duty-title"]'));
    title.value = "Support"; title.dispatchEvent(new Event("input", { bubbles: true }));
    for (const who of ["Asha (you)", "Ben", "Cleo"]) {
      const [choice, id] = await until(who, () => { const s = a.p.root.querySelector<HTMLSelectElement>(".du-add select"), o = [...(s?.options ?? [])].find((x) => x.textContent === who); return s && o ? [s, o.value] as const : null; });
      choice.value = id; choice.dispatchEvent(new Event("change", { bubbles: true }));
      await until(`${who} in the order`, () => [...a.p.root.querySelectorAll(".du-who")].some((x) => x.textContent === who));
    }
    expect(a.p.root.querySelector(".du-add")?.textContent ?? "").not.toContain("read who is in the team");
    await a.press("Add");
    await until("her turn", () => a.lines()[0]?.startsWith("Your turn: Support until "));

    const b = await open("Ben"), v = await open("Vic");
    await until("Ben reads it", () => /^Support: Asha until .+, then you$/.test(b.lines()[0] ?? ""));
    await until("Vic reads it", () => /^Support: Asha until .+, then Ben$/.test(v.lines()[0] ?? ""));
    expect(v.p.card()?.querySelector(".du-line button")).toBeNull();

    // At one moment Asha hands her turn to Cleo and Ben takes it. One is first; the other reads who has it, on the duty; everyone reads the same.
    await a.menu("More for Support"); const hand = await a.row("Hand this turn to Cleo");
    await b.menu("More for Support"); const take = await b.row("Take this turn");
    hand.click(); take.click();
    await until("one of them is told", () => a.why() || b.why());
    const benHas = !!a.why(), who = benHas ? "Ben" : "Cleo";
    expect([a.why(), b.why()].filter(Boolean)).toEqual([expect.stringMatching(new RegExp(`^Someone was first: ${who} has this turn now`))]);
    await until("the same for everyone", () => v.lines()[0]?.startsWith(`Support: ${who}, for Asha, until `) && a.lines()[0]?.startsWith(`Support: ${who}, for you, until `) && b.lines()[0]?.startsWith(benHas ? "Your turn: Support for Asha until " : "Support: Cleo, for Asha, until "));

    // Whoever was first takes it back, and it is Asha's again for all.
    await (benHas ? b : a).press("Undo");
    await until("Asha's again", () => [b, v].every((x) => x.lines()[0]?.startsWith("Support: Asha until ")) && a.lines()[0]?.startsWith("Your turn: Support until "));

    // Two different turns handed over at once are both kept: Asha's this week, Ben's next one.
    const rows = await a.m.collab.room<Record<string, unknown>>("duties", { presenceMs: 0 });
    await a.menu("More for Support"); const mine = await a.row("Hand this turn to Cleo");
    await b.menu("More for Support"); const next = await until("Ben's next turn", () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => /^Hand my turn from .+ to Cleo$/.test(x.textContent ?? "")));
    mine.click(); next.click();
    await until("both", () => Object.keys((rows.entries().find((e) => e.id.startsWith("turns."))?.value as { turns?: object } | undefined)?.turns ?? {}).length === 2);
    expect([a.why(), b.why()]).toEqual(["", ""]);
    // Cleo has both, and then her own: nobody else comes before Asha again.
    await until("Cleo until Asha", () => /^Support: Cleo, for Asha, until .+, then Asha$/.test(v.lines()[0] ?? ""));

    // A viewer cannot write, whatever a page of theirs would show.
    const look = await v.m.collab.room<Record<string, unknown>>("duties"), e = await until("Vic's copy", () => look.entries().find((x) => x.id.startsWith("duty.")));
    await expect(look.update(e.id, { ...e.value, title: "Mine" })).rejects.toMatchObject({ collabCode: "collab_forbidden" });

    // Removed by Ben, gone for all; his Undo brings it back with the turns that were handed over.
    await b.pick("More for Support", "Remove for everyone");
    await until("gone", () => [a, b, v].every((x) => x.lines().length === 0));
    // The Undo of what came before may still be there until the Portal has this.
    await until("its own Undo", () => b.p.root.textContent?.includes("Support is removed for everyone."));
    await b.press("Undo");
    await until("back", () => [a, b, v].every((x) => x.lines()[0]?.startsWith("Support: Cleo, for ")));
  } finally { for (const p of pages) p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a duty whose person is away: Ben and Cleo take the days at once and one is told, everyone reads who has them, Undo works, and Asha reads it when she looks again", async () => {
  const BOARD = "dev.mini.teamboard", DAY = 24 * 3_600_000;
  const t = await team({ people: ["Asha", "Ben", "Cleo", { name: "Vic", role: "viewer" }], apps: [DASH, SCHEDULE, BOARD] });
  const pages: { leave(): void }[] = [];
  const dayAt = (n: number) => { const d = new Date(Date.now() + n * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  try {
    const [asha, ben, cleo] = [t.of("Asha"), t.of("Ben"), t.of("Cleo")];
    // Asha has two weeks from yesterday, and is away on two days of them. She has not named who covers.
    const [one, two] = [dayAt(1), dayAt(2)];
    const away = (who: string) => () => ({ events: [], away: [{ person: "Asha", from: one, to: two, ...(who === "Asha" ? { yours: true } : {}) }] });
    const ma = await asha.mini(DASH), rows = await ma.collab.room<Record<string, unknown>>("duties", { presenceMs: 0 });
    await rows.update("duty.d", { title: "Support", people: [asha, ben, cleo].map((x, i) => ({ id: x.id, name: ["Asha", "Ben", "Cleo"][i] })), every: "2weeks", start: dayAt(-1), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, name: "Asha" });
    const open = async (who: string, m?: Mini) => {
      const mini = m ?? await t.of(who).mini(DASH), p = await page(mini, away(who)); pages.push(p);
      const notes = () => [...(p.card()?.querySelectorAll(".du-note") ?? [])].map((x) => x.textContent ?? "").join(" ");
      const find = (say: RegExp) => [...p.root.querySelectorAll<HTMLButtonElement>("button")].find((b) => say.test(b.getAttribute("aria-label") ?? b.textContent ?? "") && !b.disabled);
      return { p, m: mini, notes, why: () => p.card()?.querySelector(".du-why")?.textContent ?? "", find };
    };
    // Asha looks before anything is arranged, and leaves.
    const a = await open("Asha", ma);
    await until("her own days", () => a.notes().startsWith("You are away tomorrow and "));
    const key = `dashboard.since.v1:${ma.collab.scope().key}`;
    type Kept = { at: number; on: number; base: Record<string, Record<string, string>> };
    await until("it is remembered", async () => (await ma.kv.get(key) as Kept | null)?.base?.duties?.d);
    a.p.leave();
    await new Promise((r) => setTimeout(r, 300));
    const was = await until("the record", () => ma.kv.get(key) as Promise<Kept | null>);
    await ma.kv.set(key, { ...was, at: was.at - 2 * DAY, on: was.on - 2 * DAY });

    const b = await open("Ben"), c = await open("Cleo"), v = await open("Vic");
    for (const x of [b, c, v]) await until("they read that she is away", () => x.notes().startsWith("Asha is away tomorrow and "));
    expect(v.p.card()?.querySelector(".du-line button")).toBeNull();
    // At one moment both take them.
    const [mine, hers] = [await until("Ben's press", () => b.find(/^Take tomorrow and .+ of Support$/)), await until("Cleo's press", () => c.find(/^Take tomorrow and .+ of Support$/))];
    mine.click(); hers.click();
    await until("one of them is told", () => b.why() || c.why());
    const benHas = !!c.why(), who = benHas ? "Ben" : "Cleo", first = benHas ? b : c;
    expect([b.why(), c.why()].filter(Boolean)).toEqual([expect.stringMatching(new RegExp(`^Someone was first: ${who} has tomorrow and .+ now, so nothing more was changed\\.$`))]);
    await until("everyone reads who has them", () => v.notes().startsWith(`${who} covers tomorrow and `) && first.notes().includes("You cover tomorrow and "));
    expect(rows.get("days.d")?.value.days).toEqual(Object.fromEntries([one, two].map((d) => [d, { to: expect.objectContaining({ id: t.of(who).id }), for: asha.id }])));

    // Undone, they are missing again for all; Cleo hands them to Ben from her line.
    (await until("Undo", () => first.find(/^Undo$/))).click();
    await until("missing again", () => [b, c, v].every((x) => x.notes().includes("Asha is away tomorrow and ")));
    (await until("the suggestion", () => c.find(/^Hand tomorrow and .+ of Support to Ben$/))).click();
    await until("Ben has them", () => v.notes().startsWith("Ben covers tomorrow and "));

    // A viewer cannot write it, whatever a page of theirs would show.
    const look = await v.m.collab.room<Record<string, unknown>>("duties");
    await expect(look.update("days.d", { days: {}, name: "Vic" })).rejects.toMatchObject({ collabCode: "collab_forbidden" });

    // Asha comes back: she is told what was arranged, first on the list of what changed, then on the duty itself.
    const again = await open("Asha", ma), box = () => again.p.root.querySelector<HTMLElement>('[data-testid="since"]');
    (await until("the line", () => box()?.querySelector("button"))).click();
    await until("who covers", () => box()?.querySelector(".sl-line")?.textContent?.startsWith("Ben covers for you: Support tomorrow and "));
    expect(again.notes()).toMatch(/^Ben covers for you tomorrow and /);
    box()?.querySelector<HTMLElement>(".sl-line")?.click();
    await until("the duty has the keyboard", () => document.activeElement?.getAttribute("data-duty") === "d");
    expect(NAMED(again.p.card()?.querySelector(".du-say")?.textContent)).toBe("Your turn: Support until , then Ben");
  } finally { for (const p of pages) p.leave(); await t.end(); }
}, 90_000);
/** A duty's line without its day. */
const NAMED = (line: string | null | undefined): string => (line ?? "").replace(/until [^,]+(?:, [^,]*\d[^,]*)?,/, "until ,");

it.skipIf(!process.env.MINI_E2E_BINARY)("since you last looked: Ben comes back after days and reads what Asha changed, his own left out, and nobody can tell that he did", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [DASH] }), DAY = 24 * 3_600_000;
  const pages: { leave(): void }[] = [];
  const dayAt = (n: number) => { const d = new Date(Date.now() + n * DAY); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  try {
    const ben = t.of("Ben"), asha = t.of("Asha"), ma = await asha.mini(DASH), mb = await ben.mini(DASH);
    const NAMES = ["notices", "questions", "goals", "dates", "duties"] as const;
    const roomsOf = async (m: Mini) => Object.fromEntries(await Promise.all(NAMES.map(async (n) => [n, await m.collab.room<Record<string, unknown>>(n, { presenceMs: 0 })] as const)));
    const ra = await roomsOf(ma), rb = await roomsOf(mb), put = (n: string, id: string, v: Record<string, unknown>, r = ra) => r[n]?.update(id, v) as Promise<unknown>;
    const until14 = Date.now() + 14 * DAY, zone = Intl.DateTimeFormat().resolvedOptions().timeZone, people = [{ id: asha.id, name: "Asha" }, { id: ben.id, name: "Ben" }];
    await put("goals", "goal.g", { title: "Customers", name: "Asha", born: Date.now(), start: 0, target: 9000 });
    await put("dates", "date.x", { title: "Release", day: dayAt(5), name: "Asha" });
    await put("dates", "date.gone", { title: "Party", day: dayAt(6), name: "Asha" });
    await put("duties", "duty.d", { title: "Support", people, every: "2weeks", start: dayAt(-1), zone, name: "Asha" });

    // The first time ever: all of that is there, and none of it is called new.
    const first = await page(mb); pages.push(first);
    await until("the cards", () => ["Customers", "Release", "Support: Asha"].every((w) => first.root.textContent?.includes(w)));
    const key = `dashboard.since.v1:${mb.collab.scope().key}`;
    type Kept = { at: number; on: number; base: Record<string, Record<string, string>> };
    const kept = () => mb.kv.get(key) as Promise<Kept | null>;
    await until("it is remembered", async () => { const b = (await kept())?.base; return !!b?.goals?.g && !!b.dates?.gone && b.duties?.d === asha.id && b.questions; });
    expect(first.root.querySelector('[data-testid="since"]')).toBeNull();
    first.leave();
    // As if that had been two days ago.
    await new Promise((r) => setTimeout(r, 300));
    const was = await until("the record", kept);
    await mb.kv.set(key, { ...was, at: was.at - 2 * DAY, on: was.on - 2 * DAY });

    // Asha changes a few things, one of them twice, and takes one away. Ben changes one himself, from another computer.
    await put("notices", `notice.n.${asha.id}`, { text: "Office closed on Tuesday", name: "Asha", until: until14, rev: 1 });
    await put("questions", `ask.q.${asha.id}`, { ask: "Where for lunch?", answers: ["Thai", "Pizza"], many: false, name: "Asha", until: until14, rev: 1 });
    await put("goals", "step.g.s1", { d: 1000, name: "Asha" }); await put("goals", "step.g.s2", { d: 2000, name: "Asha" });
    await put("dates", "date.x", { title: "Release", day: dayAt(7), name: "Asha", did: "changed" }); await put("dates", "date.x", { title: "Release", day: dayAt(8), name: "Asha", did: "changed" });
    await ra.dates?.remove("date.gone");
    await put("duties", "turns.d", { turns: { [dayAt(-1)]: { to: people[1], every: "2weeks" } }, name: "Asha" });
    await put("dates", "date.own", { title: "My day", day: dayAt(9), name: "Ben" }, rb);
    await until("Ben's host has it", () => rb.duties?.get("turns.d") && rb.dates?.get("date.x")?.by === asha.id && !rb.dates?.get("date.gone") && rb.goals?.get("step.g.s2"));

    const b = await page(mb); pages.push(b);
    const box = () => b.root.querySelector<HTMLElement>('[data-testid="since"]'), lines = () => [...(box()?.querySelectorAll<HTMLElement>(".sl-line") ?? [])];
    const line = await until("the line", () => box()?.querySelector("button")), day = new Date(was.at - 2 * DAY).toLocaleDateString(undefined, { weekday: "long" });
    expect(line.textContent).toBe(`5 things changed since ${day}`);
    line.click(); await until("the list", () => lines().length);
    expect(lines().map((l) => l.textContent)).toEqual([
      "Asha asks: Where for lunch?", expect.stringMatching(/^Your turn: Support/), "Asha put up a notice: Office closed on Tuesday", "Goal moved: Customers from 0 to 3 of 9", expect.stringMatching(/^Date moved: Release from /),
    ]);

    // What Asha does now he sees happen: it is not counted. What she takes back is not listed any more.
    await put("dates", "date.live", { title: "Offsite", day: dayAt(3), name: "Asha" });
    await until("it is on his card", () => b.root.querySelector('[data-testid="team-dates"]')?.textContent?.includes("Offsite"));
    expect(lines()).toHaveLength(5);
    await ra.notices?.remove(`notice.n.${asha.id}`);
    await until("one less", () => box()?.querySelector("button")?.textContent === `4 things changed since ${day}`);

    // A press goes to the thing itself.
    lines()[1]?.click();
    await until("his duty has the keyboard", () => document.activeElement?.getAttribute("data-duty") === "d");
    [...(box()?.querySelectorAll("button") ?? [])].find((x) => x.textContent === "All seen")?.click();
    await until("folded up", () => !box());
    // Chat reads the same from this device's copies, through the host as it would.
    const told = await b.store.host.invokeRead("dashboard.team.list.v1", {}) as { place?: string; minutesOld?: number; questions: object[]; duties: object[]; goals: object[]; dates: { title: string }[] };
    expect(told).toMatchObject({ minutesOld: 0, questions: [{ ask: "Where for lunch?", by: "Asha", open: true, answered: false }], duties: [{ title: "Support", who: "you", yours: true }], goals: [{ title: "Customers", at: "3 of 9", percent: 33 }] });
    expect(told.dates.map((d) => d.title)).toEqual(["Offsite", "Release", "My day"]);
    // Nothing of all this is in a room: the only entry of Ben's is the date he added.
    expect(NAMES.flatMap((n) => ra[n]?.entries().filter((e) => e.by === ben.id).map((e) => e.id) ?? [])).toEqual(["date.own"]);
    b.leave();
    const again = await page(mb); pages.push(again);
    await until("the cards again", () => ["Customers", "Offsite", "Where for lunch?"].every((w) => again.root.textContent?.includes(w)));
    await new Promise((r) => setTimeout(r, 500));
    expect(again.root.querySelector('[data-testid="since"]')).toBeNull();
  } finally { for (const p of pages) p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("the team's week: three people turn their cards and read the same next week, it changes as it is changed, and nobody can tell who looks", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [DASH, SCHEDULE] });
  const pages: { leave(): void }[] = [];
  const now = new Date(), day = (n: number) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + n, 12); return { at: d.getTime(), text: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }; };
  const open = async (who: string) => {
    const m = await t.of(who).mini(DASH), p = await page(m); pages.push(p);
    const button = (name: string) => [...(p.card()?.querySelectorAll("button") ?? [])].find((b) => b.textContent === name);
    return { m, p, title: () => p.card()?.querySelector("h2")?.textContent, press: async (name: string) => { (await until(name, () => button(name))).click(); },
      on: (n: number) => [...(p.card()?.querySelectorAll(".wk-day") ?? [])].find((d) => d.querySelector("time")?.getAttribute("datetime") === day(n).text)?.querySelector(".wk-what")?.textContent ?? "" };
  };
  try {
    sessionStorage.clear();
    const [asha, ben] = [t.of("Asha"), t.of("Ben")], people = [{ id: asha.id, name: "Asha" }, { id: ben.id, name: "Ben" }];
    // Next Monday the duty goes from Asha to Ben; next Tuesday has a date, an event with the team and one that is only Asha's.
    const ma = await asha.mini(DASH), zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const [turns, dates] = await Promise.all([ma.collab.room<Record<string, unknown>>("duties", { presenceMs: 0 }), ma.collab.room<Record<string, unknown>>("dates", { presenceMs: 0 })]);
    await turns.update("duty.d", { title: "Support", people, every: "week", start: day(0).text, zone, name: "Asha" });
    await dates.update("date.x", { title: "Launch", day: day(8).text, name: "Asha" });
    const sched = await asha.mini(SCHEDULE), event = (title: string) => ({ title, kind: "review", start: day(8).at, end: day(8).at + 30 * 60_000, host: { id: asha.id, name: "Asha" }, attendees: [] });
    const [shared, own] = await Promise.all([sched.collab.room("schedule"), sched.collab.room("schedule-private", { scope: "personal" })]);
    await shared.update("evt1", event("Design review")); await own.update("evt2", event("Dentist"));

    // The three are open before anybody turns a card: what is remembered is of one window, and here they share it.
    const a = await open("Asha"); await until("her duty", () => a.p.text().includes("Your turn: Support"));
    const b = await open("Ben"); await until("his card", () => b.p.text().includes("Support: Asha"));
    const v = await open("Vic"); await until("Vic's card", () => v.p.text().includes("Support: Asha"));
    for (const x of [a, b, v]) { await x.press("This week"); await until("this week", () => x.title() === "Team this week"); await x.press("Next week"); await until("next week", () => x.title() === "Team next week"); }
    await until("whose turn it is", () => a.on(7) === "Support: Ben" && b.on(7) === "Support: you" && v.on(7) === "Support: Ben");
    await until("the shared event, for Asha", () => a.on(8) === "Launch · 1 shared event");
    for (const x of [a, b, v]) { await until("the date", () => x.on(8).startsWith("Launch")); expect(x.p.text()).not.toMatch(/Dentist|private/i); }

    // Ben moves the date and Asha takes his turn: every open week says so at once.
    const his = await b.m.collab.room<Record<string, unknown>>("dates", { presenceMs: 0 });
    await until("the date reached him", () => his.get("date.x"));
    await his.update("date.x", { title: "Launch", day: day(10).text, name: "Ben", did: "changed" });
    await turns.update("turns.d", { turns: { [day(7).text]: { to: people[0], every: "week" } }, name: "Asha" });
    await until("the same for all", () => [a, b, v].every((x) => x.on(10) === "Launch" && !x.on(8).includes("Launch") && x.on(7) === "Nothing to show"));

    // Turning the card is written nowhere, and one press brings today back.
    expect([...turns.entries(), ...dates.entries()].map((e) => e.id).sort()).toEqual(["date.x", "duty.d", "turns.d"]);
    await v.press("Today");
    await until("today again", () => v.title() === "Team today" && v.p.text().includes("Support: Asha"));
    expect([a.title(), b.title()]).toEqual(["Team next week", "Team next week"]);
  } finally { sessionStorage.clear(); for (const p of pages) p.leave(); await t.end(); }
}, 90_000);
