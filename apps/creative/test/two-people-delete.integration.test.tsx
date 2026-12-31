// @vitest-environment happy-dom
// Two people and one card, each with their own Mini and one Portal between them (tools/e2e/two-people.ts): what Ben writes on a card
// while Asha deletes it is not lost with the card, and neither are the votes and answers that hang on it.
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
  const button = (want: RegExp, at: ParentNode = root) => [...at.querySelectorAll<HTMLButtonElement>("button, [role=menuitem]")].find((b) => want.test(b.getAttribute("aria-label") ?? b.textContent ?? "") && !b.disabled);
  const page = {
    root,
    press: async (want: RegExp, at?: ParentNode) => { const b = await until(`button ${want}`, () => button(want, at)); await act(async () => { b.click(); }); },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch((e) => { throw new Error(`${e.message}\n${root.textContent}`); }),
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
  };
  pages.push(page);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a delete made offline does not take away what a teammate wrote on the card meanwhile", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch" });
  try {
    const [a, b] = await Promise.all(["Asha", "Ben"].map((n) => t.of(n).mini(APP)));
    if (!a || !b) throw new Error("Someone is missing");
    const asha = a.collab.scope().self ?? { id: "", name: "" }, ben = b.collab.scope().self ?? { id: "", name: "" }, at = Date.now() - 60_000;
    const list = await a.collab.room("sessions"), board = await b.collab.room("s.boxes");
    await list.update("boxes", { title: "Boxes", kind: "brainstorm", by: asha, at });
    const card = (text: string, n: number) => ({ t: "card", text, lane: "ideas", by: asha, at: at + n });
    await board.update("one", card("Paper boxes", 0));
    await board.update("two", card("Tin boxes", 1));
    await board.update("three", card("Wooden boxes", 2));
    await board.update(`v:one:${ben.id}`, { t: "vote", card: "one", by: ben, at });
    const pa = await pageOf(a);
    await pa.press(/Boxes/);
    await pa.says("Paper boxes");

    await t.of("Asha").offline();
    for (const words of ["Paper boxes", "Tin boxes"]) {
      await pa.press(new RegExp(`^More for ${words}`));
      await pa.press(/^Delete/, document);
      await until(`${words} to be gone`, () => !pa.root.querySelector(`[data-card="${words === "Paper boxes" ? "one" : "two"}"]`));
    }
    await board.patch("one", { text: "Paper boxes, with a window" }, card("Paper boxes", 0));
    await t.of("Asha").online();

    // Ben's words stand, with his vote; the card that nobody touched is gone for both.
    await pa.says("Paper boxes, with a window");
    await pa.says("Someone changed a card while you were deleting it, so it is still here.");
    await until("the other card gone at Ben's", () => board.get("two") === undefined);
    await until("Ben's vote back", () => board.get(`v:one:${ben.id}`) !== undefined);
    expect((board.get("one")?.value as { text: string } | undefined)?.text).toBe("Paper boxes, with a window");

    // Both delete the same card in the same moment: neither hears of a problem.
    await pa.press(/^More for Wooden boxes/);
    await Promise.all([pa.press(/^Delete/, document), board.remove("three")]);
    await until("the card gone for both", () => board.get("three") === undefined && !pa.root.querySelector('[data-card="three"]'));
    await new Promise((r) => setTimeout(r, 1500));
    expect(pa.root.textContent).not.toContain("The card was not deleted");
  } finally { await t.end(); }
}, 240_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("whoever wrote a card is told who deleted it, and can put it back with its votes", async () => {
  const t = await team({ people: ["Asha", "Ben", "Cleo"], apps: [APP], project: "Launch" });
  try {
    const [a, b, c] = await Promise.all(["Asha", "Ben", "Cleo"].map((n) => t.of(n).mini(APP)));
    if (!a || !b || !c) throw new Error("Someone is missing");
    const asha = a.collab.scope().self ?? { id: "", name: "" }, ben = b.collab.scope().self ?? { id: "", name: "" }, cleo = c.collab.scope().self ?? { id: "", name: "" }, at = Date.now() - 60_000;
    const list = await b.collab.room("sessions"), board = await a.collab.room("s.boxes"), theirs = await b.collab.room("s.boxes");
    await list.update("boxes", { title: "Boxes", kind: "brainstorm", by: ben, at });
    await theirs.update("one", { t: "card", text: "Paper boxes", lane: "ideas", by: ben, at });
    await theirs.update("two", { t: "card", text: "Tin boxes", lane: "ideas", by: asha, at: at + 1 });
    await until("the cards at Asha's", () => board.get("one") && board.get("two"));
    await board.update(`v:one:${asha.id}`, { t: "vote", card: "one", by: asha, at });
    const cleos = await c.collab.room("s.boxes"), votes = [`v:one:${asha.id}`, `v:one:${cleo.id}`] as const;
    await cleos.update(votes[1], { t: "vote", card: "one", by: cleo, at });
    const pb = await pageOf(b);
    await pb.press(/Boxes/);
    await pb.says("Paper boxes");
    await until("the votes at Ben's and Asha's", () => votes.every((v) => theirs.get(v) && board.get(v)));

    // One of hers: nothing for Ben to hear.
    await board.remove("two");
    await until("Tin boxes to go", () => !pb.root.querySelector('[data-card="two"]'));
    expect(pb.root.textContent).not.toContain("deleted your card");
    await board.batch([{ op: "del", id: "one" }, ...votes.map((id) => ({ op: "del" as const, id }))]);
    await pb.says("Asha deleted your card “Paper boxes”.");
    await pb.press(/^Put it back$/);
    // Asha's own vote is hers to give again; that keeps nothing else away, and nobody reads of it.
    await until("the card and Cleo's vote back at Asha's", () => board.get("one") && board.get(votes[1])).catch((e) => { throw new Error(`${e.message}\n${pb.root.textContent}`); });
    expect(pb.root.textContent).not.toContain("could not be put back");
    await until("the line to go", () => !pb.root.textContent?.includes("deleted your card"));
  } finally { await t.end(); }
}, 120_000);
