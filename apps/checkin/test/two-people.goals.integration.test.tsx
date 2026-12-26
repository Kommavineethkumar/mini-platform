// @vitest-environment happy-dom
// Goals with nothing pretended: a real Portal and a real Mini for each person (tools/e2e/two-people.ts). Asha adds one, Ben says with
// his check-in how it moved, Vic only reads, and nobody can speak in somebody else's name.
import { afterEach, expect, it, vi } from "vitest";
import type { Mini } from "@mini/sdk";
import { team, until } from "../../../tools/e2e/two-people";
import { goalId, ROOM, saidId, type GoalsValue } from "../src/goals";

const APP = "dev.mini.checkin", TITLE = "Ten shops";
const pages: { leave(): Promise<void> }[] = [];
afterEach(async () => { for (const p of pages.splice(0)) await p.leave(); vi.doUnmock("@mini/sdk"); });

/** Check-ins as one person: a fresh copy of its modules, over that person's real `mini`. */
async function pageOf(mini: Mini, params?: unknown) {
  if (params) mini = Object.assign(Object.create(mini), { onViewParams: (cb: (p: unknown) => void) => { cb(params); return () => {}; } });
  vi.resetModules();
  vi.doMock("@mini/sdk", async importOriginal => ({ ...await importOriginal<object>(), mini }));
  const [{ render, h }, { act }, { App }] = await Promise.all([import("preact"), import("preact/test-utils"), import("../src/App")]);
  const root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(App, {}), root); });
  const button = (want: RegExp) => [...document.querySelectorAll<HTMLElement>("button, input[type=checkbox]")].reverse().find(b => (root.contains(b) || b.closest('[role="dialog"], [role="menu"]')) && want.test(b.getAttribute("aria-label") ?? (b.textContent?.trim() || b.closest("label")?.textContent?.trim() || "")));
  const page = {
    root, button,
    leave: async () => { await act(async () => { render(null, root); }); root.remove(); },
    press: async (want: RegExp) => { const b = await until(`button ${want}`, () => button(want)); await act(async () => { b.click(); }); },
    type: async (label: string, text: string) => {
      const box = await until(label, () => { const l = [...document.querySelectorAll("label")].find(x => x.textContent?.trim().startsWith(label)); return document.getElementById(l?.getAttribute("for") ?? "") as HTMLInputElement | null; });
      await act(async () => { box.value = text; box.dispatchEvent(new Event("input", { bubbles: true })); });
    },
    says: (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch(e => { throw new Error(`${e.message}\n${root.textContent}`); }),
  };
  pages.push(page);
  return page;
}

