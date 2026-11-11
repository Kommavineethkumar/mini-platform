// The Agent view's bot actions: making and configuring bots (Bot Studio), their recovery claims, their responsibilities
// (Recipes routines) and schedule suggestion, their working state, and Save as recipe. The controller owns the chat and
// run state these share and exposes each action under the same name (controller.ts).
import type { Mini } from "@mini/sdk";
import { BOT_LIMITS } from "../core/bot-limits";
import { clearBotState, readBotState } from "../core/bot-state";
import { errMessage } from "../core/loop";
import { type AgentStore, K, titleFrom } from "../core/store";
import type { Conversation, KvStore, Recipe, Run } from "../core/types";
import { LOCK_QUIET_MS, botExtras, lockAt, routinesFor, scheduleSuggestion, type BotConfig, type BotStatus } from "./bot";
import { toast } from "./common";
import type { RoutinesState, SavedRecipe, UiState } from "./uiState";

type BotExtras = Partial<Pick<BotConfig, "mode" | "model" | "triageModel" | "scopes">>;

/** The Recipes id of a run's recipe: its title as a slug and a short tag of the run, so saving the run again updates it. */
export function recipeIdFor(runId: string, title: string): string {
  const slug = title.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36).replace(/-+$/, "") || "task";
  let h = 7;
  for (const ch of runId) h = (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0;
  return `${slug}-${h.toString(36)}`.slice(0, 48);
}

/** What the bot actions use of the view's controller. */
export interface BotHost {
  readonly mini: Mini;
  readonly store: AgentStore;
  /** The Agent's own storage: bot claims, deletion journals and working state. */
  readonly kv: KvStore;
  readonly state: UiState;
  set(patch: Partial<UiState>): void;
  open(id: string): Promise<void>;
  /** Tell the other Agent panes to look. */
  announce(): void;
  /** Change a chat's stored fields (under its bot claim) and the list with them. */
  patchConv(id: string, patch: Parameters<AgentStore["updateConversation"]>[1]): Promise<void>;
}

export class BotActions {
  private lockRecheck: ReturnType<typeof setTimeout> | undefined;
  private disposed = false;

  constructor(private readonly h: BotHost) {}

  dispose() {
    this.disposed = true;
    this.forgetRecheck();
  }

  /** The open bot changed: a look planned for the one before is not needed. */
  forgetRecheck() {
    clearTimeout(this.lockRecheck);
  }

  // ---------------------------------------------------------------- Bot Studio

  /**
   * A bot is a named persistent conversation, using the same permissions and agent runtime as chat. `extras` sets how much
   * it may do (never more than the person's agent mode allows), the model it runs with (and the fast one for scheduled
   * check-ins) and the actions it may use.
   */
  async createBot(name: string, role = "Assistant", instructions = "", extras: BotExtras & { suggest?: { when: string; prompt: string } } = {}) {
    const { h } = this;
    const title = name.trim();
    if (!title || title.length > 80) throw new Error("Enter a name of up to 80 characters.");
    if (role.length > BOT_LIMITS.role || instructions.length > BOT_LIMITS.instructions) throw new Error("Role or instructions are too long.");
    const now = Date.now();
    const conv: Conversation = { id: `conv_${crypto.randomUUID()}`, bot: true, botRole: role.trim(), botInstructions: instructions.trim(), title, titleSet: true, createdAt: now, updatedAt: now, items: [], history: [], ...botExtras(extras) };
    const cas = h.kv.compareExchange?.bind(h.kv);
    if (!cas) throw new Error("This host does not support safe bot runs.");
    const probe = { id: crypto.randomUUID(), at: now };
    if (!await cas(K.lock(conv.id), undefined, probe)) throw new Error("Could not verify atomic storage.");
    if (!await cas(K.lock(conv.id), probe, undefined)) throw new Error("Could not release the bot setup claim.");
    await h.store.saveConversation(conv);
    h.set({ convs: await h.store.listConversations(), ...(extras.suggest ? { botSuggestion: { convId: conv.id, ...extras.suggest } } : {}) });
    await h.open(conv.id);
    h.announce();
  }

