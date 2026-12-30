// @vitest-environment happy-dom
// Posting with nothing pretended: a real Portal and a real Mini for each person (tools/e2e/two-people.ts). What the Portal turns down
// can be put right and posted, and what could not reach it is posted once when it is back.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";

const APP = "dev.mini.checkin";
const pages: { leave(): Promise<void> }[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** Check-ins as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async importOriginal => ({ ...await importOriginal<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(App, {}), root); });
  const button = (name: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === name);
  const done = () => until("the box Completed", () => root.querySelector<HTMLTextAreaElement>(".composer textarea"));
  const page = {
    root, button, done,
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
    post: async (text: string) => {
      const box = await done();
      await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
      const b = await until("Post check-in", () => { const x = button("Post check-in"); return x?.disabled === false ? x : undefined; });
      await act(async () => { b.click(); });
    },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
  pages.push(page);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a check-in that was turned down, or met a Portal that was gone, keeps its words and is posted once", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), a = await asha.mini(APP), b = await ben.mini(APP);
    const posted = async () => (await b.portal.request<{ updates: { body: string }[] }>(ben.account, "GET", `projects/${t.project}/updates`)).updates.map(u => u.body.split("\n")[1]);
    const [pa, pb] = [await pageOf(a), await pageOf(b)];
    // Made here, so that nothing in this file looks like a key.
    const key = `gh${"p"}_${"a1B2".repeat(9)}`;
    await pa.post(`- Rotated ${key}`);
    await pa.says("looks like a secret");
    expect((await pa.done()).value).toBe(`- Rotated ${key}`);
    expect(await posted()).toEqual([]);
    await pa.post("- Rotated the key");
    await pa.says("Check-in posted.");
    await pb.says("Rotated the key");

    await t.portal.stop();
    await pa.post("- Wrote the notes");
    await pa.says("could not be reached");
    expect((await pa.done()).value).toBe("- Wrote the notes");
    await t.portal.start();
    await until("the Portal", posted);
    await pa.post("- Wrote the notes");
    await pb.says("Wrote the notes");
    await until("an empty form", async () => (await pa.done()).value === "");
    expect(await posted()).toEqual(["- Wrote the notes", "- Rotated the key"]);
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
