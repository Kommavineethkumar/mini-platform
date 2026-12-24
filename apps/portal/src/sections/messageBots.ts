// Messages' way to Board for lines given to a bot (@mini/briefs `BotDesk`): the same Portal calls Board makes, as the person, on
// the board of the workspace that is open in Mini. While that workspace is not one of the shown organisation's, there is no desk.
import { mini } from "@mini/sdk";
import type { Address } from "@mini/types";
import { reportOf, type BotDesk } from "@mini/briefs";
import type { Session } from "../session";
import { bare } from "../util";

const enc = encodeURIComponent;
interface Member { address: Address; name: string; mine?: boolean; owner?: { name?: string } }
interface TaskReply { task: { assignee?: string | null; notes?: string; work?: { state: string; wait?: string | null; error?: string | null } | null }; comments?: { from?: string | null; body: string; createdAt: number }[] }

export function messageDesk(s: Pick<Session, "account" | "org">): BotDesk | null {
  const workspace = bare(mini.context?.workspace ?? ""), org = bare(s.org.id), account = s.account;
  if (!workspace || !(s.org.workspaces ?? []).some((w) => bare(w.id) === workspace)) return null;
  const ask = <T>(method: string, path: string, body?: unknown) => mini.portal.request<T>(account, method, path, body);
  return {
    key: `${account}/${org}/${workspace}`,
    shared: true,
    bots: async () => ((await ask<{ bots?: Member[] }>("GET", `/orgs/${enc(org)}/bots/members`)).bots ?? []).map((b) => ({ address: b.address, name: b.name, mine: !!b.mine, ...(b.owner?.name ? { owner: b.owner.name } : {}) })),
    give: async ({ title, notes, bot }) => (await ask<{ task: { id: string } }>("POST", `/workspaces/${enc(workspace)}/tasks`, { title, notes, assignee: bot.address })).task.id,
    look: async (id, bot) => {
      const { task, comments = [] } = await ask<TaskReply>("GET", `/tasks/${enc(id)}`);
      if (task.assignee !== bot) return { state: null, notes: task.notes ?? "", report: null, gone: true };
      return { state: (task.work?.state ?? null) as never, wait: task.work?.wait ?? null, error: task.work?.error ?? null, notes: task.notes ?? "", report: reportOf(comments, bot) };
    },
    again: async (id, notes, from) => {
      await ask("PATCH", `/tasks/${enc(id)}`, { notes });
      await ask("POST", `/tasks/${enc(id)}/work`, { from, to: "queued", host: "messages" });
    },
  };
}
