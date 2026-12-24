// "Check this change" in Bot Studio: what one tab's check holds and does (core/bot-check.ts runs it, ChangeCheck.tsx draws it).
// It lives as long as the tab does and is stored nowhere. It never saves: the edit is worked out on a copy of the bot, and Save
// stays the person's own press.
import {
  type CheckInput, estimateBotCheck, type LeftOut, type NoBotCheck, planBotCheck, refuseOutside, runBotSide, type SideSetup,
} from "../../core/bot-check";
import { type CheckSide, type CheckVerdict, verdictOf } from "../../core/check-side";
import type { PriceTable } from "../../core/pricing";
import type { AgentPlatform, Conversation, Run } from "../../core/types";
import { rewindTo } from "../rewind";
import { errText } from "./actions";

export interface ChangeCheckRow extends Pick<CheckInput, "id" | "label" | "at" | "given"> {
  now?: CheckSide;
  next?: CheckSide;
  verdict?: CheckVerdict;
  /** Why it was not run. */
  skipped?: string;
}

/** What pressing the button would run, worked out without calling a model. */
export interface ChangeCheckPlan {
  /** What the tab was showing when this was worked out: the bot and the edits on it (`ChangeCheckEdit.key`). */
  key: string;
  rows: ChangeCheckRow[];
  /** How many of them run, on each side. */
  count: number;
  from?: "runs" | "cases";
  cost?: { usd: number; estimated: boolean };
  /** Why nothing can be run, in words. */
  refused?: string;
}

export interface ChangeCheckResult { key: string; at: number; rows: ChangeCheckRow[]; done: number; total: number; stopped?: boolean }

export interface ChangeCheckState { plan?: ChangeCheckPlan; result?: ChangeCheckResult; checking: boolean; error?: string }

/** The person's unsaved edit: a name for what it is now, and the bot as saving it would leave it. */
export interface ChangeCheckEdit { key: string; apply(bot: Conversation): Conversation }

export interface ChangeCheckHost {
  readonly platform: AgentPlatform;
  getConversation(id: string): Promise<Conversation | undefined>;
  getRun(id: string): Promise<Run | undefined>;
  setup(bot: Conversation): SideSetup;
  prices(): PriceTable;
}

export const LEFT_OUT: Record<LeftOut, string> = {
  filtered: "Not run. With your change its trigger no longer takes this, so the bot would do nothing.",
  disabled: "Not run. With your change its trigger is off, so the bot would do nothing.",
  not_found: "Not run. With your change its trigger is gone, so the bot would do nothing.",
  only_edited: "Not run. The saved bot no longer takes this, so there is no answer to compare with.",
};

export const NO_BOT_CHECK: Record<NoBotCheck, string> = {
  no_inputs: "Mini has nothing this bot was given before to try again. Run a test on the Test tab and save it as a test case, and it can be used here.",
  not_touched: "Your change makes no difference to anything this bot was given lately, so there is nothing to compare.",
  nothing_changed: "Your change makes no difference to how this bot answers, so there is nothing to compare.",
};

export class ChangeCheck {
  state: ChangeCheckState = { checking: false };
  private abort?: AbortController;
  private seq = 0;
  /** The two bots and the inputs the plan on screen was made from. */
  private ready?: { saved: Conversation; edited: Conversation; inputs: CheckInput[]; runs: Record<string, Run | undefined> };

  constructor(private readonly h: ChangeCheckHost, private readonly botId: string, private readonly changed: () => void) {}

  private patch(p: Partial<ChangeCheckState>): void {
    this.state = { ...this.state, ...p };
    this.changed();
  }

