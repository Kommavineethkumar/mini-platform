// @vitest-environment happy-dom
// Two people and one who may only look, with a real Portal and a real Mini each: what one does with a shared thing, and what the others
// then read. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import type { WorkerCtx } from "@mini/sdk/worker";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";
import type { Value } from "../src/equipment";

const APP = "dev.mini.belongings";
const THUMB = `data:image/jpeg;base64,/9j/${"A".repeat(40)}`;
/** A screen reader hears a comma where a dot is drawn. */
const words = (e: Element | null) => (e?.textContent ?? "").replace(/\u00a0/g, " ").replaceAll(" · , ", " · ");

/** Belongings' own page, on this person's `mini`. Every page has its own copy of the app. */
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

it.skipIf(!process.env.MINI_E2E_BINARY)("share a thing, ask for it and hand it on", async () => {
  // Beside the list, so that both can be read.
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: /min-width/.test(q), media: q, addEventListener() {}, removeEventListener() {} }));
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openApp(mini)) }; };
    const { thing } = await t.of("Asha").action("belongings.add.v1", { name: "Projector", place: "Cellar", price: 450, serial: "SN-77" }) as { thing: { id: string } };
    await t.of("Asha").action("belongings.photo.add.v1", { id: thing.id, photo: `${THUMB}BBBB`, thumb: THUMB });
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");
    const teamTab = async (p: typeof asha) => { const tab = await until("the team's tab", () => p.root.querySelectorAll<HTMLElement>('[aria-label="Whose things"] button')[1]); tab.click(); };
    await teamTab(ben); await teamTab(vic);
    await ben.says("share?");
    expect(vic.find("Add a shared thing")).toBeUndefined();

    // Asha shares it from her own list: people ask her first, and the price stays with her.
    await asha.press("Projector");
    await asha.press("More for Projector");
    await asha.anywhere("Share with");
    (await until("the box for its picture", () => document.querySelector<HTMLInputElement>("[role=dialog] input[type=checkbox]"))).click();
    await asha.anywhere("Share it");
    for (const p of [ben, vic]) await p.says("Free · ask Asha first · Cellar");
    const room = await ben.mini.collab.room("equipment", { presenceMs: 0 });
    for (const p of [ben, vic]) await until("the picture", () => p.root.querySelector(`img[src="${THUMB}"]`));
    const picture = await until("the picture in the room", () => room.get(`p:${thing.id}`));
    expect(picture.value).toEqual({ kind: "picture", url: THUMB });
    const things = () => room.entries().filter((e) => e.id !== picture.id);
    const [entry] = things(), id = (who: string) => t.of(who).id;
    expect(entry?.value).toMatchObject({ kind: "item", name: "Projector", place: "Cellar", ask: true, owner: { id: id("Asha") } });
    expect(JSON.stringify(entry)).not.toMatch(/450|SN-77/);

    // Vic only looks. Ben asks, and Asha reads it at the top of the team's list.
    await vic.press("Projector");
    await vic.says("Looked after by");
    for (const no of ["Take it", "Ask for it", "More for"]) expect(vic.find(no)).toBeUndefined();
    await ben.press("Projector");
    await ben.press("Ask for it");
    await ben.fill("When or what for (optional)", "Friday's demo");
    await ben.anywhere("Cancel");
    await ben.press("Ask for it");
    await ben.fill("When or what for (optional)", "Friday's demo");
    for (const p of [asha, vic]) p.front(false);
    [...document.querySelectorAll<HTMLButtonElement>("[role=dialog] button")].filter((b) => words(b) === "Ask for it").pop()?.click();
    // Asha has another app in front: she is told, by the host of her own Mini. Vic, whom nobody asked, is not.
    await until("the notice", () => asha.told().includes("Ben asks for Projector"));
    asha.front(true);
    ben.front(false);
    await teamTab(asha);
    await asha.says("asks for it: Friday's demo");
    await asha.press("Hand Projector to");
    await ben.says("You have it since today");
    await vic.says("has it since today");
    await until("the notice for Ben", () => ben.told().length > 0);
    expect([asha.told(), ben.told(), vic.told()]).toEqual([["Ben asks for Projector"], ["Asha handed you Projector"], []]);
    // The answered ask is gone from the room: Ben's page took it away.
    await until("one entry left", () => things().length === 1);

    // Ben brings it back. Then both reach for it over the same version: the second is told, and nothing is overwritten.
    await ben.press("It's back");
    await asha.says("Free · Cellar");
    // Two changes in a row from one person, each as soon as the page offers it.
    await asha.press("Projector");
    await asha.press("Take it");
    await asha.press("It's back");
    await until("back from both", () => { const v = things()[0]?.value as { holder?: object; had?: object[] } | undefined; return v && !v.holder && v.had?.length === 2; });
    const other = await asha.mini.collab.room("equipment", { presenceMs: 0 });
    const seen = await until("the same version for both", () => { const e = things()[0]; return e && !(e.value as { holder?: object }).holder && other.get(e.id)?.seq === e.seq ? e : undefined; });
    const days = (n: number) => { const d = new Date(Date.now() + n * 86_400_000); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const taken = { ...(seen.value as object), holder: { id: id("Ben"), name: "Ben", since: days(-1) } };
    await room.update(seen.id, taken, { ifSeq: seen.seq });
    await expect(other.update(seen.id, { ...(seen.value as object), place: "Attic" }, { ifSeq: seen.seq })).rejects.toMatchObject({ collabCode: "collab_conflict" });
    for (const p of [asha, vic]) await p.says("Ben has it since");

    // Asha and Ben are on two computers and pick the same day: the one who was second keeps the form, and reads who has it.
    const later = await until("the thing as it is now", () => { const e = things()[0]; return (e?.value as { holder?: object } | undefined)?.holder ? e : undefined; });
    await asha.press("Projector");
    await asha.press("Book days");
    await asha.fill("From", days(20));
    await room.update(later.id, { ...(later.value as object), next: [{ id: id("Ben"), name: "Ben", from: days(19), to: days(21) }] }, { ifSeq: later.seq });
    await vic.says("Booked days");
    await until("the booking on her page", () => (other.entries()[0]?.value as { next?: object[] } | undefined)?.next?.length === 1);
    await asha.anywhere("Book it");
    await until("who has these days", () => /Ben has booked .* Pick other days\./.test(words(document.querySelector("[role=dialog]"))));
    await asha.fill("From", days(23));
    await asha.anywhere("Book it");
    await until("both bookings", () => (things()[0]?.value as { next?: object[] } | undefined)?.next?.length === 2);
    await until("her form closed", () => !document.querySelector("[role=dialog]"));

    // What Mini on Ben's computer keeps of the list is enough for his morning reminder, which runs without the page.
    const [{ readCopies }, { entryProblem, morningOf }] = await Promise.all([import("@mini/sdk/teamCopy"), import("../src/equipment")]);
    const copy = await until("Ben's copy with both bookings", async () => {
      const [c] = await readCopies<Value>({ cap: ben.mini.cap } as unknown as WorkerCtx, "equipment", entryProblem, days(0)), v = c?.entries[0]?.value;
      return v?.kind === "item" && v.next?.length === 2 ? c : undefined;
    });
    expect(copy.me).toBe(id("Ben"));
    expect(morningOf(copy.entries, copy.me, days(22))).toEqual({ back: 0, mine: 0, wanted: 1, broken: 0, look: 0, care: 0 });
    // And for an answer about it: the worker finds the same copy by the workspace it is asked in.
    expect(await t.of("Ben").action("belongings.shared.v1", { query: "projector" })).toMatchObject({ count: 1, things: [{ name: "Projector", hasIt: "You", lookedAfterBy: "Asha", booked: [{ by: "You" }, { by: "Asha" }] }] });

    // Ben says that it does not work: Asha looks after it, so it waits for her, and she says when it works again.
    await ben.press("More for Projector");
    await ben.anywhere("Say it does not work");
    await ben.fill("What is wrong (optional)", "The lamp is gone");
    await ben.anywhere("Tell the team");
    for (const p of [asha, vic]) await p.says("Ben, today: The lamp is gone");
    expect(vic.find("It works again")).toBeUndefined();
    await until("both forms closed", () => !document.querySelector("[role=dialog]"));
    await asha.press("It works again");
    await until("it works for everyone", () => !words(vic.root).includes("Does not work") && !words(ben.root).includes("Does not work"));

    // Asha asks everyone to look for what they have. Ben has it since yesterday, so he is the one asked; Vic only reads it.
    await asha.press("More");
    await asha.anywhere("Check what is where");
    await asha.anywhere("Ask everyone");
    for (const p of [ben, vic]) await p.says("Asha asks everyone to look");
    await until("the notice for Ben", () => ben.told().includes("Asha asks you to look for Projector"));
    for (const no of ["I still have", "End the check", "Done"]) expect(vic.find(no)).toBeUndefined();
    await ben.press("I still have it");
    await asha.says("It was found.");
    await asha.press("Done");
    await until("the check over for everyone", () => [asha, ben, vic].every((p) => !words(p.root).includes("to look for what they have")));

    // Asha can not look after it any more. Ben is asked and does it from now on; Vic, who may only look, is asked nothing.
    await asha.press("More for Projector");
    await asha.anywhere("Find someone to look after it");
    for (const p of [ben, vic]) await p.says("Asha can't look after it any more.");
    expect(vic.find("I'll look after it")).toBeUndefined();
    await ben.press("I'll look after it");
    for (const p of [asha, vic]) await until("who looks after it now", () => !words(p.root).includes("look after it any more") && /Looked after by\s*Ben/.test(words(p.root)));
    expect(things()[0]?.value).toMatchObject({ owner: { id: id("Ben"), name: "Ben" } });
    // Ben writes down its regular care. Anyone who may change things does it, and everyone reads by whom; Vic is offered nothing.
    await ben.press("More for Projector");
    await ben.anywhere("Write down its regular care");
    await ben.fill("What it needs", "Clean the filter");
    await ben.anywhere("Save");
    for (const p of [asha, vic]) await p.says("Clean the filter, every 3 months");
    expect(vic.find("Done today: Clean the filter")).toBeUndefined();
    // Asha stops sharing it, and takes that back: it comes back for everyone as it was.
    await asha.press("More for Projector");
    await asha.anywhere("Stop sharing");
    await vic.says("share?");
    const undo = await until("its Undo", () => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => words(b) === "Undo" && /No longer shared/.test(words(b.closest("li,[role=status],.toast,.stack-toast") ?? b.parentElement?.parentElement ?? null))));
    undo.click();
    await vic.says("Ben has it since");
    await until("as it was", () => (things()[0]?.value as { holder?: { id: string } } | undefined)?.holder?.id === id("Ben"));
    // Asha needs it again. Ben has another app in front: he is told, and she is when it is back.
    await asha.press("Projector");
    await asha.press("More for Projector");
    ben.front(false);
    await asha.anywhere("Ask for it back…");
    await asha.anywhere("Ask for it back");
    await vic.says("Asha asked Ben to bring it back by");
    await until("the notice for Ben", () => ben.told().some((s) => s.startsWith("Asha asks for Projector back by ")));
    ben.front(true); asha.front(false);
    await ben.says("Asha asks for it back by");
    await ben.press("It's back");
    await until("the notice for Asha", () => asha.told().includes("Projector is back, as you asked"));
    await until("nobody asks any more", () => !room.entries().some((e) => e.id.startsWith("b:")));
    await vic.says("Free");
    // A screen goes with the projector: Asha says so, and Ben takes both in one press and brings both back.
    await ben.press("Add a shared thing");
    await ben.fill("What is it", "Screen");
    await ben.anywhere("Add it");
    await asha.press("Projector");
    await asha.press("More for Projector");
    await asha.anywhere("Choose what goes with it…");
    (await until("the choice", () => [...document.querySelectorAll<HTMLInputElement>("[role=dialog] input[type=checkbox]")].find((i) => i.labels?.[0]?.textContent === "Screen"))).click();
    await asha.anywhere("Save");
    await vic.press("Screen");
    await vic.says("Goes with");
    await ben.press("Projector");
    await ben.press("Take both");
    await vic.says("2 things, 2 in use");
    await ben.press("Both are back");
    await until("both are free", () => !room.entries().some((e) => (e.value as { holder?: object }).holder));
    await vic.says("2 things");
    // Ben needs what nobody shares yet. Asha is told, shares hers, and he is told; once he has it the question is gone. Vic reads the thing only.
    asha.front(false);
    await ben.press("More");
    await ben.anywhere("Ask who has a thing");
    await ben.fill("What do you need", "Label printer");
    await ben.anywhere("Ask everyone");
    await until("the notice for Asha", () => asha.told().includes("Ben asks who has this: Label printer"));
    asha.front(true); ben.front(false);
    expect(words(vic.root)).not.toContain("Label printer");
    await asha.press("I have one: Label printer");
    await asha.fill("What is it", "Brother P900");
    await asha.anywhere("Add it");
    await until("the notice for Ben", () => ben.told().includes("Asha has one: Brother P900"));
    await vic.says("3 things");
    expect(asha.find("I have one")).toBeUndefined();
    await ben.press("Show Brother P900");
    await ben.press("Take it");
    await until("nobody asks any more", () => !room.entries().some((e) => e.id.startsWith("w:")));
    other.close(); room.close();
    for (const p of [asha, ben, vic]) p.close();
  } finally { vi.unstubAllGlobals(); vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);
