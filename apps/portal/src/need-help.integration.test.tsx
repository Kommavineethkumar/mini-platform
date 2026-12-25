// @vitest-environment happy-dom
// "Where help is needed" with real people: each with their own Mini, one Portal between them (tools/e2e/two-people.ts).
import { afterEach, expect, it, vi } from "vitest";
import { canHelpBody, trackBody } from "@mini/briefs/handover";
import { team, until } from "../../../tools/e2e/two-people";

afterEach(() => { vi.doUnmock("@mini/sdk"); vi.doUnmock("./session"); });

it.skipIf(!process.env.MINI_E2E_BINARY)("one press reaches the person who is stuck, as a reply they are told of, and a viewer cannot offer", async () => {
  const APP = "dev.mini.portal";
  const t = await team({ people: ["Asha", "Ben", { name: "Vic", role: "viewer" }], apps: [APP], project: "Launch" });
  const root = document.body.appendChild(document.createElement("div"));
  let leave = () => {};
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), vic = t.of("Vic");
    const [a, b, v] = await Promise.all([asha.mini(APP), ben.mini(APP), vic.mini(APP)]);
    const { task } = await b.portal.request<{ task: { id: string } }>(ben.account, "POST", `projects/${t.project}/tasks`, { title: "Vendor contract", assignee: `user:${ben.id}` });
    // Ben took it on without being asked, so the words name nobody.
    const { comment } = await b.portal.request<{ comment: { id: string } }>(ben.account, "POST", `tasks/${task.id}/comments`, { body: "I'm stuck: waiting for the lawyer\nStatus: To do" });

    vi.resetModules();
    vi.doMock("@mini/sdk", async (orig) => ({ ...(await orig<object>()), mini: a }));
    vi.doMock("./session", () => ({ useSession: () => ({
      account: asha.account, role: "member", isOperator: false, me: { user: { id: asha.id, name: "Asha" } }, nameOf: (id: string) => id, people: [],
      org: { id: t.org, name: "Team", workspaces: [{ id: t.workspace, name: "Team", role: "member", projects: [{ id: t.project, name: "Launch", role: "member" }] }] },
    }) }));
    const [{ render, h }, { act }, { NeedHelp }, { setAccount, orgTasks }] = await Promise.all([import("preact"), import("preact/test-utils"), import("./sections/NeedHelp"), import("./portal")]);
    setAccount(asha.account);
    vi.stubGlobal("IntersectionObserver", undefined);
    leave = () => render(null, root);
    const project = { workspaceId: t.workspace, projectId: t.project, name: "Launch", status: "active" };
    const draw = async () => { const tasks = await orgTasks(t.org); await act(async () => { render(h(NeedHelp, { row: project as never, tasks, onOpen: () => {} }), root); }); };
    await draw();
    await until("the row", () => root.textContent?.includes("waiting for the lawyer"));
    const press = await until("the button", () => root.querySelector<HTMLButtonElement>(".pt-help-acts button"));
    await act(async () => { press.click(); press.click(); });
    await until("the word that it is said", () => root.textContent?.includes("You are helping"));

    const said = (await b.portal.request<{ comments: { author: { id: string }; body: string; thread?: { parentId: string | null } }[] }>(ben.account, "GET", `tasks/${task.id}/comments`)).comments;
    expect(said.slice(1).map((c) => [c.author.id, c.body, c.thread?.parentId])).toEqual([[asha.id, canHelpBody(ben.id), comment.id]]);
    const { notifications } = await b.portal.request<{ notifications: { kind: string; body?: string }[] }>(ben.account, "GET", `orgs/${t.org}/notifications`);
    expect(notifications.some((n) => n.kind === "task" && n.body === canHelpBody(ben.id))).toBe(true);
    await expect(v.portal.request(vic.account, "POST", `tasks/${task.id}/comments`, { body: canHelpBody(ben.id) })).rejects.toBeTruthy();

    await b.portal.request(ben.account, "POST", `tasks/${task.id}/comments`, { body: trackBody(asha.id, "To do") });
    await draw();
    await until("the section to go", () => !root.textContent?.includes("Where help is needed"));
  } finally { leave(); root.remove(); vi.unstubAllGlobals(); await t.end(); }
}, 90_000);
