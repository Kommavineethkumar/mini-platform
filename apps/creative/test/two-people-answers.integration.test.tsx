// @vitest-environment happy-dom
// Three people in one session, each with their own Mini and one Portal between them (tools/e2e/two-people.ts): Ben answers
// Asha's question on its card, she sees it, and Vic, who can only look, reads it and is offered nothing.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.creative";
type Page = { root: HTMLElement; press(name: RegExp): Promise<void>; type(text: string): Promise<void>; says(text: string): Promise<unknown>; button(name: RegExp): HTMLButtonElement | undefined; leave(): Promise<void> };
const pages: Page[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** The app's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini): Promise<Page> {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(App, {}), root); });
  const button = (want: RegExp) => [...root.querySelectorAll("button")].find((b) => want.test(b.getAttribute("aria-label") ?? b.textContent ?? ""));
  const page: Page = {
    root, button,
    press: async (want) => { const b = await until(`button ${want}`, () => button(want)); await act(async () => { b.click(); }); },
    type: async (text) => {
      const f = await until("the answer field", () => root.querySelector<HTMLTextAreaElement>(".card-answers textarea"));
      await act(async () => { f.value = text; f.dispatchEvent(new Event("input", { bubbles: true })); });
    },
    says: (text) => until(`“${text}”`, () => root.textContent?.includes(text)).catch((e) => { throw new Error(`${e.message}\n${root.textContent}`); }),
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
  };
  pages.push(page);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a question on a card is answered by a teammate, live, and is news on the asker's list only until they look", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const [a, b, v] = await Promise.all(["Asha", "Ben", "Vic"].map((n) => t.of(n).mini(APP)));
    if (!a || !b || !v) throw new Error("Someone is missing");
    const by = a.collab.scope().self ?? { id: "", name: "" }, at = Date.now() - 60_000;
    const list = await a.collab.room("sessions"), board = await a.collab.room("s.boxes");
    await list.update("boxes", { title: "Boxes", kind: "review", by, at });
    await board.update("q", { t: "card", text: "Both sizes?", lane: "question", by, at });
    const [pa, pb, pv] = [await pageOf(a), await pageOf(b), await pageOf(v)];
    await pb.says("1 question open");
    await pb.press(/Boxes/);
    await pb.press(/^Answer Both sizes/);
    await pb.type("Yes, both sizes");
    await pb.press(/^Send answer$/);
    await pb.says("You: Yes, both sizes");

    // Asha's list was open all along: she goes in, reads it, and comes back to a row that says nothing more.
    await pa.press(/Boxes/);
    await pa.says("Ben: Yes, both sizes");
    await pa.says("Answered");
    await pa.press(/^All sessions$/);
    await pa.says("New session");
    expect(pa.root.querySelector(".session-waiting")).toBeNull();

    await pv.press(/Boxes/);
    await pv.says("Ben: Yes, both sizes");
    expect(pv.button(/^Answer |your answer/i)).toBeUndefined();
  } finally { await t.end(); }
}, 120_000);
