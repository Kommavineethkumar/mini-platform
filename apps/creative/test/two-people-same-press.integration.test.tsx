// @vitest-environment happy-dom
// Two people press the same thing at the same moment, each with their own Mini and one Portal between them (tools/e2e/two-people.ts):
// one writing round runs, it ends once, and neither is told that something went wrong.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.creative";
const pages: { leave(): Promise<void> }[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** The app's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(App, {}), root); });
  const button = (want: RegExp, at: ParentNode) => [...at.querySelectorAll<HTMLButtonElement>("button, [role=menuitem]")].find((b) => want.test(b.getAttribute("aria-label") ?? b.textContent ?? "") && !b.disabled);
  const page = {
    root,
    find: (want: RegExp, at: ParentNode = root) => until(`button ${want}`, () => button(want, at)).catch((e) => { throw new Error(`${e.message}\n${root.textContent}`); }),
    click: (b: HTMLElement) => act(async () => { b.click(); }),
    press: async (want: RegExp, at?: ParentNode) => { await page.click(await page.find(want, at)); },
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
  };
  pages.push(page);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("one writing round is started and finished by two people at once", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch" });
  try {
    const [a, b] = await Promise.all(["Asha", "Ben"].map((n) => t.of(n).mini(APP, { labsRound: true })));
    if (!a || !b) throw new Error("Someone is missing");
    const by = a.collab.scope().self ?? { id: "", name: "" };
    const list = await a.collab.room("sessions"), board = await a.collab.room("s.boxes");
    await list.update("boxes", { title: "Boxes", kind: "brainstorm", by, at: Date.now() - 60_000 });
    await board.update("one", { t: "card", text: "Paper boxes", lane: "ideas", by, at: Date.now() - 50_000 });
    const pa = await pageOf(a), pb = await pageOf(b);
    for (const p of [pa, pb]) { await p.press(/Boxes/); await until("the board", () => p.root.textContent?.includes("Paper boxes")); }
    /** The row of each person's menu that starts a round, found one after the other, and pressed in the same moment. */
    const menus = [];
    for (const p of [pa, pb]) {
      const had = new Set(document.querySelectorAll('[role="menuitem"]'));
      const mine = (want: RegExp) => until(`${want}`, () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => !had.has(m) && want.test(m.textContent ?? "")));
      await p.press(/^More$/);
      const row = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => !had.has(m) && /^Writing round/.test(m.textContent ?? ""));
      const more = row() ? undefined : [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((m) => !had.has(m) && m.textContent?.includes("More for this session"));
      if (more) await p.click(more);
      await p.click(await mine(/^Writing round/));
      menus.push(await mine(p === pa ? /3 minutes/ : /5 minutes/));
    }
    const wrong = () => [pa, pb].map((p) => p.root.textContent ?? "").filter((x) => /was not changed|Look at it again/.test(x));
    await Promise.all(menus.map((m, i) => (i === 0 ? pa : pb).click(m)));
    const finish = await Promise.all([pa, pb].map((p) => p.find(/^Finish/)));
    const starts = () => (board.get("round")?.value as { starts: number } | undefined)?.starts;
    const first = await until("the round at the Portal", starts);
    await until("whoever was later to be told", () => [pa, pb].some((p) => p.root.textContent?.includes("started a writing round just before you")));
    expect(wrong()).toEqual([]);

    await Promise.all(finish.map((f, i) => (i === 0 ? pa : pb).click(f)));
    await until("the round to be over for both", () => [pa, pb].every((p) => ![...p.root.querySelectorAll("button")].some((x) => /^Finish/.test(x.textContent ?? ""))));
    await new Promise((r) => setTimeout(r, 1500));
    expect(starts()).toBe(first);
    expect(wrong()).toEqual([]);
  } finally { await t.end(); }
}, 240_000);
