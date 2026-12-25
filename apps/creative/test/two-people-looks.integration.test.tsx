// @vitest-environment happy-dom
// Three people in one session, each with their own Mini and one Portal between them (tools/e2e/two-people.ts): Asha asks Ben to look
// at two cards, Ben finds it on the list, answers both, and Asha's list says so. Vic, who can only look, reads it without a button.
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
  const button = (want: RegExp, at: ParentNode = root) => [...at.querySelectorAll<HTMLButtonElement>("button")].find((b) => want.test(b.getAttribute("aria-label") ?? b.textContent ?? "") && !b.disabled);
  const page = {
    root, button,
    press: async (want: RegExp, at?: ParentNode) => { const b = await until(`button ${want}`, () => button(want, at)); await act(async () => { b.click(); }); },
    put: async (find: () => HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null, value: string, event = "input") => {
      const f = await until("a field", find);
      await act(async () => { f.value = value; f.dispatchEvent(new Event(event, { bubbles: true })); });
    },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch((e) => { throw new Error(`${e.message}\n${root.textContent}`); }),
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
  };
  pages.push(page);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("an ask to look reaches a teammate's list, is answered on the cards, and comes back to who asked", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP, "dev.mini.teamboard", "dev.mini.portal"], project: "Launch" });
  try {
    const [a, b, v] = await Promise.all(["Asha", "Ben", "Vic"].map((n) => t.of(n).mini(APP)));
    if (!a || !b || !v) throw new Error("Someone is missing");
    /** What the bell of one of them holds from Creative. */
    const bell = async (who: string): Promise<string[]> => {
      const person = t.of(who), portal = await person.mini("dev.mini.portal");
      const got = await portal.portal.request(person.account, "GET", `/orgs/${t.org}/notifications`) as { notifications: { title: string; body: string }[] };
      return got.notifications.filter((n) => n.body.includes("app=dev.mini.creative")).map((n) => n.body.split("\n")[0] ?? "").reverse();
    };
    const by = a.collab.scope().self ?? { id: "", name: "" }, at = Date.now() - 60_000;
    const list = await a.collab.room("sessions"), board = await a.collab.room("s.boxes");
    await list.update("boxes", { title: "Boxes", kind: "brainstorm", by, at });
    await board.update("one", { t: "card", text: "Paper boxes", lane: "ideas", by, at });
    await board.update("two", { t: "card", text: "Tin boxes", lane: "ideas", by, at: at + 1 });
    const pa = await pageOf(a);
    await pa.press(/Boxes/);
    const dialog = () => document.querySelector('[role="dialog"]');
    for (const card of ["Paper boxes", "Tin boxes"]) {
      await pa.press(new RegExp(`^More for ${card}`));
      await pa.press(/^Ask someone to look/, document);
      // Vic may only look, so could not answer, and is not on the list.
      const ben = await until("Ben in the list of people", () => [...(dialog()?.querySelectorAll("option") ?? [])].find((o) => o.textContent === "Ben"));
      await pa.put(() => dialog()?.querySelector("select") ?? null, ben.value, "change");
      expect(dialog()?.textContent).toContain("Ben is told in their inbox and on this card");
      expect(dialog()?.textContent).not.toContain("Vic");
      await pa.press(/^Ask Ben$/, document);
      await until("the dialog to close", () => !dialog());
    }
    await pa.says("Waiting for Ben");
    await until("two asks in Ben's inbox", async () => (await bell("Ben")).length === 2);
    expect((await bell("Ben")).every((l) => /^@\{(user:)?[^}]+\} Please look at a card\.$/.test(l))).toBe(true);
    await pa.press(/^All sessions$/);

    const pb = await pageOf(b), pv = await pageOf(v);
    await pb.says("Asha asked you to look at 2 things");
    await pb.press(/Boxes/);
    await pb.press(/^Looks good: Paper/);
    await pb.says("You: looks good");
    await pb.press(/^Next one$/);
    await pb.press(/^I would change something: Tin/);
    await pb.put(() => pb.root.querySelector(".look-mine textarea"), "Too loud");
    await pb.press(/^Send$/);
    await pb.says("You: Too loud");
    await until("both answers in Asha's inbox", async () => (await bell("Asha")).length === 2);
    expect((await bell("Asha")).map((l) => l.replace(/^@\{[^}]+\} /, "")).sort()).toEqual(["I looked at a card and would change something: Too loud", "I looked at a card: looks good."]);
    expect(await bell("Vic")).toEqual([]);

    await pv.press(/Boxes/);
    await pv.says("Ben: looks good");
    await pv.says("Ben: Too loud");
    expect(pv.root.querySelectorAll(".card-looks button")).toHaveLength(0);

    // Asha opens Creative again: the list says what came in, once.
    await pa.leave();
    const again = await pageOf(a);
    await again.says("2 answers in since you looked");
    await again.press(/Boxes/);
    await again.says("Ben: Too loud");
    await again.press(/^All sessions$/);
    await again.says("New session");
    expect(again.root.textContent).not.toContain("answers in");
  } finally { await t.end(); }
}, 120_000);
