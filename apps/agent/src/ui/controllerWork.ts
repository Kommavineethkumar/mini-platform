// The Agent view's bot work: the Work page (each bot's queue from the portal, with Start, Post and Turn down for what waits
// for the owner) and Bot Studio's "Can take work" (registering a bot at the portal). The host runs work headless; what the
// owner starts here runs in this view, where Mini can ask them about each action, through the same steps (core/work-run.ts).
import type { Mini } from "@mini/sdk";
import { botAddress, type BotAddress } from "@mini/types";
import { loadEngine } from "../core/session";
import type { AgentStore } from "../core/store";
import type { AgentPlatform, BotMemberInfo, Conversation, ConversationSummary, RunOptions } from "../core/types";
import { resolveRules, syncWorkSettings, workChat, workChatId, type AcceptsFrom, type WorkTask } from "../core/work";
import { declineWaiting, detailKey, heldReport, postHeld, startWaiting, type HeldReportReview, type WorkDetail, type WorkHost, type WorkOutcome } from "../core/work-run";
import { assignPort, membersOf, mirrorColleagues, ownerWorkQueuePath, registerBot, unregisterBot, workPortal, workQueueTasks, type PortalCall } from "../platform/work";
import { checkedHeldWorkBody, heldWorkRows, heldWorkScope, type HeldWorkRow, type HeldWorkScope } from "./heldWorkReview";
import type { UiState, WorkViewState } from "./uiState";
import { teamScope, type TeamScope } from "./workScope";

export interface WorkUiHost {
  readonly state: UiState;
  readonly disposed: boolean;
  mini: Mini;
  store: AgentStore;
  platform: AgentPlatform;
  runOptions(id: string): RunOptions;
  set(patch: Partial<UiState>): void;
  reload(id: string): Promise<unknown>;
  announce(): void;
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const newHostId = () => `v2:vw:${globalThis.crypto.randomUUID().replace(/-/g, "")}`;

export class ControllerWork {
  private loading: { key: string; request: Promise<void>; invalidated?: boolean } | undefined;
  private loadRevision = 0;
  private reportGeneration = 0;
  private displayedKey: string | undefined;
  private offs: (() => void)[] = [];

  constructor(private readonly h: WorkUiHost) {}

  /** The team scope this view is in, or `undefined` in a personal workspace or signed out. */
  scope(): TeamScope | undefined {
    return teamScope(this.h.mini);
  }

  private call(sc: TeamScope): PortalCall {
    return async (method, path, body) => {
      if (this.h.disposed || JSON.stringify(this.scope()) !== JSON.stringify(sc)) throw new Error("Team access changed. Check the current work queue.");
      return this.h.mini.portal.request(sc.account, method, path, body);
    };
  }

  private workHost(sc: TeamScope): WorkHost {
    const { h } = this;
    const call = this.call(sc);
    const platform: AgentPlatform = { ...h.platform, work: assignPort(call, sc.org) };
    return {
      portal: workPortal(call, sc.org),
      kv: h.platform.store,
      owner: sc.owner,
      bot: (id) => h.store.getConversation(id).catch(() => undefined),
      run: async (bot, prompt, trigger, signal) => {
        const id = workChatId(bot.id, trigger.taskId);
        if (await h.store.getConversation(id).catch(() => undefined)) await h.store.withBotLock(id, () => h.store.modifyConversation(id, (c) => syncWorkSettings(bot, c)), true);
        else await h.store.saveConversation(workChat(bot, trigger.taskId, Date.now()));
        // Nothing of the owner's open chat (pins, plan, worktree) or memory goes with it; the rules are the work chat's copy.
        const { pinnedContext: _pins, activePlan: _plan, worktree: _tree, permissionRules: _rules, ...base } = h.runOptions(bot.id);
        const options: RunOptions = { ...base, interactionMode: "act", memory: false, rememberTasks: false, triggerSource: `task:${trigger.taskId}`, work: trigger, ...(trigger.depth ? { handoffDepth: trigger.depth } : {}) };
        // stopped when another device took the task back (the run renews its claim while it waits on the owner's answers)
        const r = await (await loadEngine()).runTurn(platform, { text: prompt, conversationId: id, mustExist: true, options, signal });
        if (h.state.conv?.id === id && !h.disposed) await h.reload(id).catch(() => undefined);
        h.announce();
        return { runId: r.run.id, status: r.run.status, text: r.text, ...(r.run.error ? { error: r.run.error } : {}) };
      },
    };
  }