  async configureBot(id: string, role: string, instructions: string, extras?: BotExtras) {
    if (role.length > BOT_LIMITS.role || instructions.length > BOT_LIMITS.instructions) throw new Error("Role or instructions are too long.");
    await this.h.patchConv(id, { botRole: role.trim(), botInstructions: instructions.trim(), ...(extras ? botExtras(extras, true) : {}) });
    this.h.announce();
  }

  /** Save the Studio's settings sheet: role, instructions, mode, model, check-in model and scopes. */
  updateBot(id: string, cfg: BotConfig) {
    return this.configureBot(id, cfg.role, cfg.instructions, { mode: cfg.mode, model: cfg.model, triageModel: cfg.triageModel ?? "", scopes: cfg.scopes });
  }

  /** The schedule to suggest to the open bot while it has none (its blueprint's, or the one it proposed), unless dismissed. */
  scheduleSuggestion(conv: Conversation = this.h.state.conv!): ReturnType<typeof scheduleSuggestion> {
    if (!conv?.bot || this.h.state.suggestionDismissed?.includes(conv.id)) return undefined;
    return scheduleSuggestion(conv, this.h.state.botSuggestion);
  }

  /** The Studio's "Not now" on a suggested responsibility (for the rest of this session). */
  dismissSuggestion(convId: string | undefined = this.h.state.conv?.id) {
    const { h } = this;
    if (convId && !h.state.suggestionDismissed?.includes(convId)) h.set({ suggestionDismissed: [...(h.state.suggestionDismissed ?? []), convId] });
    if (h.state.botSuggestion) h.set({ botSuggestion: undefined });
  }

  // ---------------------------------------------------------------- claims: a run's hold, an interrupted deletion

  async botLock(id: string) { return this.h.kv.get(K.lock(id)); }

  async recoverBot(id: string, observed: unknown) {
    const ok = await this.h.store.recoverBotLock(id, observed);
    await this.refreshBotStatus(id);
    if (ok) this.h.announce();
    return ok;
  }

  async botDeletion(id: string) {
    const value = await this.h.kv.get<{ deleted?: boolean }>(K.outbox(id));
    return value?.deleted === true ? value : undefined;
  }

  async recoverBotDeletion(id: string, observed: unknown) {
    const ok = await this.h.store.recoverBotDeletion(id, observed);
    await this.refreshBotStatus(id);
    return ok;
  }

  /**
   * Look at the open bot's claims again: the lock a run (or a settings change) holds while it works, and an interrupted
   * deletion. The recovery banner shows only what is stuck; a healthy bot shows nothing.
   */
  async refreshBotStatus(id: string | undefined = this.h.state.conv?.id): Promise<BotStatus | undefined> {
    const { h } = this;
    if (!id || h.state.conv?.id !== id || !h.state.conv.bot) return undefined;
    const [locked, deletion] = await Promise.all([this.botLock(id).catch(() => undefined), this.botDeletion(id).catch(() => undefined)]);
    if (h.state.conv?.id !== id) return undefined;
    const status: BotStatus = { convId: id, ...(locked ? { locked } : {}), ...(deletion ? { deletion } : {}), checkedAt: Date.now() };
    const prev = h.state.botStatus;
    // While a lock is held its age decides whether the banner shows, so a look that finds the same lock still re-renders.
    const same = prev?.convId === id && JSON.stringify(prev.locked) === JSON.stringify(status.locked) && JSON.stringify(prev.deletion) === JSON.stringify(status.deletion);
    if (!same || locked) h.set({ botStatus: status });
    // A lock that is still young may be a settings change or a run starting elsewhere: look once more when it would show.
    this.forgetRecheck();
    const age = Date.now() - (lockAt(locked) ?? 0);
    if (locked && lockAt(locked) !== undefined && age <= LOCK_QUIET_MS && !h.state.sessions[id]?.running && !this.disposed) {
      this.lockRecheck = setTimeout(() => void this.refreshBotStatus(id), LOCK_QUIET_MS - age + 500);
    }
    return status;
  }

  // ---------------------------------------------------------------- what a bot keeps between check-ins (`bot_state_set`)

