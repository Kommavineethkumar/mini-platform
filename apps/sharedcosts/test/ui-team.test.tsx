// @vitest-environment happy-dom
// The view with a team behind it: what Asha sees who shares, Ben who opens it, and Vic who may only look.
import { createTestHost, type TestHost } from "@mini/sdk/testing";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import manifest from "../manifest.json";
import { TeamGroups } from "../src/teamRooms";
import worker from "../src/worker";
import { spendingBeside } from "./neighbour";
import { later, type Person, Team } from "./teamHarness";

const shell = vi.hoisted(() => ({
  linkable: [] as unknown[],
  call: null as null | ((action: string, input: unknown) => Promise<unknown>), cap: null as null | ((...a: unknown[]) => Promise<unknown>),
  collab: undefined as unknown, params: {} as Record<string, unknown>, shown: [] as unknown[], did: [] as string[], apps: [] as { id: string }[], opener: null as null | ((key: string) => void), sent: null as null | ((i: unknown) => void),
}));
vi.mock("@mini/sdk", async (orig) => {
  const call = (action: string, input: unknown): Promise<unknown> => shell.call?.(action, input) ?? Promise.reject(new Error("No host")), off = () => () => {};
  return {
    ...await orig<typeof import("@mini/sdk")>(),
    mini: {
      call, typed: () => ({ call }), cap: (...a: unknown[]) => shell.cap?.(...a), request: () => Promise.resolve(shell.apps), ui: { setTitle: () => {}, openView: () => {} }, app: { id: "dev.mini.sharedcosts" }, get view() { return { id: "main", slot: "pane", params: shell.params }; }, get collab() { return shell.collab; },
      on: (name: string, f: (v: unknown) => void) => { if (name === "intent") shell.sent = f; return () => {}; }, onResync: off, onActive: (f: (v: boolean) => void) => { f(true); return () => {}; }, activeInterval: off,
      shared: { show: (i: unknown) => { shell.shown.push(i); }, did: (words: string) => { shell.did.push(words); }, gone: (key: string) => { shell.did.push(`gone ${key}`); }, linkable: (i: unknown) => { shell.linkable.push(i); }, onOpen: (f: (key: string) => void) => { shell.opener = f; return () => {}; } },
    },
  };
});
import { App } from "../src/App";

let team: Team, asha: { host: TestHost; groups: TeamGroups }, flat: string, root: HTMLElement;
const stops: (() => void)[] = [];
const run = (host: TestHost, action: string, input: object): Promise<{ group: { id: string } }> => host.run(worker, `sharedcosts.${action}.v1`, input);
const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await act(async () => { await later(2); }); };
async function until<T>(what: string, read: () => T | Promise<T>): Promise<NonNullable<T>> {
  for (let i = 0; i < 150; i++) { const v = await read(); if (v) return v as NonNullable<T>; await act(async () => { await later(10); }); }
  throw new Error(`Never: ${what}. There is: ${text()}`);
}
const text = (): string => (document.body.textContent ?? "").replace(/\s+/g, " ");
const says = (t: string): Promise<unknown> => until(`“${t}”`, () => text().includes(t));
const names = (q = "button, [role=menuitem]"): string[] => [...document.querySelectorAll<HTMLElement>(q)].map((e) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim());
const button = (name: string): HTMLElement | undefined => [...document.querySelectorAll<HTMLElement>(".mini-dialog button"), ...document.querySelectorAll<HTMLElement>("button, [role=menuitem]")].find((e) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim() === name);
const press = async (name: string): Promise<void> => { const b = await until(`the button ${name}, of ${names().join(" | ")}`, () => button(name)); await act(async () => { b.click(); }); await settle(); };