  start() {
    const refresh = () => { if (this.h.state.work) void this.load(true); };
    for (const type of ["portal.invalidate", "portal.resync"]) {
      try { this.offs.push(this.h.mini.on(type, refresh)); } catch { /* outside Mini */ }
    }
    try { this.offs.push(this.h.mini.collab.onScope(refresh)); } catch { /* outside Mini */ }
    try {
      this.offs.push(this.h.mini.on("context", () => {
        const work = this.h.state.work;
        const scope = heldWorkScope(this.h.mini);
        if (!work?.reports || work.reports.scopeKey === scope?.key) return;
        this.reportGeneration++;
        this.h.set({ work: { ...work, reports: undefined } });
      }));
    } catch { /* outside Mini */ }
  }

  stop() {
    for (const off of this.offs.splice(0)) { try { off(); } catch { /* gone */ } }
  }

  private loadKey(scope: TeamScope | undefined, bots: readonly ConversationSummary[]): string {
    return JSON.stringify([scope ?? null, bots.map(b => [b.id, b.title]).sort((a, b) => a[0]!.localeCompare(b[0]!))]);
  }

  /** A teammate's changes during a read require one fresh queue, even if several events arrive. */
  load(invalidated = false): Promise<void> {
    const sc = this.scope();
    const bots = this.h.state.convs.filter(c => c.bot);
    const key = this.loadKey(sc, bots);
    if (this.loading?.key === key) {
      if (invalidated) this.loading.invalidated = true;
      return this.loading.request;
    }
    const revision = ++this.loadRevision;
    const current = (accessDenied = false) => !this.h.disposed && revision === this.loadRevision
      && (accessDenied || this.loading?.key !== key || !this.loading.invalidated)
      && key === this.loadKey(this.scope(), this.h.state.convs.filter(c => c.bot));
    const keepRows = this.displayedKey === key;
    this.displayedKey = key;
    const request = this.loadOnce(sc, bots, current, keepRows).finally(() => {
      if (revision !== this.loadRevision) return;
      const refresh = this.loading?.invalidated;
      this.loading = undefined;
      if (refresh && !this.h.disposed) return this.load();
    });
    this.loading = { key, request };
    return request;
  }

