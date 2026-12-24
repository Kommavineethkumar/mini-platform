// The Inbox's way to the board for lines given to a bot (@mini/briefs `BotDesk`): the same calls the board makes when a person
// writes a task and picks a bot for it. In an organisation that is the open workspace's board; else the board on this device.
import type { Address } from "@mini/types";
import { reportOf, type BotDesk, type BotLook } from "@mini/briefs";
import { apiFor, viewClient } from "./api";
import { botUnavailable, loadBots, myBotAddress } from "./bots";
import { inOrganisation, type Ctx } from "./core";
import { personalBoard } from "./personal";
import { viewStore } from "./viewStore";

export function boardDesk(ctx: Ctx, meId: string): BotDesk {
  const org = inOrganisation(ctx);
  const api = org ? apiFor(ctx) : personalBoard(viewStore(ctx.workspace), ctx).api;
  const look = async (id: string, bot: Address): Promise<BotLook> => {
    const { task, comments } = await api.task(id);
    // Given to someone else on the board meanwhile: this bot has it no more.
    if (task.assignee !== bot) return { state: null, notes: task.notes, report: null, gone: true };
    return { state: task.work?.state ?? null, wait: task.work?.wait ?? null, error: task.work?.error ?? null, notes: task.notes, report: reportOf(comments, bot) };
  };
  return {
    key: `${ctx.account ?? ""}/${ctx.org ?? ""}/${ctx.workspace}/${ctx.project ?? ""}`,
    shared: org,
    bots: async () => {
      if (org) return (await api.botMembers()).map((b) => ({ address: b.address, name: b.name, mine: b.mine, ...(b.owner?.name ? { owner: b.owner.name } : {}) }));
      return (await loadBots()).flatMap((b) => { const address = myBotAddress(meId, b); return address && !botUnavailable(b) ? [{ address, name: b.title, mine: true }] : []; });
    },
    give: async ({ title, notes, bot }) => (await api.createTask({ title, notes, assignee: bot.address, assigneeLabel: bot.name })).id,
    look,
    ...(org ? {
      // Only what the person wrote themselves: someone else's task for their bot is not work they gave.
      made: async () => (await api.orgTasks({ assignee: "mybots", limit: 50 }))
        .flatMap((t) => (t.assignee && t.createdBy.id === meId && !t.via ? [{ task: t.id, bot: t.assignee as Address, title: t.title, notes: t.notes, at: t.createdAt }] : [])),
      again: async (id: string, notes: string, from: "done" | "failed") => {
        await api.updateTask(id, { notes });
        await viewClient(ctx.account ?? "").request("POST", `/tasks/${encodeURIComponent(id)}/work`, { from, to: "queued", host: "inbox" });
      },
    } : {}),
  };
}