  /** The open bot's saved working state (cursors, what it already reported), or undefined when it has none. */
  async getBotState(convId: string): Promise<Record<string, unknown> | undefined> {
    const raw = await readBotState(this.h.kv, convId).catch(() => undefined);
    let v: unknown;
    try {
      v = raw === undefined ? undefined : JSON.parse(raw);
    } catch {
      return undefined;
    }
    return v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length ? (v as Record<string, unknown>) : undefined;
  }

  /** Forget a bot's working state, so its next check-in starts fresh. Refused while the bot works (its run would write it back). */
  async clearBotState(convId: string): Promise<void> {
    if (this.h.state.sessions[convId]?.running) throw new Error("Wait for the bot to finish its run before clearing its state.");
    await this.h.store.withBotLock(convId, () => clearBotState(this.h.kv, convId), true);
  }

  // ---------------------------------------------------------------- responsibilities (Recipes routines)

  private hasAction(id: string): boolean {
    return this.h.state.actions.some((a) => a.id === id);
  }

  /** The open bot's responsibilities: Recipes routines that message it on a schedule. Quietly empty without Recipes. */
  async loadRoutines(convId: string | undefined = this.h.state.conv?.id) {
    const { h } = this;
    if (!convId || h.state.conv?.id !== convId || !h.state.conv.bot) return;
    const prev = h.state.routines?.convId === convId ? h.state.routines : undefined;
    h.set({ routines: { convId, list: prev?.list ?? [], available: prev?.available ?? false, loading: true, notice: prev?.notice, error: prev?.error } });
    let next: RoutinesState;
    try {
      const res = await h.mini.invoke("recipes.routine.list.v1", {});
      next = res.status === "ok" ? { convId, loading: false, available: true, list: routinesFor(res.output, convId) } : { convId, loading: false, available: false, list: [] };
    } catch {
      next = { convId, loading: false, available: false, list: [] }; // Recipes is not installed, or this is not inside Mini
    }
    if (h.state.conv?.id !== convId) return;
    const cur = h.state.routines;
    h.set({ routines: { ...next, notice: cur?.notice, error: cur?.error } });
  }

  /** Run a responsibility now: it sends its message to the bot as if its time had come. */
  async runRoutine(id: string) {
    await this.routineAction(id, "recipes.routine.run.v1", { id }, (out) => {
      const o = (out ?? {}) as { started?: boolean; skipped?: boolean; reason?: string };
      return o.skipped ? `Not started: ${o.reason ?? "it is already running"}.` : "Started. The bot reports here when it is done.";
    });
  }

  /** Pause or resume a responsibility. */
  async setRoutineEnabled(id: string, on: boolean) {
    // Recipes has pause and resume; a newer one may offer only a general update.
    const direct = on ? "recipes.routine.resume.v1" : "recipes.routine.pause.v1";
    const viaUpdate = !this.hasAction(direct) && this.hasAction("recipes.routine.update.v1");
    await this.routineAction(id, viaUpdate ? "recipes.routine.update.v1" : direct, viaUpdate ? { id, enabled: on } : { id }, () => (on ? "Resumed." : "Paused. It won't run until you resume it."));
  }

  private async routineAction(id: string, action: string, input: unknown, ok: (out: unknown) => string) {
    const { h } = this;
    const r = h.state.routines;
    if (!r || r.busy) return;
    h.set({ routines: { ...r, busy: id, notice: undefined, error: undefined } });
    let notice: string | undefined;
    let error: string | undefined;
    try {
      const res = await h.mini.invoke(action, input);
      if (res.status === "ok") notice = ok(res.output);
      else if (res.status === "pending") notice = "Waiting for your OK in Requests.";
      else error = res.error?.message ?? "Recipes did not allow that.";
    } catch (e) {
      error = errMessage(e);
    }
    const cur = h.state.routines;
    if (cur && cur.convId === r.convId) h.set({ routines: { ...cur, busy: undefined, notice, error } });
    await this.loadRoutines(r.convId);
  }