it.skipIf(!process.env.MINI_E2E_BINARY)("a goal is everybody's, and what is said of it is each person's own", async () => {
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    const pa = await pageOf(a);
    await pa.press(/^Goals$/);
    await pa.press(/^Add a goal$/);
    await pa.type("What do you want to reach?", TITLE);
    await pa.type("To", "10");
    await pa.type("Of what?", "shops");
    await pa.press(/^Add goal$/);
    await pa.says("0 of 10 shops");
    await pa.leave();

    const pb = await pageOf(b);
    await pb.type("Completed", "- Opened two shops");
    await pb.press(new RegExp(`^${TITLE}`));
    await pb.type("Where is it now?", "2");
    await pb.press(/^Not sure$/);
    await pb.press(/^Opened two shops$/);
    await pb.press(/^Post check-in$/);
    // The form says the same before it is posted, so it is waited for under the check-in.
    await until("the goal under Ben's check-in", () => pb.root.querySelector(".goal-chip")?.textContent?.includes("0 to 2 shops"));
    await pb.leave();

    const pv = await pageOf(v);
    await pv.says("0 to 2 shops");
    await pv.press(/^Goals$/);
    await pv.press(new RegExp(`^${TITLE}$`));
    await pv.says("2 of 10 shops");
    await pv.says("Opened two shops");
    expect(pv.button(/^Say where it is$/)).toBeUndefined();
    await pv.leave();

    // The agent reads the same from this computer's copy.
    const room = await a.collab.room<GoalsValue>(ROOM, { scope: "team" });
    const goal = await until("Ben's word on Asha's computer", () => room.entries().find(e => e.value.kind === "said" && e.by === ben.id) && room.entries().find(e => e.value.kind === "goal"));
    const listed = await until("the copy", async () => { const out = await a.call<{ known: boolean; goals: { title: string; now: string; sure: string; changes: { who: string; lines: string[] }[] }[] }>("checkin.goals.list.v1", {}); return out.goals[0]?.changes.length ? out : null; });
    expect(listed).toMatchObject({ known: true, goals: [{ title: TITLE, now: "2 of 10 shops", sure: "Not sure", changes: [{ who: "Ben", lines: ["Opened two shops"] }] }] });

    // Asha cannot say it in Ben's name, and cannot take his word out while the goal is there. She can change the goal, which is everybody's.
    const key = goal.id.slice(2), forged = saidId(key, "forged", ben.id), said = room.entries().find(e => e.by === ben.id);
    await room.update(forged, { kind: "said", goal: key, at: Date.now(), value: 10, sure: "likely", note: "", lines: [], blockers: [], name: "Ben" }).catch(() => {});
    await until("it is not there", () => !room.get(forged));
    await room.remove(said?.id ?? "").catch(() => {});
    await until("it is still there", () => room.get(said?.id ?? ""));
    if (goal.value.kind === "goal") await room.update(goalId(key), { ...goal.value, title: "Eleven shops" });
    const again = await pageOf(b);
    await again.press(/^Goals$/);
    await again.says("Eleven shops");
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);

it.skipIf(!process.env.MINI_E2E_BINARY)("a goal the project has on Home is used here, and what is said of it can be shown there", async () => {
  const PLATFORM = "dev.mini.platform", t = await team({ people: ["Asha"], apps: [APP, PLATFORM, "dev.mini.dashboard"], project: "Launch" });
  try {
    const asha = t.of("Asha"), a = await asha.mini(APP), home = await a.collab.scope(), path = `orgs/${home.orgId}/collab/project/${home.projectId}/core/goals/ops`;
    await a.portal.request(home.account ?? "", "POST", path, { session: "home-test", ops: [{ op: "set", id: "goal-abc", ifSeq: 0, value: { v: 1, title: "Open the beta", day: "2027-01-15", tasks: [], milestones: [], shelf: [], pos: 1 } }] });
    // Home keeps what a team has there to the person and their assistants, so the goal comes along when it is handed over.
    await expect(a.call("platform.team.goals.v1", {})).rejects.toMatchObject({ code: "forbidden" });
    // The Dashboard answers an app, with what this computer saw last.
    expect(await a.call("dashboard.team.list.v1", {})).toMatchObject({ goals: [] });
    const pa = await pageOf(a, { goalFromHome: { id: "abc", title: "Open the beta", day: "2027-01-15" }, at: Date.now() });
    await pa.press(/^Add goal$/);
    await pa.says("It is on Home too.");
    await pa.press(/^Say where it is$/);
    await pa.type("Where is it now?", "30");
    await pa.press(/^Save$/);
    await pa.says("0% to 30%");
    // What Mini's Home reads (ui/shell/src/state/goalWords.ts).
    const listed = await until("the copy", async () => { const out = await a.call<{ goals: { linkedTo?: unknown; now: string; sure?: string }[] }>("checkin.goals.list.v1", {}); return out.goals[0]?.sure ? out : null; });
    expect(listed.goals).toMatchObject([{ linkedTo: { app: "home", goal: "abc" }, now: "30% of 100%", sure: "Likely" }]);
    // The widget on the sidebar and the Dashboard, run by the real host in its short time.
    expect(await a.call("checkin.widget.goals.v1", {})).toMatchObject({ kind: "list", items: [{ title: "Open the beta", subtitle: "30% of 100% · likely in time", open: { params: { place: "goals" } } }] });
  } finally { for (const p of pages.splice(0)) await p.leave(); await t.end(); }
}, 90_000);
