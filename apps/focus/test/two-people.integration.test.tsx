// @vitest-environment happy-dom
// Two people and one who may only look, with a real Portal and a real Mini each: what Asha does in Focus, and what Ben's and Vic's
// pages then say. Skipped without MINI_E2E_BINARY (tools/e2e/two-people.ts says how to run it).
import type { Mini } from "@mini/sdk";
import { expect, it, vi } from "vitest";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.focus";

/** Focus's own page, on this person's `mini`. Every page has its own copy of the app. */
async function openFocus(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini }));
  const [{ App }, { h, render }] = await Promise.all([import("../src/App"), import("preact")]);
  const root = document.createElement("div");
  document.body.append(root);
  render(h(App, {}), root);
  const button = (text: string) => [...root.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent?.trim().startsWith(text) && !b.disabled);
  return {
    root,
    toggle: () => root.querySelector<HTMLButtonElement>(".in-focus [role=switch]:not(:disabled)"),
    lines: () => [...root.querySelectorAll(".in-focus li .in-focus-line")].map((l) => l.textContent ?? ""),
    button,
    press: async (text: string) => { (await until(`the button ${text}`, () => button(text))).click(); },
    close: () => { render(null, root); root.remove(); },
  };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("focus together in a team workspace", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openFocus(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), vic = await open("Vic");

    // Asha starts first and shares second: only the switch puts her on anyone's list.
    await until("both switches", () => asha.toggle() && ben.toggle());
    await asha.press("Start");
    await until("Asha's block", () => asha.button("Pause"));
    expect(ben.lines()).toEqual([]);
    asha.toggle()?.click();
    const line = await until("Asha on Ben's list", () => ben.lines()[0]);
    expect(line).toMatch(/^Asha until \d/);
    await until("Asha on Vic's list", () => vic.lines()[0] === line);
    expect(vic.root.querySelector("[role=switch]")).toBeNull();
    const room = await ben.mini.collab.room("in-focus", { presenceMs: 0 });
    expect(room.entries().map((e) => ({ id: e.id, by: e.by, keys: Object.keys(e.value as object).sort() }))).toEqual([{ id: t.of("Asha").id, by: t.of("Asha").id, keys: ["from", "name", "until"] }]);

    // Ben shares too, and joins: his block ends in the same minute, and Vic reads one line.
    ben.toggle()?.click();
    await until("Ben's switch", () => ben.toggle()?.getAttribute("aria-checked") === "true");
    // A join counts whole minutes: not in the last seconds of one, or the clock may move on between the press and the start.
    await until("room in this minute", () => new Date().getSeconds() < 57);
    await ben.press("Join");
    const when = line.replace("Asha ", "");
    await until("one line for both", () => vic.lines().join() === `Asha and Ben ${when}`);
    await until("Ben's own line", () => ben.lines().join() === `You and Asha ${when}`);
    expect((await t.of("Ben").action("focus.session.status.v1") as { session: { title: string } }).session.title).toBe("Focus with Asha");

    // Paused from outside the page (the menu bar runs the same action): the open page takes the entry away, and back.
    await t.of("Asha").action("focus.session.pause.v1");
    await until("Asha gone while paused", () => vic.lines().join() === `Ben ${when}`);
    await t.of("Asha").action("focus.session.resume.v1");
    await until("Asha back", () => /Asha/.test(vic.lines().join()));

    // With her page closed nothing is written; it is put right when she opens Focus again.
    asha.close();
    await t.of("Asha").action("focus.session.cancel.v1");
    await new Promise((r) => setTimeout(r, 400));
    expect(room.get(t.of("Asha").id)).toBeDefined();
    const again = await openFocus(asha.mini);
    await until("Asha's old entry gone", () => !/Asha/.test(vic.lines().join()) && !room.get(t.of("Asha").id));
    expect(again.toggle()?.getAttribute("aria-checked")).toBe("true");

    // Switched off, Ben is off every list at once, while his block runs on.
    ben.toggle()?.click();
    await until("Ben gone", () => vic.lines().length === 0 && room.entries().length === 0);
    expect(ben.button("Pause")).toBeDefined();
    room.close();
    for (const p of [again, ben, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a note that can't wait reaches someone who chose its writer", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cara", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openFocus(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), cara = await open("Cara"), vic = await open("Vic");
    const text = (p: { root: Element }, sel: string) => p.root.querySelector(sel)?.textContent ?? "";
    const box = (p: typeof ben, label: string) => [...p.root.querySelectorAll<HTMLLabelElement>("label.mini-check")].find((l) => l.textContent?.trim() === label)?.querySelector("input");
    const write = async (p: typeof ben, words: string, now: boolean) => {
      await p.press("Leave a note");
      const input = await until("the box", () => p.root.querySelector<HTMLInputElement>(".note-field input"));
      input.value = words; input.dispatchEvent(new Event("input", { bubbles: true }));
      if (now) { (await until("the choice", () => box(p, "It can’t wait"))).click(); await until("the choice made", () => box(p, "It can’t wait")?.checked); }
      await p.press("Leave note");
      await until("the note in its writer's list", () => text(p, ".notes-left").includes(words));
    };
    // Ben is in focus for a moment, so Asha's Focus has met him and can offer him.
    for (const p of [asha, ben]) { (await until("a switch", () => p.toggle())).click(); }
    await ben.press("Start");
    await asha.press("Choose who can");
    (await until("Ben to choose", () => box(asha, "Ben"))).click();
    await until("Ben chosen", () => box(asha, "Ben")?.checked);
    await asha.press("Done");
    await ben.press("Cancel");
    await asha.press("Start");
    // Ben's own block of a moment ago may still be on a list: it is Asha's line that counts, and hers alone.
    await until("Asha on the others' lists", () => [ben, cara, vic].every((p) => /^Asha until /.test(p.lines().join())));
    const spots = await ben.mini.collab.room("in-focus", { presenceMs: 0 });
    await until("her entry in the room just opened", () => (spots.get(t.of("Asha").id)?.value as { reach?: string[] } | undefined)?.reach);
    expect((spots.get(t.of("Asha").id)?.value as { reach?: string[] } | undefined)?.reach).toEqual([t.of("Ben").id]);

    // Cara is not offered it, and even a mark that was written past her page changes nothing.
    await write(cara, "Lunch?", false);
    const caras = await cara.mini.collab.room("focus-notes", { presenceMs: 0 });
    await caras.update(`${t.of("Cara").id}:past`, { to: t.of("Asha").id, toName: "Asha", name: "Cara", text: "Now, please", now: true });
    await write(ben, "The demo is down", true);
    await until("it on Asha's screen", () => text(asha, ".now-notes").includes("The demo is down"));
    await until("Ben told that it came up", () => text(ben, ".notes-left").includes("It came up on Asha’s screen. No answer yet."));
    expect(asha.root.textContent).not.toMatch(/Lunch\?|Now, please/);
    for (const p of [cara, vic]) expect(p.root.textContent).not.toContain("The demo is down");
    await asha.press("After this block");
    await until("the answer with Ben", () => text(ben, ".notes-left").includes("Asha answers after this block."));
    expect(asha.root.querySelector(".now-notes")).toBeNull();
    expect(asha.button("Pause")).toBeDefined();
    // For the rest of this block Ben is like everyone else.
    await until("Ben off her entry", () => !(spots.get(t.of("Asha").id)?.value as { reach?: string[] } | undefined)?.reach);

    // The next block, with Focus closed on her computer: Ben is not told that anything came up. It does when she opens it.
    await asha.press("Cancel");
    await until("all three after it", () => ["The demo is down", "Lunch?", "Now, please"].every((w) => text(asha, ".notes-for-me").includes(w)));
    await asha.press("Done");
    await until("Ben's list empty", () => text(ben, ".notes-left") === "");
    await asha.press("Start");
    await until("Ben back on her entry", () => (spots.get(t.of("Asha").id)?.value as { reach?: string[] } | undefined)?.reach?.length);
    asha.close();
    await write(ben, "It is down again", true);
    await new Promise((r) => setTimeout(r, 400));
    expect(text(ben, ".notes-left")).toContain("It has not come up on Asha’s screen yet. It waits until Focus is open there.");
    const again = await openFocus(asha.mini);
    await until("it as she opens Focus", () => text(again, ".now-notes").includes("It is down again"));
    await again.press("I’m coming");
    await until("Ben reads that she is coming", () => text(ben, ".notes-left").includes("Asha is coming."));
    spots.close(); caras.close();
    for (const p of [again, ben, cara, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("leave a note for someone in focus", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cara", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openFocus(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), cara = await open("Cara"), vic = await open("Vic");
    const has = (p: { root: Element }, sel: string) => p.root.querySelector<HTMLElement>(sel);
    const write = async (p: typeof ben, words: string) => {
      await p.press("Leave a note");
      const input = await until("the box", () => p.root.querySelector<HTMLInputElement>(".note-field input"));
      input.value = words;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      await p.press("Leave note");
      await until("the note in its writer's list", () => has(p, ".notes-left")?.textContent?.includes(words));
    };
    (await until("Asha's switch", () => asha.toggle())).click();
    await until("sharing", () => asha.toggle()?.getAttribute("aria-checked") === "true");
    await asha.press("Start");
    await until("Asha on the others' lists", () => ben.lines()[0] && cara.lines()[0] && vic.lines()[0]);
    expect(vic.button("Leave a note")).toBeUndefined();

    await write(ben, "Tea at four?");
    await write(cara, "Never mind");
    expect(has(ben, ".notes-left")?.textContent).toContain("Asha gets it when the block ends.");
    const id = (who: string) => t.of(who).id;
    const room = await asha.mini.collab.room("focus-notes", { presenceMs: 0 });
    await until("both notes", () => room.entries().length === 2);
    expect(room.entries().map((e) => [e.by, (e.value as { to: string }).to, e.id.startsWith(`${e.by}:`)]).sort()).toEqual([[id("Ben"), id("Asha"), true], [id("Cara"), id("Asha"), true]].sort());
    // They are on Asha's computer, and her page says nothing. Nobody else's page shows them either.
    expect(asha.root.textContent).not.toMatch(/Tea at four|While you were in focus|note/i);
    for (const p of [cara, vic]) expect(p.root.textContent).not.toContain("Tea at four?");
    // Cara takes hers back in time.
    await cara.press("Take it back");
    await until("one note", () => room.entries().length === 1);

    // Ben finds better words while his waits: it is still one note, his, and Asha's page still says nothing.
    await ben.press("Change");
    const field = await until("the words", () => ben.root.querySelector<HTMLInputElement>(".notes-left .note-field input"));
    field.value = "Tea at five?"; field.dispatchEvent(new Event("input", { bubbles: true }));
    (await until("Save", () => [...ben.root.querySelectorAll<HTMLButtonElement>(".notes-left button")].find((b) => b.textContent === "Save"))).click();
    await until(`the new words`, () => { const said = ben.root.querySelector(".notes-left")?.textContent; if (!said?.includes("Tea at five?") || said.includes("Save")) throw new Error(said); return true; });
    await until("the new words", () => (room.entries()[0]?.value as { text: string } | undefined)?.text === "Tea at five?");
    expect(room.entries().map((e) => e.by)).toEqual([id("Ben")]);
    expect(asha.root.textContent).not.toMatch(/Tea at|note/i);

    // Asha closes Focus, and her block is stopped from outside: she reads the note the next time she opens it.
    asha.close();
    await t.of("Asha").action("focus.session.cancel.v1");
    const again = await openFocus(asha.mini);
    const got = await until("the note", () => has(again, ".notes-for-me"));
    expect(got.textContent).toMatch(/^While you were in focusBen Today .*Tea at five\?Do it nextKeep for laterDoneWhoever wrote a note can see /);
    expect(has(ben, ".notes-left")).not.toBeNull();
    await again.press("Done");
    await until("cleared for both", () => !has(again, ".notes-for-me") && !has(ben, ".notes-left"));
    // Ben alone reads that she has read it, and what it said is nowhere any more.
    await until("Ben told", () => has(ben, ".notes-read")?.textContent === "Asha has read your note. OK");
    // This is a connection of its own, and it can hear of it a moment after Ben's page does.
    await until("the note gone here too", () => room.entries().every((e) => e.by !== id("Ben")));
    expect(room.entries().map((e) => [e.by, e.value])).toEqual([[id("Asha"), { read: id("Ben"), name: "Asha" }]]);
    for (const p of [again, cara, vic]) expect(has(p, ".notes-read")).toBeNull();
    await ben.press("OK");
    await until("an empty room", () => room.entries().length === 0);
    room.close();
    for (const p of [again, ben, cara, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a note is changed and read in the same moment", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP] });
  try {
    const open = async (who: string, kind: "writeNow" | "batch") => { const held = heldBack(await t.of(who).mini(APP), kind); return { held: held.state, ...(await openFocus(held.mini)) }; };
    // Asha runs no block, so what is for her shows at once.
    const asha = await open("Asha", "batch"), ben = await open("Ben", "writeNow");
    const his = await t.of("Ben").mini(APP), room = await his.collab.room("focus-notes", { presenceMs: 0 });
    const id = (who: string) => t.of(who).id, note = `${id("Ben")}:t1`, hers = () => asha.root.querySelector(".notes-for-me")?.textContent ?? "";
    const leave = (text: string) => room.batch([{ op: "set", id: note, value: { to: id("Asha"), toName: "Asha", name: "Ben", text } }]);
    await leave("Tea at four?");
    await until("the note on both pages", () => hers().includes("Tea at four?") && ben.button("Change"));
    const hold = (p: typeof asha) => { let go = () => {}; p.held.gate = new Promise((ok) => { go = ok; }); return () => { p.held.gate = undefined; go(); }; };

    // His new words are first at the Portal: her press clears nothing, and nobody is told that she has read them.
    const first = hold(asha);
    await asha.press("Done");
    await until("her press on its way", () => asha.held.waiting);
    await leave("Tea at five?");
    first();
    await until("she is told", () => /Ben changed this note just now/.test(hers()) && hers().includes("Tea at five?"));
    await until("the note alone", () => room.entries().map((e) => e.id).join() === note);
    expect(ben.root.querySelector(".notes-read")).toBeNull();

    // Her press is first: his words do not bring the note back.
    const second = hold(ben);
    await ben.press("Change");
    const field = await until("the words", () => ben.root.querySelector<HTMLInputElement>(".notes-left .note-field input"));
    field.value = "Tea at six?"; field.dispatchEvent(new Event("input", { bubbles: true }));
    (await until("Save", () => [...ben.root.querySelectorAll<HTMLButtonElement>(".notes-left button")].find((b) => b.textContent === "Save"))).click();
    await until("his press on its way", () => ben.held.waiting);
    await asha.press("Done");
    await until("read", () => !hers() && room.entries().map((e) => e.id).join() === `read:${note}`);
    second();
    await until("he is told", () => ben.root.querySelector(".notes-left")?.textContent?.includes("Asha has read this note, so it cannot be changed any more."));
    expect(ben.root.querySelector<HTMLInputElement>(".notes-left .note-field input")?.value).toBe("Tea at six?");
    await new Promise((r) => setTimeout(r, 300));
    expect(room.entries().map((e) => e.id)).toEqual([`read:${note}`]);
    room.close();
    for (const p of [asha, ben]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("focus together at a time", async () => {
  // The clock of the pages alone, moved on by hand: the Portal, the hosts and their timers keep the real one.
  const Real = globalThis.Date;
  let ahead = 0;
  class Moved extends Real { constructor(...a: unknown[]) { super(...((a.length ? a : [Real.now() + ahead]) as [number])); } static now() { return Real.now() + ahead; } }
  const goTo = (ms: number) => { ahead = ms - Real.now(); document.dispatchEvent(new Event("visibilitychange")); };
  const t = await team({ people: ["Asha", "Ben", "Cara", "Dov", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openFocus(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), cara = await open("Cara"), dov = await open("Dov"), vic = await open("Vic");
    globalThis.Date = Moved as DateConstructor;
    type Page = typeof asha;
    const plans = (p: Page) => [...p.root.querySelectorAll(".coming li")].map((l) => l.textContent ?? "").join();
    const due = (p: { root: Element }) => p.root.querySelector(".coming-due")?.textContent ?? "";
    const chip = (p: Page) => p.root.querySelector<HTMLButtonElement>(".coming li button[aria-pressed]");
    const session = async (who: string) => (await t.of(who).action("focus.session.status.v1") as { session: { title: string; status: string; endsAt: string; durationMin: number } }).session;

    // Asha proposes the next half hour, for 45 minutes. Everyone reads it, and Vic has nothing to press.
    await asha.press("Propose a time");
    const f = await until("the form", () => asha.root.querySelector("fieldset"));
    const words = f.querySelector<HTMLInputElement>(".note-field input"), length = f.querySelectorAll("select")[1];
    if (!words || !length) throw new Error("No form");
    length.value = "45"; length.dispatchEvent(new Event("change", { bubbles: true }));
    words.value = "Writing hour"; words.dispatchEvent(new Event("input", { bubbles: true }));
    await asha.press("Propose");
    for (const p of [ben, cara, dov, vic]) await until("the plan", () => /45 min.*Writing hour.*Asha is in/.test(plans(p)));
    expect(vic.root.querySelector(".in-focus button")).toBeNull();

    // Ben, Cara and Dov are in, then Dov is not. Each wrote only their own entry, and nobody's timer is shown.
    for (const [p, words] of [[ben, "Asha and Ben are in"], [cara, "Asha, Ben and Cara are in"], [dov, "Asha, Ben and 2 others are in"]] as const) { (await until("I’m in", () => chip(p))).click(); await until(words, () => plans(vic).includes(words)); }
    chip(dov)?.click();
    await until("Dov out", () => plans(vic).includes("Asha, Ben and Cara are in"));
    const room = await vic.mini.collab.room("focus-plans", { presenceMs: 0 });
    await until("three entries", () => room.entries().length === 3);
    const entries = room.entries().map((e) => ({ by: e.by, own: e.id.endsWith(`:${e.by}`), ...(e.value as { start: number; minutes: number }) }));
    expect(entries.map((e) => e.by).sort()).toEqual(["Asha", "Ben", "Cara"].map((w) => t.of(w).id).sort());
    expect(entries.every((e) => e.own && e.start === entries[0]?.start && e.minutes === 45)).toBe(true);
    for (const p of [asha, ben, cara]) expect(p.toggle()?.getAttribute("aria-checked")).toBe("false");
    const start = entries[0]?.start ?? 0;

    // Cara's Focus is closed when the time comes. Asha and Ben each read one line, Dov none, and nothing starts by itself.
    cara.close();
    await until("room in this minute", () => new Real().getSeconds() < 50);
    goTo(start + 2_000);
    await until("Asha's line", () => due(asha).startsWith("Your block with Ben and Cara starts now"));
    await until("Ben's line", () => due(ben).startsWith("Your block with Asha and Cara starts now"));
    await until("gone for the others", () => !plans(dov) && !plans(vic));
    expect(due(dov) + due(vic)).toBe("");
    expect(await session("Asha")).toBeUndefined();
    const go = async (p: { root: Element }) => (await until("Start", () => [...p.root.querySelectorAll<HTMLButtonElement>(".coming-due button")].find((b) => b.textContent === "Start"))).click();
    await go(asha); await go(ben);
    await until("both timers", () => asha.button("Pause") && ben.button("Pause"));
    const [a, b] = [await session("Asha"), await session("Ben")];
    expect([a.title, a.durationMin, b.title, b.durationMin]).toEqual(["Writing hour", 45, "Writing hour", 45]);
    expect(Math.abs(Real.parse(a.endsAt) - Real.parse(b.endsAt))).toBeLessThan(5_000);
    expect(due(asha) + due(ben)).toBe("");
    // The wider choice is still off for both: Dov sees nobody in focus.
    expect(dov.lines()).toEqual([]);

    // Cara opens Focus ten minutes later: what is left of it, so that she ends with them.
    goTo(start + 10 * 60_000 + 2_000);
    const late = await openFocus(cara.mini);
    await until("Cara's line", () => /^Your block with Asha and Ben started at /.test(due(late)));
    await go(late);
    await until("Cara's timer", () => late.button("Pause"));
    expect((await session("Cara")).durationMin).toBe(35);
    room.close();
    for (const p of [asha, ben, late, dov, vic]) p.close();
  } finally { globalThis.Date = Real; vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a time for one block is moved", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cara"], apps: [APP] });
  try {
    const open = async (who: string) => openFocus(await t.of(who).mini(APP));
    const asha = await open("Asha"), ben = await open("Ben"), cara = await open("Cara");
    type Page = typeof asha;
    const plans = (p: Page) => [...p.root.querySelectorAll(".coming li .coming-line")].map((l) => [...l.children].map((c) => c.textContent).join(" | "));
    const chip = (p: Page) => p.root.querySelector<HTMLButtonElement>(".coming li button[aria-pressed]");
    await asha.press("Propose a time");
    await until("the form", () => asha.root.querySelector("fieldset"));
    await asha.press("Propose");
    // People stand in the order the Portal heard them: Cara presses once Ben's is there.
    for (const [p, all] of [[ben, "You and Ben are in"], [cara, "You, Ben and Cara are in"]] as const) { (await until("I’m in", () => chip(p))).click(); await until(all, () => plans(asha).join().includes(all)); }
    expect([ben, cara].map((p) => p.button("Change"))).toEqual([undefined, undefined]);
    const room = await (await t.of("Cara").mini(APP)).collab.room("focus-plans", { presenceMs: 0 });
    // A connection of its own: it can hear of a change a moment after the pages do.
    const at = () => Object.fromEntries(room.entries().map((e) => [t.people.find((p) => p.id === e.by)?.name, (e.value as { minutes: number }).minutes]));

    // Asha makes it longer: only her own entry changes. Ben goes along with one press, and Cara stays with what she said.
    await asha.press("Change");
    const length = await until("the length", () => asha.root.querySelectorAll<HTMLSelectElement>("fieldset select")[1]);
    length.value = "60"; length.dispatchEvent(new Event("change", { bubbles: true }));
    await until("drawn", () => asha.root.querySelector("fieldset"));
    (await until("Save", () => [...asha.root.querySelectorAll<HTMLButtonElement>("fieldset button")].find((b) => b.textContent === "Save"))).click();
    for (const p of [ben, cara]) await until("the news", () => plans(p).some((l) => /are in \| Asha made it 60 min\. Change mine too$/.test(l)));
    await vi.waitFor(() => expect(at()).toEqual({ Asha: 60, Ben: 25, Cara: 25 }), 5000);
    await ben.press("Change mine too");
    await until("Ben too", () => plans(asha).some((l) => /60 min.*You and Ben are in$/.test(l)));
    await vi.waitFor(() => expect(at()).toEqual({ Asha: 60, Ben: 60, Cara: 25 }), 5000);
    await until("Cara's two lines", () => plans(cara).some((l) => /25 min \| Only you are in \| Asha made it 60 min/.test(l)) && plans(cara).some((l) => /60 min \| Asha and Ben are in$/.test(l)));
    room.close();
    for (const p of [asha, ben, cara]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("focus together at a time that repeats", async () => {
  // As above: only the pages' clock is moved on.
  const Real = globalThis.Date;
  let ahead = 0;
  class Moved extends Real { constructor(...a: unknown[]) { super(...((a.length ? a : [Real.now() + ahead]) as [number])); } static now() { return Real.now() + ahead; } }
  const goTo = (ms: number) => { ahead = ms - Real.now(); document.dispatchEvent(new Event("visibilitychange")); };
  const t = await team({ people: ["Asha", "Ben", "Cara", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openFocus(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), cara = await open("Cara"), vic = await open("Vic");
    globalThis.Date = Moved as DateConstructor;
    type Page = typeof asha;
    const plans = (p: Page) => [...p.root.querySelectorAll(".coming li .coming-line")].map((l) => [...l.children].map((c) => c.textContent).join(" | ")).join();
    const due = (p: Page) => p.root.querySelector(".coming-due")?.textContent ?? "";
    const chip = (p: Page) => p.root.querySelector<HTMLButtonElement>(".coming li button[aria-pressed]");
    const session = async (who: string) => (await t.of(who).action("focus.session.status.v1") as { session: { title: string; durationMin: number } | undefined }).session;
    const menu = async (p: Page, words: string) => {
      (await until("More", () => p.root.querySelector<HTMLButtonElement>(".coming li [aria-haspopup=menu]"))).click();
      (await until(words, () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent?.startsWith(words)))).click();
    };
    const room = await vic.mini.collab.room("focus-plans", { presenceMs: 0 });
    await until("the switches", () => [asha, ben, cara].every((p) => p.toggle() && p.button("Propose a time")));

    // Asha plans the next half hour, every weekday. Everyone reads it, and Vic has nothing to press.
    await asha.press("Propose a time");
    const f = await until("the form", () => asha.root.querySelector("fieldset"));
    const often = [...f.querySelectorAll("select")].at(-1), words = f.querySelector<HTMLInputElement>(".note-field input");
    if (!often || !words) throw new Error("No form");
    words.value = "Writing hour"; words.dispatchEvent(new Event("input", { bubbles: true }));
    often.value = "weekdays"; often.dispatchEvent(new Event("change", { bubbles: true }));
    await until("the first time", () => f.textContent?.includes("The first time is"));
    await asha.press("Propose");
    for (const p of [ben, cara, vic]) await until("the plan", () => /, every weekday, 25 min \| Writing hour \| Asha is in$/.test(plans(p)));
    expect(vic.root.querySelector(".in-focus button")).toBeNull();

    // Ben is in every time and Cara once; each wrote one entry of their own. Then Ben is out this once, and in again.
    (await until("I’m in", () => chip(ben))).click();
    await until("Ben in", () => plans(vic).includes("Asha and Ben are in"));
    await cara.press("Just this time");
    await until("Cara in", () => plans(vic).includes("Asha, Ben and Cara are in"));
    await ben.press("Not ");
    await until("Ben out", () => plans(vic).includes("Asha and Cara are in"));
    await until("Ben's own line", () => plans(ben).includes("You are out this time only"));
    chip(ben)?.click();
    await until("Ben in again", () => plans(asha).includes("You, Ben and Cara are in"));
    const id = (who: string) => t.of(who).id, entries = room.entries().map((e) => ({ by: e.by, id: e.id.replace(/\.[a-z0-9]+:/, ":"), value: e.value as Record<string, unknown> }));
    expect(entries.map((e) => e.id).sort()).toEqual([`every:${id("Asha")}`, ...["Asha", "Ben", "Cara"].map((w) => `in:${id(w)}`)].sort());
    expect(entries.every((e) => e.id.endsWith(`:${e.by}`))).toBe(true);
    const plan = entries.find((e) => e.id.startsWith("every:"))?.value as { at: number; first: string; zone: string };
    const start = new Real(`${plan.first}T00:00:00`).setMinutes(plan.at);

    // Asha leaves the first day out and puts it back: everyone reads each at once.
    await menu(asha, "Skip ");
    for (const p of [ben, cara, vic]) await until("the skipped day", () => plans(p).includes("Skipped for everyone: "));
    expect(plans(cara)).toContain("Asha and Ben are in");
    await asha.press("Put ");
    for (const p of [ben, cara, vic]) await until("the day again", () => !plans(p).includes("Skipped") && /Cara are in/.test(plans(p)) || plans(p).includes("You, Asha and Ben are in"));

    // The time comes: one line each, nothing starts by itself, and the one after it stands under it without Cara.
    await until("room in this minute", () => new Real().getSeconds() < 50);
    goTo(start + 2_000);
    await until("Asha's line", () => due(asha).startsWith("Your block with Ben and Cara starts now"));
    await until("Ben's line", () => due(ben).startsWith("Your block with Asha and Cara starts now"));
    await until("Cara's line", () => due(cara).startsWith("Your block with Asha and Ben starts now"));
    expect(due(vic)).toBe("");
    await until("the next one", () => plans(vic).endsWith("every weekday, 25 min | Writing hour | Asha and Ben are in"));
    expect(await session("Asha")).toBeUndefined();
    (await until("Start", () => [...ben.root.querySelectorAll<HTMLButtonElement>(".coming-due button")].find((b) => b.textContent === "Start"))).click();
    await until("Ben's timer", () => ben.button("Pause"));
    expect(await session("Ben")).toMatchObject({ title: "Writing hour", durationMin: 25 });
    expect(await session("Asha")).toBeUndefined();
    await ben.press("Cancel");

    // Asha stops it: it is gone for everyone and Ben reads why. Undo brings it back with Ben still in.
    await until("Ben's plans", () => plans(ben).includes("You and Asha are in"));
    await menu(asha, "Stop ");
    await until("gone", () => !plans(ben) && !plans(vic));
    await until("why", () => ben.root.querySelector(".coming-stopped")?.textContent?.startsWith("Asha stopped “Writing hour”"));
    await asha.press("Undo");
    await until("back", () => plans(vic).includes("Asha and Ben are in"));
    room.close();
    for (const p of [asha, ben, cara, vic]) p.close();
  } finally { globalThis.Date = Real; vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

/** This person's `mini`, whose next write of that kind waits for `gate`: two people press before either has heard of the other. */
function heldBack(mini: Mini, kind: "writeNow" | "batch" = "writeNow") {
  const state: { gate?: Promise<void> | undefined; waiting: boolean } = { waiting: false };
  const over = <T extends object>(on: T, key: keyof T, value: unknown): T => new Proxy(on, { get: (o, k) => (k === key ? value : Reflect.get(o, k)) });
  const room = async (...a: Parameters<Mini["collab"]["room"]>) => {
    const real = await mini.collab.room(...a), write = real[kind] as ((...w: unknown[]) => Promise<unknown>) | undefined;
    return over(real, kind, async (...w: unknown[]) => {
      if (state.gate) { state.waiting = true; await state.gate; state.waiting = false; }
      return write?.(...w);
    });
  };
  return { state, mini: over(mini, "collab", over(mini.collab, "room", room)) };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a repeating time is changed, taken over and handed on", async () => {
  const Real = globalThis.Date;
  let ahead = 0;
  class Moved extends Real { constructor(...a: unknown[]) { super(...((a.length ? a : [Real.now() + ahead]) as [number])); } static now() { return Real.now() + ahead; } }
  const goTo = (ms: number) => { ahead = ms - Real.now(); document.dispatchEvent(new Event("visibilitychange")); };
  const t = await team({ people: ["Asha", "Ben", "Cara", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => { const real = await t.of(who).mini(APP), held = heldBack(real); return { who, id: t.of(who).id, real, held: held.state, ...(await openFocus(held.mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), cara = await open("Cara"), vic = await open("Vic");
    globalThis.Date = Moved as DateConstructor;
    type Page = typeof asha;
    const plans = (p: Page) => [...p.root.querySelectorAll(".coming li .coming-line")].map((l) => [...l.children].map((c) => c.textContent).join(" | ")).join();
    const due = (p: Page) => p.root.querySelector(".coming-due")?.textContent ?? "";
    const chip = (p: Page) => p.root.querySelector<HTMLButtonElement>(".coming li button[aria-pressed]");
    const menu = (p: Page) => p.root.querySelector<HTMLButtonElement>(".coming li [aria-haspopup=menu]");
    const alert = (p: Page) => p.root.querySelector(".coming > [role=alert]")?.textContent ?? "";
    const pick = async (p: Page, words: string) => {
      (await until(`${p.who}'s menu`, () => menu(p))).click();
      (await until(words, () => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find((m) => m.textContent?.startsWith(words)))).click();
      await until("the menu closed", () => !document.querySelector("[role=menuitem]"));
    };
    const form = (p: Page) => until("the form", () => p.root.querySelector<HTMLElement>("fieldset[aria-label='Change your plan']"));
    const put = async (p: Page, label: string, value: string) => {
      const f = [...(await form(p)).querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.querySelector<HTMLInputElement>("input, select");
      if (!f) throw new Error(`No ${label}`);
      f.value = value; f.dispatchEvent(new Event(f.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
      // The page draws it before anybody could press Save.
      await new Promise((r) => setTimeout(r, 50));
    };
    const save = async (p: Page) => { (await until("Save", () => [...p.root.querySelectorAll<HTMLButtonElement>("fieldset button")].find((b) => b.textContent === "Save"))).click(); };
    /** Both press, neither having heard of the other, and the Portal decides. */
    const atOnce = async (one: Page, press: () => Promise<void>, other: Page, pressToo: () => Promise<void>) => {
      let go = () => {};
      one.held.gate = other.held.gate = new Promise((ok) => { go = ok; });
      await press(); await pressToo();
      await until("both on their way", () => one.held.waiting && other.held.waiting);
      one.held.gate = other.held.gate = undefined; go();
    };
    const room = await vic.real.collab.room("focus-plans", { presenceMs: 0 });
    type Value = { keeper?: string; at: number; turn?: number; days: number[]; since?: string };
    const kept = () => { const all = room.entries().filter((e) => e.id.startsWith("every.")); if (all.length !== 1) throw new Error(`${all.length} plans`); return all[0] as { id: string; by: string; value: Value }; };
    const answers = () => room.entries().filter((e) => e.id.startsWith("in.")).map((e) => JSON.stringify([e.by, e.seq])).sort();
    const everyone = async (words: string, ...pages: Page[]) => { for (const p of pages) await until(`${p.who} reading ${words}, not ${plans(p)}`, () => plans(p).includes(words)); };
    await until("ready", () => [asha, ben, cara].every((p) => p.button("Propose a time")));

    // Asha plans every day at a round half hour, Ben is in every time and Cara in the first.
    await asha.press("Propose a time");
    const f = await until("the form", () => asha.root.querySelector("fieldset")), often = [...f.querySelectorAll("select")].at(-1);
    if (!often) throw new Error("No form");
    often.value = "days"; often.dispatchEvent(new Event("change", { bubbles: true }));
    const days = await until("the days", () => { const b = [...f.querySelectorAll<HTMLButtonElement>("[role=group] button")]; return b.length === 7 ? b : undefined; });
    for (const d of days) if (d.getAttribute("aria-pressed") === "false") { d.click(); await until("a day", () => d.getAttribute("aria-pressed") === "true"); }
    await asha.press("Propose");
    await everyone(", every day, 25 min | Asha is in", ben, cara, vic);
    (await until("I’m in", () => chip(ben))).click();
    await cara.press("Just this time");
    await everyone("Asha, Ben and Cara are in", vic);
    const id = kept().id, first = await until("the first time", () => (kept().value as unknown as { first: string }).first), start = new Real(`${first}T00:00:00`).setMinutes(kept().value.at);

    // It begins. Ben starts his block; then Asha moves the plan an hour on. What runs, and what Cara may still start, is as it was.
    goTo(start + 2_000);
    await until("Ben's line", () => due(ben).includes("Your block with Asha and Cara starts now"));
    (await until("Start", () => [...ben.root.querySelectorAll<HTMLButtonElement>(".coming-due button")].find((b) => b.textContent === "Start"))).click();
    await until("Ben's timer", () => ben.button("Pause"));
    const session = async () => (await t.of("Ben").action("focus.session.status.v1") as { session: { endsAt: string; status: string } }).session;
    const before = await session(), said = answers(), clock = new Date(start + 60 * 60_000), hhmm = clock.toTimeString().slice(0, 5);
    await pick(asha, "Change it");
    await put(asha, "Time", hhmm);
    await save(asha);
    await until("moved", () => kept().value.turn === 1);
    expect(kept()).toMatchObject({ id, by: asha.id, value: { at: clock.getHours() * 60 + clock.getMinutes() } });
    await until("Cara's line of now", () => due(cara).includes("Your block with Asha and Ben starts now"));
    expect(await session()).toEqual(before);
    // Only Asha's own answer was written: she knows what she changed.
    await until("Asha's own", () => answers().filter((a) => !said.includes(a)).length === 1);
    expect(JSON.parse(answers().find((a) => !said.includes(a)) ?? "[]")[0]).toBe(asha.id);
    await ben.press("Cancel");
    await everyone("Asha moved it from ", ben);
    expect(plans(ben)).toMatch(/You and Asha are in \| Asha moved it from \d+:\d+.* to \d+:\d+.*\. OK$/);
    expect(plans(vic)).toMatch(/Asha and Ben are in$/);
    await ben.press("OK");
    await until("read", () => !plans(ben).includes("moved"));

    // Cara is in every time. Asha is out of her own plan: Ben and Cara both press to take it over, and one of them has it.
    (await until("I’m in", () => chip(cara))).click();
    await everyone("Asha, Ben and Cara are in", vic);
    expect([menu(ben), menu(cara)]).toEqual([null, null]);
    (await until("Asha's I’m in", () => chip(asha))).click();
    await everyone("Ben and Cara are in", vic);
    await atOnce(ben, () => pick(ben, "Take over this plan"), cara, () => pick(cara, "Take over this plan"));
    const loser = await until("one is told", () => [ben, cara].find((p) => alert(p))), winner = loser === ben ? cara : ben;
    expect(alert(loser)).toBe(`${winner.who} has this plan now, so nothing was changed.`);
    // `kept` is Vic's copy of the room: he hears of it after the one who was refused does.
    await until("the new keeper with Vic", () => kept().value.turn === 2);
    expect(kept()).toMatchObject({ id, by: winner.id, value: { keeper: winner.id, turn: 2 } });
    await everyone("You have this plan now.", winner);
    await everyone(`${winner.who} has this plan now.`, loser, asha);
    expect([!!menu(winner), !!menu(loser), !!menu(asha), !!alert(winner)]).toEqual([true, false, false, false]);
    expect(vic.root.querySelector(".in-focus button")).toBeNull();
    expect(plans(vic)).toMatch(/Ben and Cara are in$|Cara and Ben are in$/);

    // It is handed on to the other, who may change it from then on, while whoever had it presses for something else at the same time.
    await pick(winner, "Change it or hand it on");
    await put(winner, "Planned by", loser.id);
    await save(winner);
    await everyone(`${winner.who} handed you this plan.`, loser);
    await everyone(`${loser.who} has this plan now.`, winner);
    await pick(loser, "Change it or hand it on");
    await put(loser, "Length", "45");
    await atOnce(winner, () => pick(winner, "Take this plan back"), loser, () => save(loser));
    await until("one of the two", () => alert(winner) || alert(loser));
    const now = kept().value;
    // Either the change came first, and then the plan is not to be had back; or it was had back, and then nothing was changed.
    if (now.keeper === loser.id) { expect(alert(winner)).toBe(`${loser.who} has this plan now, so nothing was changed.`); await everyone("45 min", asha, ben, cara, vic); }
    else { expect(alert(loser)).toBe(`${winner.who} has this plan now, so nothing was changed.`); await everyone("25 min", asha, ben, cara, vic); expect(loser.root.querySelector("fieldset")).toBeNull(); }
    const last = now.keeper === loser.id ? loser : winner;
    await until("one menu", () => [asha, ben, cara].filter((p) => menu(p)).length === 1 && !!menu(last));

    // Whoever has it stops it, and Undo brings it back as theirs, with everyone in.
    await pick(last, "Stop ");
    await until("gone", () => !plans(vic) && !plans(asha));
    await last.press("Undo");
    await everyone(" are in", vic);
    expect(kept()).toMatchObject({ id, value: { keeper: last.id } });
    room.close();
    for (const p of [asha, ben, cara, vic]) p.close();
  } finally { globalThis.Date = Real; vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("people who focus together say what they want to finish, and how it went", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cara", { name: "Vic", role: "viewer" }], apps: [APP] });
  try {
    const open = async (who: string) => { const mini = await t.of(who).mini(APP); return { mini, ...(await openFocus(mini)) }; };
    const asha = await open("Asha"), ben = await open("Ben"), cara = await open("Cara"), vic = await open("Vic");
    type Page = typeof asha;
    const part = (p: { root: Element }) => p.root.querySelector<HTMLElement>(".in-block"), text = (p: { root: Element }) => part(p)?.textContent ?? "";
    const lines = (p: Page) => [...p.root.querySelectorAll(".in-block li")].map((l) => [l.querySelector(".in-block-who"), ...l.querySelectorAll(".in-block-what > p")].map((x) => x?.textContent).join(" | ")).join("; ");
    const press = async (p: { root: Element }, words: string) => (await until(`the button ${words}`, () => [...part(p)?.querySelectorAll<HTMLButtonElement>("button") ?? []].find((b) => b.textContent?.trim() === words))).click();
    const room = await vic.mini.collab.room("focus-promises", { presenceMs: 0 });
    const stored = () => room.entries().map((e) => ({ by: t.people.find((p) => p.id === e.by)?.name, own: e.id.endsWith(`:${e.by}`), ...(e.value as { words: string; how?: string }) }));

    // Asha shows that she focuses, and Ben joins her with something of his own in mind. Nothing of either is shared by that.
    await until("Asha's switch", () => asha.toggle());
    asha.toggle()?.click();
    await until("sharing", () => asha.toggle()?.getAttribute("aria-checked") === "true");
    await asha.press("Start");
    await until("Asha on the lists", () => ben.lines()[0] && cara.lines()[0] && vic.lines()[0]);
    const input = await until("the intention", () => ben.root.querySelector<HTMLInputElement>(".setup .intention input"));
    input.value = "Write the spec"; input.dispatchEvent(new Event("input", { bubbles: true }));
    await until("room in this minute", () => new Date().getSeconds() < 50);
    await ben.press("Join");
    await until("his title offered", () => text(ben).startsWith("Share “Write the spec” as what you want to finish?"));
    expect(text(ben)).toContain("Asha sees it, with your name, and so does anyone who joins this block.");
    expect([stored(), part(asha), part(cara), part(vic)]).toEqual([[], null, null, null]);

    // One press. Asha, who was joined, reads it and says hers. Cara and Vic are in no block, so their pages show nothing.
    await press(ben, "Share");
    await until("Ben's words with Asha", () => lines(asha) === "Ben | Write the spec");
    await press(asha, "Say what you want to finish");
    const field = await until("the field", () => part(asha)?.querySelector<HTMLInputElement>(".note-field input"));
    field.value = "Two charts"; field.dispatchEvent(new Event("input", { bubbles: true }));
    await press(asha, "Share");
    await until("both on both pages", () => lines(ben) === "You | Write the spec; Asha | Two charts" && lines(asha) === "You | Two charts; Ben | Write the spec");
    expect([part(cara), part(vic)]).toEqual([null, null]);

    // Asha gives her block more time, and Cara joins her late: it is still the same block.
    const old = cara.lines()[0];
    await t.of("Asha").action("focus.session.extend.v1", { minutes: 15 });
    await until("Asha's new end", () => cara.lines()[0]?.startsWith("Asha until") && cara.lines()[0] !== old);
    await cara.press("Join");
    await until("Cara reads both", () => lines(cara) === "Asha | Two charts; Ben | Write the spec");
    expect(new Set(room.entries().map((e) => e.id.split(":")[0])).size).toBe(1);

    // Ben leaves early and says how it went: it stands beside his words while the others go on, once his Mini can reach the Portal again.
    await ben.press("Finish early");
    await until("the question", () => text(ben).startsWith("How did “Write the spec” go?"));
    t.of("Ben").offline();
    await press(ben, "Partly");
    await until("what waits", () => text(ben).includes("The others see your answer when Mini can reach"));
    expect(lines(asha)).toBe("You | Two charts; Ben | Write the spec");
    t.of("Ben").online();
    await until("beside his words", () => lines(asha) === "You | Two charts; Ben | Write the spec | Partly" && lines(cara) === "Asha | Two charts; Ben | Write the spec | Partly");
    await press(ben, "Carry it on");
    await until("the next block", () => ben.root.querySelector<HTMLInputElement>(".setup .intention input")?.value === "Write the spec");

    // Asha's block ends with her page closed: she is asked when she opens Focus again.
    asha.close();
    await t.of("Asha").action("focus.session.complete.v1");
    const again = await openFocus(asha.mini);
    await until("her question", () => text(again).startsWith("How did “Two charts” go?"));
    await press(again, "Finished");
    await until("one line for Ben", () => /In your block until .+, Asha finished, you partly\./.test(text(ben)));
    await until("one line for Asha", () => /In your block until .+, you finished, Ben partly\./.test(text(again)));

    // Cara cancels hers: she had shared nothing, and is asked nothing. Everything in the room was written by the person it is of.
    await cara.press("Cancel");
    await until("her timer gone", () => cara.button("Start"));
    expect(part(cara)).toBeNull();
    expect(part(vic)).toBeNull();
    expect(stored().sort((a, b) => (a.by ?? "").localeCompare(b.by ?? ""))).toEqual([{ by: "Asha", own: true, name: "Asha", words: "Two charts", how: "done" }, { by: "Ben", own: true, name: "Ben", words: "Write the spec", how: "partly" }]);
    room.close();
    for (const p of [again, ben, cara, vic]) p.close();
  } finally { vi.doUnmock("@mini/sdk"); await t.end(); }
}, 60_000);
