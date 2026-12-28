// @vitest-environment happy-dom
// The way from a request to its answer outside the Board, with real people on one Portal (tools/e2e/two-people.ts): a look at a page that
// asks for changes is told to the task the page is on, and whoever asked for the task answers "Is this what you needed?" in the inbox. Opt in with a binary:
//   MINI_E2E_BINARY=/path/to/mini pnpm --filter @mini/shell exec vitest run src/state/requestDelivery.e2e.test.ts
import { expect, it, vi } from "vitest";
import { ASKED_WORDS } from "@mini/briefs/handover";
import type { ContextsTree, Message, OrgNotification } from "@mini/types";
import { itemLink } from "@mini/types/itemLink";
import { team, until } from "../../../../tools/e2e/two-people";

type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;
const as = vi.hoisted(() => ({ call: null as Call | null }));
vi.mock("../api/client", async (orig) => {
  const m = await orig<typeof import("../api/client")>();
  const req = async (method: string, path: string, body?: unknown) => {
    try { return await as.call?.(method, path.replace(/^\/api\/v1/, ""), body); }
    catch (e) { const status = Number(/\b(4\d\d|5\d\d)\b/.exec(String(e))?.[1] ?? 500); throw new m.HostError(status, { code: "failed", message: String(e) } as never); }
  };
  return { ...m, req, api: { ...m.api, invoke: (r: unknown) => req("POST", "/api/v1/actions/invoke", r), portal: (account: string, method: string, path: string, body?: unknown) => req(method, `/api/v1/portal/${account}/${path}`, body) } };
});

import { linkOf, stored } from "../../../../apps/teamboard/src/linkedWork";
import { answerAt, resetAnswersForTests, saysFit } from "./inboxAnswer";
import { inboxItems, refreshInbox } from "./inbox";
import { flatten, group } from "./inboxLogic";
import { activeTeamScope, loadIndex, resetDiscussionsForTests } from "./itemDiscussions";
import { askForLook, followPicks, pick, picks, resetQuestionsForTests, waitingFor } from "./itemQuestions";
import { openThread, thread, type Thread } from "./itemThread";
import { tasksToTell, tellTasks } from "./lookTasks";
import { apps, connection, contexts } from "./store";

const BOARD = "dev.mini.teamboard", NOTE = "0f8b1c2d-1111-4222-8333-444455556666";

