// @vitest-environment happy-dom
// Two people and one who may only look, with a real Portal and a real Mini each: what one does with a subscription of the team, and
// what the others then read. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { Value } from "../src/teamSubs";

const APP = "dev.mini.bills";
/** A screen reader hears a comma where a dot is drawn. */
const words = (e: Element | null) => (e?.textContent ?? "").replace(/\u00a0/g, " ").replaceAll(" · , ", " · ");

/** Bills' own page, on this person's `mini`. Every page has its own copy of the app. */
async function openApp(mini: Mini) {
  vi.resetModules();
  // Nothing here puts another app in front of this one, so the test says when that is so.
  let front = (_active: boolean) => {};
  const notices = vi.spyOn(mini.notify, "toast");
  vi.spyOn(mini, "onActive").mockImplementation((cb) => { front = cb; cb(true); return () => {}; });
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }] = await Promise.all([import("../src/App"), import("preact")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  // Dialogs and menus are drawn outside the page's own element, so a form is looked for in the whole document: one is open at a time.
  const find = (name: string, at: ParentNode = root) => [...at.querySelectorAll<HTMLButtonElement>("button,[role=menuitem]")].find((b) => (b.getAttribute("aria-label") ?? words(b)).trim().includes(name) && !b.disabled);
  const press = async (name: string, at?: ParentNode) => { (await until(`the button ${name}`, () => find(name, at))).click(); };
  return {
    root, find, press, front: (active: boolean) => front(active),
    told: () => notices.mock.calls.map(([t]) => (typeof t === "string" ? t : t.text)),
    anywhere: (name: string) => press(name, document),
    fill: async (label: string, value: string) => {
      const input = await until(label, () => [...document.querySelectorAll<HTMLInputElement>("input,textarea")].find((i) => [...(i.labels ?? [])].some((l) => l.textContent === label)));
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    },
    says: (what: string) => until(what, () => words(root).includes(what)),
    close: () => { render(null, root); root.remove(); },
  };
}

const day = (n: number) => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA");

it.skipIf(!process.env.MINI_E2E_BINARY)("share a subscription, say who uses it and decide about it", async () => {
  // Beside the list, so that both can be read.
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: /min-width/.test(q), media: q, addEventListener() {}, removeEventListener() {} }));
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openApp(mini)) }; };
    for (const who of ["Asha", "Ben"]) await t.of(who).action("bills.currency.set.v1", { currency: "EUR" });
    await t.of("Asha").action("bills.add.v1", { name: "Hosting", amount: 240, howOften: "1 year", next: day(20), cancelDaysBefore: 7, paidWith: "Visa 4242", note: "On my own card" });
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    const teamTab = async (p: typeof asha) => { const tab = await until("the team's tab", () => [...p.root.querySelectorAll<HTMLElement>("[role=tab]")].pop()); tab.click(); };
    await teamTab(ben); await teamTab(vic);
    await ben.says("pay for?");
    expect(vic.find("Add a subscription")).toBeUndefined();

    // Asha shares her own bill: the team reads what it costs, and nothing of how she pays it.
    await asha.press("Hosting");
    await asha.press("More for Hosting");
    await asha.anywhere("Share with");
    await asha.anywhere("Share it");
    for (const p of [ben, vic]) await p.says("Keep or cancel Hosting by");
    const room = await ben.mini.collab.room("subscriptions", { presenceMs: 0 }), id = (who: string) => t.of(who).id;
    expect(room.entries()[0]?.value).toMatchObject({ kind: "sub", name: "Hosting", amount: 24000, currency: "EUR", cancelDays: 7, owner: { id: id("Asha") } });
    expect(JSON.stringify(room.entries())).not.toMatch(/4242|own card/);

    // Ben does not need it, and Asha reads that before she decides. Vic only looks. Neither of them is offered the decision.
    await vic.press("Keep or cancel Hosting");
    await vic.says("Looked after by");
    await ben.press("Keep or cancel Hosting");
    await ben.press("I don't need it");
    for (const no of ["Keep it", "Plan to cancel", "Keep Hosting"]) { expect(ben.find(no)).toBeUndefined(); expect(vic.find(no)).toBeUndefined(); }
    expect(vic.find("I use it")).toBeUndefined();
    await teamTab(asha);
    await asha.says("1 does not need it");
    await asha.press("Plan to cancel Hosting");
    for (const p of [ben, vic]) await p.says("To be cancelled by");
    // Two more changes in a row from her, each as soon as the page offers it.
    const planned = (await until("the plan", () => room.entries().find((e) => e.id.startsWith("s:")))).seq;
    await asha.press("Cancel Hosting by");
    await asha.press("Keep it after all");
    await until("planned to be cancelled again", () => { const b = asha.find("Plan to cancel") ?? asha.find("Hosting is cancelled"); if (b && words(b) === "Plan to cancel") b.click(); return room.entries().find((e) => e.id.startsWith("s:") && e.seq > planned && (e.value as { plan?: { say: string } }).plan?.say === "cancel"); });

    // Both change it over the same version: the second is told, and nothing is overwritten.
    const other = await asha.mini.collab.room("subscriptions", { presenceMs: 0 }), key = (await until("the subscription", () => room.entries().find((e) => e.id.startsWith("s:")))).id;
    const seen = await until("the same version for both", () => { const e = room.get(key); return e && (e.value as { plan?: object }).plan && other.get(key)?.seq === e.seq ? e : undefined; });
    await room.update(key, { ...(seen.value as object), about: "Cancel under Billing" }, { ifSeq: seen.seq });
    await expect(other.update(key, { ...(seen.value as object), name: "Other" }, { ifSeq: seen.seq })).rejects.toMatchObject({ collabCode: "collab_conflict" });
    await vic.says("Cancel under Billing");

    // It costs more from now on: everyone reads what it was.
    await asha.says("Cancel under Billing");
    await asha.press("More for Hosting");
    await asha.anywhere("Change what");
    await asha.fill("Amount (€)", "300");
    await until("why the amount changes", () => words(document.body).includes("sees that it was €240 until today."));
    await asha.anywhere("Save changes");
    for (const p of [ben, vic]) await p.says("up from €240");
    expect(room.get(`p:${key.slice(2)}`)?.value).toMatchObject({ kind: "prices", past: [{ amount: 24000, currency: "EUR" }] });

    // What Mini on Asha's computer keeps of the list is enough for her morning reminder, which runs without the page.
    const [{ readCopies }, { entryProblem }] = await Promise.all([import("@mini/sdk/teamCopy"), import("../src/teamSubs")]);
    const copy = await until("Asha's copy", async () => {
      const [c] = await readCopies<Value>({ cap: asha.mini.cap } as unknown as WorkerCtx, "subscriptions", entryProblem, new Date().toISOString().slice(0, 10));
      return c?.entries.some((e) => e.id === key && (e.value as { about?: string }).about === "Cancel under Billing") && c.entries.some((e) => e.value.kind === "prices") ? c : undefined;
    });
    expect(copy.me).toBe(t.of("Asha").id);
    // And for an answer about it: the worker finds the same copy by the workspace it is asked in.
    expect(await t.of("Asha").action("bills.team.v1", {})).toMatchObject({ count: 1, subscriptions: [{ name: "Hosting", state: "to cancel", cost: 300, costBefore: [{ cost: 240, currency: "EUR" }], lookedAfterBy: "You", notNeededBy: ["Ben"] }] });

    // Ben asks for one that nobody pays for yet. Asha would use it, and pays for it from then on.
    await ben.press("Add a subscription");
    (await until("the choice", () => [...document.querySelectorAll<HTMLElement>("[role=radio]")].find((r) => words(r).includes("Ask for it first")))).click();
    await ben.fill("Name", "Figma");
    await ben.fill("Amount (€)", "15");
    for (const p of [asha, vic]) p.front(false);
    await ben.anywhere("Ask Studio");
    // Asha looks after the workspace and has another app in front: she is told, by the host of her own Mini. Vic is not.
    await until("the notice", () => asha.told().includes("Ben asks the team to pay for Figma"));
    asha.front(true); ben.front(false);
    for (const p of [asha, vic]) await p.says("Ben asked for it today · 1 would use it");
    expect(vic.find("I would use Figma")).toBeUndefined();
    await asha.press("I would use Figma");
    await ben.says("2 would use it");
    await asha.press("Figma, ");
    await asha.press("We pay for it now");
    // It is tried for free first, so whoever looks after it is asked about it before the first payment.
    await asha.fill("Renews next", day(6));
    [...document.querySelectorAll<HTMLElement>("label")].find((l) => words(l).includes("free trial"))?.click();
    await asha.anywhere("Add it");
    for (const p of [asha, ben, vic]) await p.says("Keep or cancel Figma");
    await vic.says("Free until");
    for (const p of [ben, vic]) await p.says("Asha looks after it · 2 use it");
    await until("the notice for Ben", () => ben.told().length > 0);
    expect([asha.told(), ben.told(), vic.told()]).toEqual([["Ben asks the team to pay for Figma"], ["The team pays for Figma now, which you asked for"], []]);

    // Asha asks everyone whether they use what Ben added. Ben is asked on top of his list, and Vic, who may only look, is not.
    await ben.press("Add a subscription");
    await ben.fill("Name", "Miro");
    await ben.fill("Amount (€)", "8");
    await ben.fill("Renews next", day(25));
    await ben.fill("Seats paid for", "3");
    await ben.anywhere("Add it");
    await asha.press("Miro, ");
    asha.front(false);
    await asha.press("Ask everyone if they use it");
    await ben.says("Do you use this?");
    expect(vic.find("I use Miro")).toBeUndefined();
    await ben.press("I use Miro");
    await asha.says("You asked everyone today. 1 has answered.");
    for (const p of [asha, vic]) await p.says("3 seats, 1 uses it");
    await until("answered", () => !words(ben.root).includes("Do you use this?"));

    // Ben can not look after it any more: Asha sees that and takes it over, and he is told. Vic is offered nothing.
    await ben.press("Miro, ");
    await ben.press("More for Miro");
    await ben.anywhere("Find someone to look after it");
    await asha.says("Needs someone to look after it");
    await vic.says("needs someone to look after it");
    expect(vic.find("I'll look after Miro")).toBeUndefined();
    ben.front(false);
    await asha.press("I'll look after Miro");
    await until("the notice for Ben", () => ben.told().includes("Asha looks after Miro now"));
    await ben.says("Asha looks after it");
    // Taking it over is one write, and clearing away what Ben said is the next.
    await until("what Ben said is gone", () => !room.entries().some((e) => e.id.startsWith("o:")));

    // It is done: over for everyone, and no longer in what the team pays.
    await asha.press("Hosting is cancelled");
    for (const p of [ben, vic]) await p.says("Cancelled (1)");
    expect(room.get(key)?.value).toMatchObject({ kind: "sub", over: expect.any(String) });

    // What the team may pay in a year: Asha sets it, everyone sees what is left, and Ben is offered no change to it.
    const more = (p: typeof asha) => p.root.querySelector<HTMLElement>('header [aria-label="More"]')?.click();
    more(asha);
    await asha.anywhere("Limit for a year");
    await asha.fill("Amount (€)", "1");
    await asha.anywhere("Set the limit");
    for (const p of [asha, ben, vic]) await p.says("over the €1 for a year");
    expect(room.get("l:year")?.value).toMatchObject({ kind: "limit", amount: 100, currency: "EUR", by: { id: id("Asha") } });
    other.close(); room.close();
    for (const p of [asha, ben, vic]) p.close();
  } finally { vi.unstubAllGlobals(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);