  /**
   * "Turn on schedule": make the suggested responsibility a Recipes routine that messages this bot (one click, no form).
   * Returns false (with the reason in words) when the suggestion is not a plain schedule or Recipes says no.
   */
  async turnOnSchedule(convId: string | undefined = this.h.state.conv?.id): Promise<boolean> {
    const { h } = this;
    const conv = h.state.conv;
    const sug = conv && conv.id === convId ? this.scheduleSuggestion(conv) : undefined;
    const r = h.state.routines;
    if (!conv || !sug || r?.busy) return false;
    const base = r?.convId === conv.id ? r : { convId: conv.id, loading: false, available: true, list: [] };
    if (!sug.args) {
      h.set({ routines: { ...base, notice: undefined, error: `“${sug.when}” isn't a schedule Mini can set up by itself. Use Customize… to pick the time.` } });
      return false;
    }
    h.set({ routines: { ...base, busy: "schedule", notice: undefined, error: undefined } });
    const input = { label: conv.title, conversationId: conv.id, prompt: sug.prompt, mode: conv.botMode ?? "ask", tzOffsetMinutes: -new Date().getTimezoneOffset(), ...sug.args };
    let notice: string | undefined;
    let error: string | undefined;
    try {
      const res = await h.mini.invoke("recipes.routine.create.v1", input);
      if (res.status === "ok") notice = `Schedule on: ${sug.when}. ${conv.title} checks in on its own while Mini is open.`;
      else if (res.status === "pending") notice = "Waiting for your OK in Requests to turn on the schedule.";
      else error = res.error?.message ?? "Recipes did not allow that.";
    } catch (e) {
      error = (e as { code?: string })?.code === "not_found" ? "Install Recipes to give this bot a schedule." : errMessage(e);
    }
    const cur = h.state.routines;
    if (cur?.convId === conv.id) h.set({ routines: { ...cur, busy: undefined, notice, error } });
    if (!error && h.state.botSuggestion?.convId === conv.id) h.set({ botSuggestion: undefined });
    await this.loadRoutines(conv.id);
    if (notice) toast(h, notice);
    return !error;
  }

  // ---------------------------------------------------------------- Save as recipe

  /**
   * Save a finished run as a recipe in Recipes (`recipes.save.v1`): its message, the apps it used and its mode. Saving the
   * same run again updates that recipe. Only when Recipes is not installed is it kept in the Agent's own list.
   */
  async saveRecipe(run: Run): Promise<SavedRecipe> {
    const { h } = this;
    const title = (run.title || run.prompt.slice(0, 60)).replace(/\s+/g, " ").trim().slice(0, 80) || "Saved task";
    const used = [...new Set(run.steps.filter((s) => s.kind === "tool" && s.status === "ok" && s.action && !s.virtual).map((s) => s.action!))];
    const usedApps = used.map((id) => h.state.actions.find((a) => a.id === id)?.appId).filter((a): a is string => !!a && a !== "dev.mini.agent");
    const recipe = { id: recipeIdFor(run.id, title), title, description: "Saved from Agent task", category: "mine", prompt: run.prompt.slice(0, 8000), apps: [...new Set(usedApps)], mode: run.mode, steps: [] };
    try {
      const res = await h.mini.invoke("recipes.save.v1", { recipe });
      if (res.status === "ok") {
        const out = ((res.output ?? {}) as { recipe?: { id?: unknown; title?: unknown } }).recipe;
        return { where: "recipes", title: typeof out?.title === "string" ? out.title : title, recipeId: typeof out?.id === "string" ? out.id : recipe.id };
      }
      if (res.status === "pending") return { where: "pending", title };
      if (res.error?.code !== "not_found") throw Object.assign(new Error(res.error?.message || "Recipes did not save it."), { code: res.error?.code });
    } catch (e) {
      if ((e as { code?: string })?.code !== "not_found") throw e;
    }
    // Recipes is not installed: the Agent keeps it in its own list.
    const local: Recipe = { id: `rcp_${Date.now().toString(36)}`, title: titleFrom(run.prompt), prompt: run.prompt, actions: used, fromRun: run.id, createdAt: Date.now(), mode: run.mode, model: run.model };
    await h.store.saveRecipe(local);
    return { where: "local", title: local.title, recipeId: local.id };
  }
}