const fill = async (label: string, value: string): Promise<void> => {
  const input = await until(`the field ${label}`, () => [...document.querySelectorAll("label")].find((l) => (l.textContent ?? "").trim() === label)?.closest(".field, div")?.querySelector("input"));
  await act(async () => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
};

/** Opens the app as this person, on a Mini of their own. */
async function open(person: Person, host = createTestHost({ manifest }), params: Record<string, unknown> = {}): Promise<TestHost> {
  shell.collab = person.collab;
  shell.cap = host.ctx.cap as never;
  // The page reaches a neighbour through the host, like the worker does.
  shell.call = (action, input) => (action.startsWith("spending.") ? host.ctx.invoke(action, input) : host.run(worker, action, input));
  shell.params = params;
  await act(async () => { render(<App />, root); });
  await settle();
  return host;
}
/** Asha's Mini, with a flat that has one cost, and a group that is nobody else's business. */
beforeEach(async () => {
  team = new Team();
  shell.shown = []; shell.did = [];
  shell.opener = null;
  shell.apps = [];
  const host = createTestHost({ manifest });
  asha = { host, groups: new TeamGroups({ cap: host.ctx.cap, invoke: host.ctx.invoke, collab: team.person("u1", "Asha").collab, changed: () => {}, tell: () => {}, did: () => {}, onActive: (cb) => { cb(true); return () => {}; } }) };
  flat = (await run(host, "group.add", { name: "Flat", people: ["Ben", "Cara"], currency: "INR" })).group.id;
  await run(host, "cost.add", { group: flat, what: "Rent", amount: 900, paidBy: "me" });
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => { await act(async () => { render(null, root); }); document.body.replaceChildren(); for (const s of stops.splice(0)) s(); });
async function ashaShares(): Promise<void> { stops.push(asha.groups.start()); await asha.groups.has("x"); await asha.groups.share(flat); }

describe("whoever shares", () => {
  it("is told what the others will see, shares with one press, and takes it back", async () => {
    await open(team.person("u1", "Asha"), asha.host, { group: flat });
    expect(shell.shown).toEqual([null]);
    await press("More");
    await press("Share with Mini HQ…");
    await says("Everyone in Mini HQ sees the whole group");
    expect(text()).toContain("Mini moves no money.");
    expect([...document.querySelectorAll(".mini-dialog .btn.primary")].map((b) => b.textContent)).toEqual(["Share group"]);
    await press("Share group");
    await says("Shared Flat with Mini HQ.");
    expect(document.querySelector(".head .shared")?.textContent).toBe("Shared with Mini HQ by you");
    expect(text()).not.toContain("Which one are you?");
    expect(shell.shown.at(-1)).toEqual({ key: flat, title: "Flat" });
    // Mini knows that the group is on screen by then, so the others hear that it was shared.
    expect(shell.did).toEqual(["shared it"]);
    await press("More");
    expect(names("[role=menuitem]")).toEqual(["Record a payment", "People", "Name and currency", "Set a budget", "Export as a spreadsheet", "Recently deleted…", "Archive group", "Stop sharing…"]);
    await press("Stop sharing…");
    await says("The group is yours alone again");
    await press("Stop sharing");
    await says("Flat is yours alone again.");
    expect(shell.did).toEqual(["shared it", `gone ${flat}`]);
    expect(document.querySelector(".head .shared")?.textContent).toBe("Only you can see this group. Share with Mini HQ…");
    expect(shell.shown.at(-1)).toBeNull();
    await press("More");
    expect(names("[role=menuitem]")).toContain("Delete group");
  });
  it("keeps the group when it does not go through", async () => {
    await open(team.person("u1", "Asha"), asha.host, { group: flat });
    team.before = () => { throw Object.assign(new Error("no"), { collabCode: "collab_offline" }); };
    await press("More");
    await press("Share with Mini HQ…");
    await press("Share group");
    expect(document.querySelector(".mini-dialog [role=alert]")?.textContent).toContain("Nothing was changed. Try again when you are online.");
    expect(document.querySelector(".head .shared")?.textContent).toBe("Only you can see this group. Share with Mini HQ…");
  });
  it("is offered where the group says only you see it", async () => {
    await open(team.person("u1", "Asha"), asha.host, { group: flat });
    await act(async () => { document.querySelector<HTMLElement>(".head .shared button")?.click(); });
    await press("Share group");
    await says("Shared Flat with Mini HQ.");
    expect(document.querySelector(".head .shared")?.textContent).toBe("Shared with Mini HQ by you");
  });
  it("is not offered it in a personal Mini, or an older one", async () => {
    const person = team.person("u1", "Asha");
    person.mode = "personal";
    await open(person, asha.host, { group: flat });
    await press("More");
    expect(names("[role=menuitem]").join()).not.toMatch(/Share|sharing/);
    await act(async () => { render(null, root); });
    shell.collab = undefined;
    await act(async () => { render(<App />, root); });
    await press("More");
    expect(names("[role=menuitem]").join()).not.toMatch(/Share|sharing/);
  });
});

describe("a cost in a shared group", () => {
  it("can be split like the last one with its name, also when the person has a part in it under their own name", async () => {
    await run(asha.host, "cost.add", { group: flat, what: "Power", amount: 100, paidBy: "me", split: "percent", shares: [{ person: "me", value: 40 }, { person: "Ben", value: 60 }] });
    await ashaShares();
    await open(team.person("u1", "Asha"), asha.host, { group: flat });
    await says("Shared with Mini HQ by you");
    await press("Add cost");
    await fill("What for", "power");
    await press("Split it like “Power” from today");
    expect([...document.querySelectorAll<HTMLInputElement>(".mini-dialog input")].map((i) => i.value).filter((v) => v === "40" || v === "60")).toEqual(["40", "60"]);
  });
});

describe("a teammate", () => {
  it("writes their own shares into Spending, once they said who they are, and nobody else hears of it", async () => {
    await ashaShares();
    shell.apps = [{ id: "dev.mini.spending" }];
    const spending = spendingBeside(), host = createTestHost({ manifest, actions: spending.actions });
    await open(team.person("u2", "Ben"), host);
    await says("Shared by Asha");
    await act(async () => { document.querySelector<HTMLElement>("[data-group] button")?.click(); });
    await says("Which one are you?");
    await press("More");
    expect(names("[role=menuitem]")).not.toContain("My shares in Spending");
    await press("Ben");
    await says("You owe ₹300");
    if (!button("My shares in Spending")) await press("More");
    expect(names("[role=menuitem]")).toEqual(["Record a payment", "People", "Name and currency", "Set a budget", "Export as a spreadsheet", "My shares in Spending", "Recently deleted…", "Archive group"]);
    await press("My shares in Spending");
    expect(text()).toContain("The others in this group do not see any of this.");
    await press("Write my shares into Spending");
    await press("Save");
    await until("the share", async () => (await spending.rows()).length === 1);
    expect((await spending.rows())[0]).toContain("Rent 300");
    expect(JSON.stringify([...team.rooms].map(([k, v]) => [k, [...v]]))).not.toMatch(/spen[dt]/i);
  });
  it("finds a cost that somebody deleted, and brings it back for everyone", async () => {
    await ashaShares();
    await asha.groups.run((ctx) => (worker["sharedcosts.cost.add.v1"] as (i: unknown, c: unknown) => Promise<unknown>)({ group: flat, what: "Gas", amount: 60, paidBy: "Cara" }, ctx));
    await open(team.person("u2", "Ben"));
    await says("Shared by Asha");
    await act(async () => { document.querySelector<HTMLElement>("[data-group] button")?.click(); });
    await press("Ben");
    await press("More");
    await press("Recently deleted…");
    await says("Nothing was deleted in the last 30 days.");
    await press("Close");
    await press("More for Gas");
    await act(async () => { [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((e) => e.textContent?.startsWith("Delete"))?.click(); });
    await says("Deleted Gas");
    await until("no Gas in the room", () => ![...team.room(`group.${flat}`).values()].some((e) => e.value.what === "Gas"));
    await press("More");
    await press("Recently deleted…");
    await says("Everyone in Mini HQ sees these.");
    await until("the row", () => document.querySelector(".past-deleted li")?.textContent?.includes("Deleted by you, just now · ₹60, today"));
    await press("Bring back Gas");
    await says("Nothing was deleted in the last 30 days.");
    // The Undo of the deletion has nothing left to undo.
    expect(names()).not.toContain("Undo");
    expect([...team.room(`group.${flat}`).values()].filter((e) => e.value.what === "Gas")).toHaveLength(1);
    await press("Close");
    expect(document.querySelector(".costs")?.textContent).toContain("Gas");
    expect(shell.did.slice(-2)).toEqual(["deleted a cost", "brought back a cost"]);
    // It is on nobody's list of deleted things any more.
    await until("an empty past", () => team.room(`group.${flat}-past`).size === 0);
  });
  it("reads that a group is not shared any more, also when their shares were on their way into Spending just then", async () => {
    await ashaShares();
    shell.apps = [{ id: "dev.mini.spending" }];
    await open(team.person("u2", "Ben"), createTestHost({ manifest, actions: spendingBeside().actions }));
    await says("Shared by Asha");
    await act(async () => { document.querySelector<HTMLElement>("[data-group] button")?.click(); });
    await says("Which one are you?");
    const call = shell.call;
    let go: () => void = () => {}, answered = false;
    const gate = new Promise<void>((done) => { go = done; });
    shell.call = async (action, input) => {
      if (action !== "sharedcosts.spending.write.v1") return call?.(action, input);
      await gate;
      try { return await call?.(action, input); } finally { answered = true; }
    };
    await press("Ben");
    await act(async () => { await later(900); });
    await act(async () => { await asha.groups.stop(flat); });
    await says("“Flat” is no longer shared with Mini HQ.");
    go();
    await until("the late answer", () => answered);
    await settle();
    expect(text()).toContain("“Flat” is no longer shared with Mini HQ.");
    expect(text()).not.toContain("There is no group yet.");
  });
  it("says who they are, sees what they owe, and adds a cost that the others get", async () => {
    await run(asha.host, "group.add", { name: "Secret gift", people: ["Dan"] });
    await ashaShares();
    await open(team.person("u2", "Ben"));
    // The only group there is opens by itself or is one press away.
    if (!document.querySelector("h1[tabindex]")) { await says("Shared by Asha"); const row = document.querySelector<HTMLElement>("[data-group] button"); await act(async () => { row?.click(); }); }
    await says("Shared with Mini HQ by Asha");
    await says("Which one are you?");
    expect(names(".who button")).toEqual(["Ben", "Cara", "Add me"]);
    expect(text()).not.toContain("You owe");
    expect(text()).toContain("spent in all.");
    expect(text()).not.toContain("Your share");
    await act(async () => { [...document.querySelectorAll<HTMLElement>(".who button")][0]?.click(); });
    await says("You are Ben in Flat.");
    await says("You owe ₹300");
    expect(document.querySelector(".who")).toBeNull();
    expect(text()).toContain("Asha paid");
    expect(text()).toContain("Your share is ₹300.");
    expect(document.activeElement?.tagName).toBe("H1");

    await press("Add cost");
    // In a form the person is "Me", whatever the others read.
    expect(names('[data-at="paid"] button')).toEqual(["Asha", "Me", "Cara", "Several people"]);
    const type = async (at: string, v: string): Promise<void> => { const f = document.querySelector<HTMLInputElement>(`[data-at="${at}"] input`); await act(async () => { if (f) { f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); } }); };
    await type("what", "Internet");
    await type("amount", "60");
    await act(async () => { [...document.querySelectorAll<HTMLElement>('[data-at="paid"] button')][1]?.click(); });
    await press("Add cost");
    await says("Added Internet, ₹60");
    expect(JSON.stringify([...team.room(`group.${flat}`).values()])).toContain("Internet");
    await press("Undo");
    await says("Undone.");
    expect(JSON.stringify([...team.room(`group.${flat}`).values()])).not.toContain("Internet");
    expect(text()).not.toContain("Secret gift");

    // Not Ben after all: the question comes back.
    await press("More");
    expect(names("[role=menuitem]").join()).not.toMatch(/Delete|sharing/);
    await press("People");
    await press("Not you? Ben");
    await says("Which one are you?");
  });
  it("saves nothing they did not change, so a name a teammate changed meanwhile stays", async () => {
    await run(asha.host, "cost.add", { group: flat, what: "Taxi", amount: 9 });
    await ashaShares();
    await open(team.person("u2", "Ben"));
    if (!document.querySelector("h1[tabindex]")) { await says("Shared by Asha"); const row = document.querySelector<HTMLElement>("[data-group] button"); await act(async () => { row?.click(); }); }
    await says("Shared with Mini HQ by Asha");
    await press("More");
    await press("Name and currency");
    const room = team.room(`group.${flat}`), row = room.get("g");
    if (row) room.set("g", { ...row, value: { ...row.value, name: "Loft" }, seq: 1000 });
    team.tell(`group.${flat}`);
    await until("the new name", () => document.querySelector("h1")?.textContent?.includes("Loft"));
    await press("Save");
    await settle();
    expect(room.get("g")?.value.name).toBe("Loft");
  });
  it("is told when the group on screen is not shared any more, and is back at the list", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"), undefined, { group: flat });
    shell.opener?.(flat);
    await says("Shared with Mini HQ by Asha");
    await press("Add cost");
    await asha.groups.stop(flat);
    await says("“Flat” is no longer shared with Mini HQ.");
    expect(document.querySelector(".mini-dialog")).toBeNull();
    expect(document.querySelector("h1[tabindex]")).toBeNull();
    expect(shell.shown.at(-1)).toBeNull();
  });
  it("gets a link to a group opened, or a plain word that it is not shared", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    shell.opener?.("g_nothere");
    await says("That group is not shared with you here, or not any more.");
    shell.opener?.(flat);
    await says("Shared with Mini HQ by Asha");
  });
  it("keeps what was begun when a link to a group is pressed", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    shell.opener?.(flat);
    await says("Shared with Mini HQ by Asha");
    await press("Add cost");
    shell.opener?.(flat);
    await says("Finish or close what is open in Shared costs first.");
    expect(document.querySelector(".mini-dialog")).not.toBeNull();
  });
  it("asked for a trip's costs, gets the group a teammate shared and not a second one", async () => {
    await run(asha.host, "group.update", { group: flat, trip: "trip1" });
    await ashaShares();
    const host = await open(team.person("u2", "Ben"), createTestHost({ manifest }), { forTrip: { id: "trip1", name: "Lisbon", people: ["Asha"], cost: { what: "Hotel" } } });
    await says("Add cost");
    await until("the cost filled in", () => [...document.querySelectorAll("input")].some((i) => i.value === "Hotel"));
    expect(text()).not.toContain("Split what this trip costs");
    expect(((await host.run(worker, "sharedcosts.groups.list.v1", {})) as { groups: unknown[] }).groups).toHaveLength(1);
  });

  it("adds a cost from text another app sent, for everyone in the group", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    await act(async () => { shell.sent?.({ intent: "share.text", data: { text: "I paid ₹60 for the internet" } }); });
    await until("the cost filled in", () => [...document.querySelectorAll("input")].some((i) => i.value === "Internet"));
    await press("Add cost");
    await says("Added Internet, ₹60");
    expect(JSON.stringify([...team.room(`group.${flat}`).values()])).toContain("Internet");
  });

  it("is asked whether a payment to them came, says yes with one press, and can take it back", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    shell.opener?.(flat);
    await press("Ben");
    expect(text()).not.toContain("Did this payment reach you?");
    for (const amount of [40, 50]) await act(async () => { await (worker["sharedcosts.payment.add.v1"] as (i: unknown, c: unknown) => Promise<unknown>)({ group: flat, from: "Me", to: "Ben", amount }, asha.groups.ctx()); });
    await says("Did these payments reach you?");
    expect(names(".who button")).toEqual(["Open: Asha paid you ₹50", "Confirm: Asha paid you ₹50", "Open: Asha paid you ₹40", "Confirm: Asha paid you ₹40"]);
    await press("Confirm: Asha paid you ₹50");
    await says("Confirmed: Asha paid you, ₹50.");
    await says("Payment, confirmed by you");
    await says("Did this payment reach you?");
    await press("Undo");
    await says("Did these payments reach you?");
    await press("Confirm: Asha paid you ₹40");
    await until("one left", () => names(".who button").length === 2);
    button("Confirm: Asha paid you ₹50")?.focus();
    await press("Confirm: Asha paid you ₹50");
    await until("no question", () => !document.querySelector(".who"));
    // The keyboard is not lost with the button that went.
    expect(document.activeElement?.tagName).toBe("H1");
    // It can be said the other way later, from the payment's own menu.
    await act(async () => { button("More for Asha paid you")?.click(); });
    await press("Take confirmation back");
    await says("Not confirmed any more: Asha paid you");
    expect(shell.did).toEqual(["confirmed a payment", "took a change back", "confirmed a payment", "confirmed a payment", "changed a payment"]);
    await says("Did this payment reach you?");
  });
  it("asks about a cost that does not look right, and takes that back once it was answered", async () => {
    await ashaShares();
    await open(team.person("u2", "Ben"));
    shell.opener?.(flat);
    await press("Ben");
    await act(async () => { button("More for Rent")?.click(); });
    await press("Ask about this cost…");
    await says("Asha can change the cost or say that it is right.");
    await press("I was not part of this");
    await press("Ask");
    await says("Asked about Rent, ₹900.");
    await says("You asked to check this: “I was not part of this”");
    expect(document.querySelector(".who")).toBeNull();
    const id = document.querySelector<HTMLElement>("[data-entry]")?.dataset.entry;
    await act(async () => { await (worker["sharedcosts.cost.answer.v1"] as (i: unknown, c: unknown) => Promise<unknown>)({ id }, asha.groups.ctx()); });
    await says("Asha said that it is right");
    await act(async () => { button("More for Rent")?.click(); });
    await says("Ask about this cost…");
    await press("Take question back");
    await says("Took back the question about Rent.");
    await until("no question", () => !text().includes("You asked to check this"));
    expect(shell.did).toEqual(["asked about a cost", "took a question back"]);
  });
  it("is shown what a teammate asks about, and says that the cost is right or changes it", async () => {
    await ashaShares();
    const ashaDoes = (action: string, input: object): Promise<{ entry: { id: string } }> => (worker[action as "sharedcosts.cost.add.v1"] as (i: unknown, c: unknown) => Promise<never>)(input, asha.groups.ctx());
    await open(team.person("u2", "Ben"));
    shell.opener?.(flat);
    await press("Ben");
    let ids: string[] = [];
    await act(async () => { for (const what of ["Taxi", "Milk"]) ids = [...ids, (await ashaDoes("sharedcosts.cost.add.v1", { group: flat, what, amount: 30, paidBy: "Ben" })).entry.id]; });
    await says("Milk");
    await act(async () => { for (const id of ids) await ashaDoes("sharedcosts.cost.question.v1", { id, text: "Was it 20?" }).catch((e: Error) => expect(e.message).toContain("You wrote this down yourself")); });
    expect(document.querySelector(".who")).toBeNull();
    for (const what of ["Bus", "Tea"]) { await press("Add cost"); await fill("What for", what); await fill("Amount (₹)", "20"); await press("Add cost"); await says(`Added ${what}, ₹20.`); }
    ids = [...document.querySelectorAll<HTMLElement>("[data-entry]")].filter((e) => /Bus|Tea/.test(e.textContent ?? "")).map((e) => e.dataset.entry ?? "");
    await until("Asha has them", async () => ((await run(asha.host, "costs.list", { group: flat })) as unknown as { entries: unknown[] }).entries.length === 5);
    await act(async () => { for (const id of ids) await ashaDoes("sharedcosts.cost.question.v1", { id, text: "Was it 10?" }); });
    await says("Can you check these costs?");
    expect(names(".who button").sort()).toEqual(["It is right: Bus ₹20", "It is right: Tea ₹20", "Open: Bus ₹20", "Open: Tea ₹20"]);
    await press("It is right: Bus ₹20");
    await says("Kept as it is: Bus, ₹20.");
    await says("Can you check this cost?");
    await says("Asha asked to check this: “Was it 10?”. You said that it is right");
    await press("Open: Tea ₹20");
    await says("Once you save, that is answered.");
    await fill("Amount (₹)", "10");
    await press("Save");
    await until("no question", () => !document.querySelector(".who"));
    expect(shell.did).toEqual(["added a cost", "added a cost", "answered a question about a cost", "changed a cost"]);
  });
  it("who may only look is asked for a group of their own when text comes for a cost", async () => {
    await ashaShares();
    await open(team.person("u4", "Vic", "viewer"));
    await act(async () => { shell.sent?.({ intent: "share.text", data: { text: "Internet ₹60" } }); });
    await says("Make one, and the cost comes next.");
  });
  it("who may only look sees the budget, there and in the insights, and cannot change it", async () => {
    await ashaShares();
    await asha.groups.run((ctx) => (worker["sharedcosts.group.update.v1"] as (i: unknown, c: unknown) => Promise<unknown>)({ group: flat, budget: 1000, budgetEach: true }, ctx));
    const vic = team.person("u4", "Vic", "viewer"), who = vi.fn();
    Object.assign(vic.collab, { who });
    await open(vic);
    shell.opener?.(flat);
    await says("Shared with Mini HQ by Asha. You can look, not change.");
    await press("Ask for access…");
    expect(who).toHaveBeenCalledWith({ ask: true });
    await says("budget spent");
    await press("Insights");
    await says("for each of");
    expect(names().filter((n) => /budget/i.test(n))).toEqual([]);
  });
  it("who may only look reads everything and is offered nothing that would fail", async () => {
    await ashaShares();
    await open(team.person("u4", "Vic", "viewer"));
    shell.opener?.(flat);
    await says("Shared with Mini HQ by Asha. You can look, not change.");
    await says("Ben pays Asha");
    expect(names().filter((n) => /^(Add|Paid|Undo|More for)/.test(n))).toEqual([]);
    expect(document.querySelector(".who")).toBeNull();
    await press("More");
    expect(names("[role=menuitem]")).toEqual(["Export as a spreadsheet", "Recently deleted…"]);
    await act(async () => { document.querySelector<HTMLElement>("[data-entry] button")?.click(); });
    await says("Asha’s share");
    expect(names(".mini-dialog button").filter((n) => /Save|Delete/.test(n))).toEqual([]);
  });
  it("sees that they are offline, and what they add then is not lost", async () => {
    await ashaShares();
    const ben = team.person("u2", "Ben");
    await open(ben);
    shell.opener?.(flat);
    await says("Shared with Mini HQ by Asha");
    expect(shell.linkable.at(-1)).toEqual({ key: flat, title: "Flat" });
    await act(async () => { ben.now({ online: false }); });
    await says("You are offline, so changes go out later");
    await act(async () => { ben.now({ online: true }); });
    await until("online", () => !text().includes("You are offline"));
  });
  it("sees the insights of a shared group like of one's own, and a kind that one chooses reaches the others", async () => {
    await ashaShares();
    const vic = await open(team.person("u4", "Vic", "viewer"));
    shell.opener?.(flat);
    await says("Ben pays Asha");
    await press("Insights");
    await says("Spent in all₹9001 cost");
    // Vic has not said who they are in the group, so there is no share of theirs to tell.
    expect(text()).not.toContain("Your share");
    await press("Home and bills: ₹900, 1 cost, 100%");
    await act(async () => { document.querySelector<HTMLElement>(".behind [data-col]")?.click(); });
    await says("Asha’s share");
    expect(await vic.run(worker, "sharedcosts.insights.v1", { group: flat })).toMatchObject({ total: 900, people: [{ name: "Asha", paid: 900 }, {}, {}] });
    await act(async () => { render(null, root); });
    await open(team.person("u2", "Ben"));
    shell.opener?.(flat);
    await says("Shared with Mini HQ by Asha");
    await act(async () => { document.querySelector<HTMLElement>("[data-entry] button")?.click(); });
    await press("More details");
    const kind = await until("the kind", () => [...document.querySelectorAll("select")].find((x) => [...x.options].some((o) => o.value === "fun")));
    await act(async () => { kind.value = "fun"; kind.dispatchEvent(new Event("change", { bubbles: true })); });
    await press("Save");
    await until("the room has it", () => JSON.stringify([...team.room(`group.${flat}`).values()]).includes('"category":"fun"'));
    await until("Asha has it", async () => ((await asha.host.run(worker, "sharedcosts.insights.v1", { group: flat })) as { kinds: { kind: string }[] }).kinds[0]?.kind === "fun");
  });
});