  /** Work out what a check of this edit would run and cost. A result already there stays, and is out of date if the edit is another. */
  async plan(edit: ChangeCheckEdit): Promise<void> {
    if (this.state.checking) return;
    const seq = ++this.seq;
    this.ready = undefined;
    this.patch({ plan: undefined, error: undefined });
    try {
      const saved = await this.h.getConversation(this.botId);
      if (!saved?.bot) throw new Error("This bot no longer exists.");
      const edited = edit.apply(saved);
      const sides = [this.h.setup(saved), this.h.setup(edited)];
      const outside = await refuseOutside(this.h.platform, sides).then(() => undefined, errText);
      const found = await planBotCheck(this.h.platform.store, saved, edited, (id) => this.h.getRun(id));
      const refused = outside ?? (found.ok ? undefined : NO_BOT_CHECK[found.reason]);
      const inputs = found.ok ? found.inputs : [];
      const runs = refused ? {} : await this.runsAfter(saved, inputs);
      if (seq !== this.seq) return;
      const cost = estimateBotCheck(inputs, sides, this.h.prices());
      this.ready = refused ? undefined : { saved, edited, inputs, runs };
      this.patch({ plan: {
        key: edit.key, count: inputs.filter((i) => !i.leftOut).length, rows: refused ? [] : inputs.map(rowOf),
        ...(found.ok ? { from: found.from } : {}), ...(cost ? { cost } : {}), ...(refused ? { refused } : {}),
      } });
    } catch (e) {
      if (seq === this.seq) this.patch({ error: errText(e) });
    }
  }

  /** The run records needed to take the bot's chat back to before the earliest of these inputs (rewind.ts). */
  private async runsAfter(saved: Conversation, inputs: readonly CheckInput[]): Promise<Record<string, Run | undefined>> {
    const ids = new Set(inputs.filter((i) => !i.leftOut).map((i) => i.id));
    const from = saved.items.findIndex((i) => i.kind === "run" && ids.has(i.runId));
    const runs: Record<string, Run | undefined> = {};
    if (from >= 0) await Promise.all(saved.items.slice(from).map(async (i) => { if (i.kind === "run") runs[i.runId] = await this.h.getRun(i.runId).catch(() => undefined); }));
    return runs;
  }

  /** Run every input on the saved bot and the edited one, one after the other. Stop keeps the rows already done. */
  async check(): Promise<void> {
    const { ready, state: { plan } } = this;
    if (this.state.checking || !ready || !plan?.count) return;
    const seq = ++this.seq;
    const abort = new AbortController();
    this.abort = abort;
    const rows = plan.rows.map((r) => ({ ...r }));
    let result: ChangeCheckResult = { key: plan.key, at: Date.now(), rows, done: 0, total: plan.count * 2 };
    const show = (p: Partial<ChangeCheckResult>) => { result = { ...result, ...p }; if (seq === this.seq) this.patch({ result }); };
    this.patch({ checking: true, error: undefined, result });
    try {
      for (const [i, input] of ready.inputs.entries()) {
        if (abort.signal.aborted) break;
        if (input.leftOut) continue;
        const row = rows[i];
        if (!row) continue;
        // The chat as it stood before this input where that can be worked out: otherwise both sides read the real run's answer to it.
        const at = ready.saved.items.findIndex((x) => x.kind === "run" && x.runId === input.id);
        const asked = ready.saved.items[at - 1];
        const back = asked?.kind === "user" ? rewindTo(ready.saved, asked.id, ready.runs) : undefined;
        const then = back?.ok ? back.rewind.patch : {};
        const side = async (bot: Conversation, given: CheckInput["input"]) => {
          const out = await runBotSide(this.h.platform, { ...bot, ...then }, given, this.h.setup(bot), abort.signal);
          if (!abort.signal.aborted) show({ done: result.done + 1 });
          return out;
        };
        row.now = await side(ready.saved, input.input);
        show({ rows: [...rows] });
        row.next = await side(ready.edited, input.next);
        row.verdict = verdictOf(row.now, row.next);
        show({ rows: [...rows] });
      }
    } catch (e) {
      if (!abort.signal.aborted && seq === this.seq) this.patch({ error: `The check could not finish: ${errText(e)}` });
    }
    if (seq !== this.seq) return;
    show({ rows: [...rows], stopped: abort.signal.aborted });
    this.patch({ checking: false });
  }

  /** Stop the check. What finished stays on screen. */
  stop(): void { this.abort?.abort(); }
  /** The tab is going: nothing may report back to it. */
  dispose(): void { this.seq++; this.stop(); }
}

const rowOf = (i: CheckInput): ChangeCheckRow => ({
  id: i.id, ...(i.label ? { label: i.label } : {}), ...(i.at !== undefined ? { at: i.at } : {}), ...(i.given ? { given: i.given } : {}), ...(i.leftOut ? { skipped: LEFT_OUT[i.leftOut] } : {}),
});