it.skipIf(!process.env.MINI_E2E_BINARY)("changes asked for on a page reach its task once, and the asker answers from the inbox", async () => {
  const t = await team({ people: [{ name: "Asha", role: "admin" }, "Ben", "Cal"], apps: [BOARD] });
  try {
    const asha = t.of("Asha"), ben = t.of("Ben"), cal = t.of("Cal");
    type P = typeof asha;
    const portal = <T,>(p: P, method: string, path: string, body?: unknown) => p.call(method, `/portal/${p.account}/${path}`, body) as Promise<T>;
    const { task } = await portal<{ task: { id: string } }>(asha, "POST", `workspaces/${t.workspace}/tasks`, { title: "Fair poster", notes: "Asked with the form “Design request”.", assignee: `user:${ben.id}` });
    const link = linkOf(task.id, { from: "notes", title: "Poster text", back: { noteId: NOTE } }, Date.now());
    if (!link) throw new Error("no link");
    await (await (await ben.mini(BOARD)).collab.room("board.work")).update(link.key, stored(link));

    let unfollow = (): void => {};
    const be = async (p: P) => {
      as.call = p.call as Call; localStorage.clear(); resetDiscussionsForTests(); resetQuestionsForTests(); resetAnswersForTests(); thread.value = null; connection.value = "online"; inboxItems.value = [];
      contexts.value = (await p.call("GET", "/contexts")) as ContextsTree;
      const list = await p.call("GET", "/apps") as { apps?: unknown[] } | unknown[];
      apps.value = (Array.isArray(list) ? list : list.apps ?? []) as never;
      const scope = activeTeamScope.value;
      if (!scope) throw new Error("no team");
      await loadIndex(scope);
      await openThread({ scope, appId: "dev.mini.notes", key: NOTE, title: "Poster text" });
      unfollow(); unfollow = followPicks(scope);
      await vi.waitFor(() => expect(picks.value?.status).toBe("ready"), 10_000);
      const now = thread.value as Thread | null;
      if (!now) throw new Error("no discussion");
      return now;
    };
    const comments = async () => (await portal<{ comments: { body: string }[] }>(ben, "GET", `tasks/${task.id}/comments`)).comments.map((c) => c.body);

    // Ben asks Cal for a look at the page, and Cal wants changes: one press tells the task, for whoever presses first.
    expect(await askForLook(await be(ben), [{ address: `user:${cal.id}`, name: "Cal" }], "")).toMatchObject({ ok: true });
    const his = await be(cal), [w] = waitingFor(his, Date.now());
    expect(await pick(his, w.m, [1])).toBeNull();
    const on = await tasksToTell(his.item, "Poster text", w.m.at);
    expect(on).toEqual([{ id: task.id, title: "Fair poster" }]);
    expect(await tellTasks(his.item, "Poster text", on, w.m.at, [{ id: cal.id, name: "Cal" }])).toEqual({ told: ["Ben"], left: [] });
    expect((await comments()).filter((x) => x.includes("needs changes"))).toEqual([expect.stringMatching(new RegExp(`^@\\{${ben.id}\\} “Poster text” needs changes\\.\\nmini://`))]);
    const bens = await until("Ben is told", async () => (await portal<{ notifications: OrgNotification[] }>(ben, "GET", `orgs/${t.org}/notifications`)).notifications.find((n) => n.body.includes("needs changes")));
    expect(bens).toMatchObject({ kind: "task", taskId: task.id });
    const again = await be(asha);
    expect(await tasksToTell(again.item, "Poster text", w.m.at)).toEqual([]);

    // Ben finishes it, and the Board asks Asha in the task's channel, as apps/teamboard/src/follows.ts writes it.
    const { board } = await portal<{ board: { columns: { id: string }[] } }>(ben, "GET", `workspaces/${t.workspace}/board`), done = board.columns.at(-1)?.id;
    await portal(ben, "PATCH", `tasks/${task.id}`, { column: done });
    const { conversation } = await portal<{ conversation: { id: string } }>(ben, "POST", `orgs/${t.org}/conversations`, { kind: "channel", title: "the task “Fair poster”", open: true, scope: { kind: "workspace", id: t.workspace }, members: [`user:${asha.id}`] });
    const at = itemLink({ app: BOARD, key: `task:${task.id}`, workspace: t.workspace });
    await portal<{ message: Message }>(ben, "POST", `orgs/${t.org}/conversations/${conversation.id}/messages`, { clientId: "one-message-1", body: `@{user:${asha.id}}: Finished. ${ASKED_WORDS}\n${at}` });
    await be(asha);
    const row = await until("the question in the inbox", async () => { await refreshInbox(); return inboxItems.value.find((i) => i.note.kind === "message" && i.note.body.includes(ASKED_WORDS)); });
    // Everything about the task is one row.
    expect(flatten(group(contexts.value, inboxItems.value, Date.now())).filter((r) => r.title.includes("Fair poster"))).toHaveLength(1);
    expect(await saysFit(row.key, "The date is missing.")).toBe(true);
    expect(answerAt(row.key).done).toBe("Said what is missing");
    const back = (await portal<{ task: { column: string; assignee: string } }>(ben, "GET", `tasks/${task.id}`)).task;
    expect([back.column === done, back.assignee]).toEqual([false, `user:${ben.id}`]);
    await until("Ben is told what is missing", async () => (await portal<{ notifications: OrgNotification[] }>(ben, "GET", `orgs/${t.org}/notifications`)).notifications.some((n) => n.body.includes("The date is missing.")));

    // Done again: "This is it", and pressed twice it is still said once.
    await portal(ben, "PATCH", `tasks/${task.id}`, { column: done });
    await be(asha);
    await refreshInbox();
    expect(await saysFit(row.key)).toBe(true);
    await be(asha);
    await refreshInbox();
    expect(await saysFit(row.key)).toBe(true);
    expect((await comments()).filter((x) => x.startsWith("Looks good."))).toEqual([`Looks good. @{${ben.id}}`]);

    unfollow();
  } finally { as.call = null; await t.end(); }
}, 150_000);
