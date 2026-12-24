// @vitest-environment happy-dom
// Two people, each with their own Mini, the real Builder and one Portal between them (tools/e2e/two-people.ts): Asha made an app from a
// card, which only the Builder on her device knows; the card says so for her and for Ben, and says its new name once she is back.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import type { Opening } from "../src/model";

const APP = "dev.mini.creative", BUILDER = "dev.mini.builder", ASK = "builder.origin.apps.v1";
const leave: (() => Promise<void>)[] = [];
afterEach(async () => { for (const l of leave.splice(0)) await l(); vi.doUnmock("@mini/sdk"); });

/** The session's own page as one person: a fresh copy of its modules, over that person's real `mini`. */
async function sessionOf(mini: Mini, opening: Opening = { session: "offsite", title: "Offsite", kind: "brainstorm" }) {
  vi.resetModules();
  vi.doMock("@mini/sdk", async (original) => ({ ...await original<object>(), mini }));
  const [{ render, h }, { act }, { Session }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/Session")]);
  const root = document.createElement("div");
  document.body.append(root);
  await act(async () => { render(h(Session, { opening, onBack: () => {} }), root); });
  leave.push(async () => { await act(async () => { render(null, root); }); root.remove(); });
  const chip = () => root.querySelector<HTMLElement>('[data-card="c1"] .card-app');
  return { chip: () => { const c = chip(); return c && [c.tagName, c.title]; }, name: () => chip()?.textContent ?? "", act: async (run: () => void) => { await act(async () => run()); } };
}

it.skipIf(!process.env.MINI_E2E_BINARY)("the app Asha made from a card shows on it for both, and nobody else hears of it from her Builder", async () => {
  const t = await team({ people: ["Asha", "Ben"], apps: [APP, BUILDER], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben");
    const [a, b, builder] = await Promise.all([asha.mini(APP), ben.mini(APP), asha.mini(BUILDER)]);
    const by = a.collab.scope().self ?? { id: "", name: "" };
    await (await a.collab.room("sessions")).update("offsite", { title: "Offsite", kind: "brainstorm", by, at: Date.now() - 60_000 });
    const room = await a.collab.room<{ t: string; name?: string; by: { id: string } }>("s.offsite");
    await room.update("c1", { t: "card", text: "Count tea", lane: "ideas", by, at: Date.now() } as never);

    // As Builder keeps an app that Make it made from "Make an app from this": the app, its row, and where its words came from.
    const set = (key: string, value: unknown) => builder.cap("storage.kv", "set", { key, value });
    const keep = async (name: string) => {
      const header = { name, description: "", icon: "check", permissions: [] };
      await set("project:p1", { projectId: "p1", id: "com.acme.projectp1", name, blueprint: "focus", app: { html: "<h1>Tally</h1>", header, head: 0, snapshots: {}, turns: [{ id: "t1", at: 1, ask: "secret words", sha: "x", status: "done", fixes: 0, added: [] }] } });
      await set("builder:projects:v2", [{ id: "p1", name, blueprint: "focus", updatedAt: Date.now() }]);
    };
    await keep("Tally");
    await set("builder:origins", [["p1", { app: APP, params: { session: "offsite", card: "c1" } }]]);

    const ask = { app: APP, params: { session: "offsite" } };
    expect(await asha.action(ASK, ask)).toEqual({ apps: [{ id: "p1", name: "Tally", version: 1, params: { session: "offsite", card: "c1" } }] });
    expect(await ben.action(ASK, ask)).toEqual({ apps: [] });

    const pa = await sessionOf(a), pb = await sessionOf(b);
    await until("the app on Asha's card", () => pa.name() === "Tally");
    expect(pa.chip()).toEqual(["BUTTON", "Open it in Builder"]);
    await until("the app on Ben's card", () => pb.name().includes("Tally"));
    expect(pb.chip()).toEqual(["SPAN", "In Asha's Builder"]);
    expect(room.get("made:p1")?.value).toMatchObject({ t: "made", project: "p1", card: "c1", name: "Tally", by: { id: asha.id } });

    await keep("Tea tally");
    await new Promise((r) => setTimeout(r, 1100));
    await pa.act(() => { window.dispatchEvent(new Event("focus")); });
    await until("the new name on Ben's card", () => pb.name().includes("Tea tally"));
    expect(room.entries().filter((e) => e.value.t === "made")).toHaveLength(1);
  } finally { await t.end(); }
}, 60_000);
