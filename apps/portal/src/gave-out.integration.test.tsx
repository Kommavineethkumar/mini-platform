// @vitest-environment happy-dom
// "Work you gave out" and "Seen by" with real people: each with their own Mini, one Portal between them (tools/e2e/two-people.ts).
import { afterEach, expect, it, vi } from "vitest";
import { finishedBody, takeBody } from "@mini/briefs/handover";
import { team, until } from "../../../tools/e2e/two-people";

afterEach(() => { vi.useRealTimers(); vi.doUnmock("@mini/sdk"); vi.doUnmock("./session"); });

it.skipIf(!process.env.MINI_E2E_BINARY)("a question reaches the person who has the task, their answers come back, and a viewer can neither ask nor see who looked", async () => {
  const APP = "dev.mini.portal";
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  const root = document.body.appendChild(document.createElement("div"));
  let leave = () => {};
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    const { task } = await a.portal.request<{ task: { id: string } }>(asha.account, "POST", `projects/${t.project}/tasks`, { title: "Vendor contract", assignee: `user:${ben.id}` });
    const { update } = await a.portal.request<{ update: { id: string } }>(asha.account, "POST", `projects/${t.project}/updates`, { health: "on_track", body: "On our way", syncProjectHealth: false });

    vi.resetModules();
    vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: a }));
    vi.doMock("./session", () => ({ useSession: () => ({
      account: asha.account, role: "member", isOperator: false, me: { user: { id: asha.id, name: "Asha" } }, nameOf: (id: string) => id,
      org: { id: t.org, name: "Team", workspaces: [{ id: t.workspace, name: "Team", role: "member", projects: [{ id: t.project, name: "Launch", role: "member" }] }] },
    }) }));
    const [{ render, h }, { act }, { GaveOut }, { setAccount }, { readSeenBy }] = await Promise.all([import("preact"), import("preact/test-utils"), import("./sections/GaveOut"), import("./portal"), import("./seenBy")]);
    setAccount(asha.account);
    // Four days later, as this page's clock has it: long enough to ask.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 4 * 86_400_000 });
    vi.stubGlobal("IntersectionObserver", undefined);
    leave = () => render(null, root);
    await act(async () => { render(h(GaveOut, { today: "2026-12-24" }), root); });
    const button = (name: RegExp) => [...root.querySelectorAll("button")].find((x) => name.test(x.getAttribute("aria-label") ?? x.textContent ?? ""));
    const press = async (name: RegExp) => { const x = await until(`button ${name}`, () => button(name)); await act(async () => { x.click(); }); };
    const says = (text: string) => until(`“${text}”`, () => root.textContent?.includes(text)).catch((e) => { throw new Error(`${e.message}\n${root.textContent}`); });
    const again = () => act(async () => { window.dispatchEvent(new CustomEvent("mini:portal.invalidate", { detail: { scopes: ["tasks"] } })); });
    await says("Vendor contract");
    await says("No answer yet");

    await press(/^Ask how it is going/);
    const box = await until("the box", () => root.querySelector("input"));
    await act(async () => { box.value = "Need anything from me?"; box.dispatchEvent(new Event("input", { bubbles: true })); });
    await press(/^Send to Ben/);
    await says("You asked");
    const { notifications } = await b.portal.request<{ notifications: { kind: string; taskId?: string }[] }>(ben.account, "GET", `orgs/${t.org}/notifications`);
    expect(notifications.some((n) => n.kind === "task" && n.taskId === task.id)).toBe(true);

    await b.portal.request(ben.account, "POST", `tasks/${task.id}/comments`, { body: takeBody(asha.id) });
    await again();
    await says("Ben has this");
    await b.portal.request(ben.account, "POST", `tasks/${task.id}/move`, { column: "done" });
    await b.portal.request(ben.account, "POST", `tasks/${task.id}/comments`, { body: finishedBody([asha.id], "Signed by both sides") });
    await again();
    await says("Finished lately");
    await says("Ben: Signed by both sides");

    await expect(v.portal.request(vic.account, "POST", `tasks/${task.id}/comments`, { body: "Hello" })).rejects.toBeTruthy();
    expect(await readSeenBy(asha.account, update.id)).toEqual({ count: 0, names: [] });
    await b.portal.request(ben.account, "POST", `project-updates/${update.id}/seen`, {});
    expect(await readSeenBy(asha.account, update.id)).toEqual({ count: 1, names: ["Ben"] });
    expect(await v.portal.request(vic.account, "GET", `project-updates/${update.id}/seen`)).toMatchObject({ count: 1, seen: null });
  } finally { leave(); root.remove(); vi.unstubAllGlobals(); await t.end(); }
}, 90_000);