  private async loadOnce(sc: TeamScope | undefined, bots: ConversationSummary[], current: (accessDenied?: boolean) => boolean, keepRows: boolean) {
    const { h } = this;
    if (!current()) return;
    if (!sc) {
      h.set({ work: { loading: false, team: false, bots: bots.map((b) => ({ id: b.id, title: b.title, tasks: [] })) } });
      return;
    }
    const review = heldWorkScope(h.mini);
    const reportGeneration = this.reportGeneration;
    const reviewCurrent = () => review && this.reportGeneration === reportGeneration && heldWorkScope(h.mini)?.key === review.key;
    h.set({ work: { ...(keepRows ? h.state.work ?? { bots: [] } : { bots: [] }), loading: true, team: true,
      reports: review && { scopeKey: review.key, at: "checking" } } as WorkViewState });
    try {
      const path = ownerWorkQueuePath(sc.org);
      const [reply, members] = await Promise.all([
        review ? this.readReport(review, path) : this.call(sc)("GET", path), this.members(sc).catch(() => undefined),
      ]);
      if (!current()) return;
      if (!reply || typeof reply !== "object" || !("tasks" in reply) || !Array.isArray(reply.tasks)) {
        throw new Error("The portal sent a work queue Mini cannot read.");
      }
      const queue = workQueueTasks(reply);
      const reportRows = review && reviewCurrent() ? heldWorkRows(reply, review, new Set(bots.map(b => b.id))) : undefined;
      const localAddresses = new Set<string | null>(bots.map(b => botAddress(sc.owner, b.id)));
      const held: Record<string, string> = {};
      const details: Record<string, string> = {};
      for (const t of queue) {
        if (!t.assignee || !localAddresses.has(t.assignee)) continue;
        if (t.work?.held) {
          const report = await heldReport(h.platform.store, t);
          if (!current()) return;
          if (report) held[t.id] = report.text;
        }
        if (t.work?.state === "failed") {
          const d = await h.platform.store.get<WorkDetail>(detailKey(t.id)).catch(() => undefined);
          if (!current()) return;
          if (d && typeof d.detail === "string" && d.code === t.work.errorCode) details[t.id] = d.detail;
        }
      }
      // AGT-50 · each bot's tag (Bot Studio, Work rules), so the Work page can say why a task waits for the owner's Start
      const tags = await Promise.all(bots.map((b) => h.store.getConversation(b.id).then((full) => resolveRules(full).tag, () => undefined)));
      if (!current()) return;
      const rows = bots.map((b, i) => {
        const address = botAddress(sc.owner, b.id);
        const tag = tags[i];
        const tasks = queue.filter((t) => t.assignee === address);
        const member = members?.find((m) => m.address === address);
        return { id: b.id, title: b.title, ...(address ? { address } : {}), ...(tag ? { tag } : {}), ...(members ? { registered: !!member } : {}), ...(member ? { acceptsFrom: member.acceptsFrom } : {}), tasks, held: Object.fromEntries(tasks.filter((t) => held[t.id] !== undefined).map((t) => [t.id, held[t.id]!])), details: Object.fromEntries(tasks.filter((t) => details[t.id]).map((t) => [t.id, details[t.id]!])) };
      });
      if (current()) h.set({ work: { loading: false, team: true, bots: rows,
        reports: review && reviewCurrent() ? reportRows
          ? { scopeKey: review.key, at: "ready", rows: reportRows }
          : { scopeKey: review.key, at: "unavailable" } : undefined } });
    } catch (e) {
      const failure = e as { code?: string; status?: number } | undefined;
      const denied = [401, 403, 404].includes(failure?.status ?? 0)
        || ["unauthorized", "forbidden", "not_found"].includes(failure?.code ?? "");
      if (current(denied)) h.set({ work: { loading: false, team: true, bots: denied ? [] : h.state.work?.bots ?? [],
        error: review ? "Couldn’t check work in this project." : errText(e),
        reports: review && reviewCurrent() ? { scopeKey: review.key, at: "unavailable" } : undefined } });
    }
  }

  private readReport(scope: HeldWorkScope, path: string, signal?: AbortSignal): Promise<unknown> {
    if (this.h.disposed || heldWorkScope(this.h.mini)?.key !== scope.key) throw new Error("The report’s project changed.");
    return this.h.mini.request<unknown>("GET", `/api/v1/portal/${encodeURIComponent(scope.account)}/${path}`, undefined,
      { cache: "no-store", ...(signal ? { signal } : {}) });
  }

  async checkHeldWorkReport(row: HeldWorkRow, signal: AbortSignal): Promise<string | undefined> {
    const reports = this.h.state.work?.reports, scope = heldWorkScope(this.h.mini);
    if (reports?.at !== "ready" || !scope || reports.scopeKey !== scope.key || !reports.rows.includes(row)) return;
    const generation = this.reportGeneration;
    const current = () => !signal.aborted && !this.h.disposed && !this.loading && this.h.state.work?.reports === reports
      && generation === this.reportGeneration && heldWorkScope(this.h.mini)?.key === scope.key
      && !this.h.state.convs.some(b => b.bot && b.id === row.botId);
    if (!current()) return;
    const reply = await this.readReport(scope, `tasks/${encodeURIComponent(row.taskId)}/work`, signal);
    if (current()) return checkedHeldWorkBody(reply, scope, row);
  }

