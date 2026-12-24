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

    // Asha closes Focus, and her block is stopped from outside: she reads the note the next time she opens it.
    asha.close();
    await t.of("Asha").action("focus.session.cancel.v1");
    const again = await openFocus(asha.mini);
    const got = await until("the note", () => has(again, ".notes-for-me"));
    expect(got.textContent).toMatch(/^While you were in focusBen Today .*Tea at four\?Done$/);
    expect(has(ben, ".notes-left")).not.toBeNull();
    await again.press("Done");
    await until("cleared for both", () => !has(again, ".notes-for-me") && !has(ben, ".notes-left"));
    await until("an empty room", () => room.entries().length === 0);
    room.close();
    for (const p of [again, ben, cara, vic]) p.close();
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