  private async members(sc: TeamScope): Promise<BotMemberInfo[] | undefined> {
    const reply: unknown = await this.call(sc)("GET", `orgs/${encodeURIComponent(sc.org)}/bots/members`);
    if (!reply || typeof reply !== "object" || !("bots" in reply) || !Array.isArray(reply.bots)) return;
    const members = membersOf(reply);
    // Only a complete list can confirm that a bot is not registered.
    return members.length === reply.bots.length ? members : undefined;
  }

  /** Start, post or turn down one task that waits for the owner, then show the queue again. `text`: the report to post, as shown. */
  async act(op: "start" | "post" | "decline" | "retry", task: Pick<WorkTask, "id">, text?: string, reviewed?: HeldReportReview): Promise<WorkOutcome | { outcome: "retried" }> {
    const sc = this.scope();
    if (!sc) throw new Error("Bot work needs a team workspace.");
    // One identity per decision. A delayed result from a prior Start must lose the portal comparison.
    const host = newHostId();
    const wh = this.workHost(sc);
    try {
      if (op === "retry") {
        // Let a pending queue refresh settle. A scope change or a completed task retires the old Retry button.
        await this.loading?.request;
        const queue = this.h.state.work;
        if (!queue?.team || queue.loading || queue.error ||
            this.displayedKey !== this.loadKey(sc, this.h.state.convs.filter(c => c.bot)) ||
            !queue.bots.some(b => b.tasks.some(t => t.id === task.id && t.work?.state === "failed"))) {
          throw new Error("The work queue changed. Check the task before retrying.");
        }
        await wh.portal.move(task.id, { from: "failed", to: "queued", host });
        return { outcome: "retried" };
      }
      if (op === "post" && (typeof text !== "string" || !reviewed)) throw new Error("Post the report as it is shown.");
      return op === "start" ? await startWaiting(wh, task.id, host) : op === "post" ? await postHeld(wh, task.id, host, text!, reviewed) : await declineWaiting(wh, task.id, host, reviewed);
    } finally {
      void this.load(true);
    }
  }

  /**
   * Bot Studio's "Can take work": register the bot (its name, role, whose work it starts on, the workspace that holds it), or
   * take it off the register. Saved on the bot as well, so the toggle shows what was asked for.
   */
  async setTakesWork(bot: Conversation, on: boolean, acceptsFrom: AcceptsFrom): Promise<void> {
    const sc = this.scope();
    if (!sc) throw new Error("Bots take team work only in a team workspace.");
    const address = botAddress(sc.owner, bot.id) as BotAddress | null;
    if (!address) throw new Error("This bot has no address here.");
    // the colleagues row of its rules goes with it: the portal offers it to nobody else, and refuses their work, on `never`
    if (on) await registerBot(this.call(sc), sc.org, { address, name: bot.title.slice(0, 80), ...(bot.botRole ? { role: bot.botRole.slice(0, 120) } : {}), acceptsFrom, colleagues: resolveRules(bot).rows.colleague.start, ...(sc.workspace ? { workspaceId: sc.workspace } : {}) });
    else await unregisterBot(this.call(sc), sc.org, address);
  }

  /** The bot's colleagues row on every org of this portal that has it registered (`mirrorColleagues`). The orgs it changed. */
  async mirrorColleagues(bot: Conversation): Promise<string[]> {
    const sc = this.scope();
    if (!sc) return [];
    return mirrorColleagues(this.call(sc), bot.id, resolveRules(bot).rows.colleague.start);
  }
}
