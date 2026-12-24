// Background AI in the Issues tab: the settings, the models, today's spend, the person's confirmation and a digest preview,
// and the two choices the person saves (the model, and the switch with its confirmation). Loaded on first use by the
// controller. Nothing here calls a model: the host has no `complete`
// (the one background question is controllerDiagnose.ts).
import { buildDigest, type DigestResult } from "../core/background-digest";
import { BG_CONSENT_KEY, confirmedModelOf } from "../core/background-gate";
import { eligibleBackgroundModels, resolveBackground } from "../core/background-model";
import { readSpendToday } from "../core/background-spend";
import { THRESHOLDS } from "../core/run-health";
import { readSettings } from "../core/settings";
import { TERMINAL, type AgentStore } from "../core/store";
import type { KvStore } from "../core/types";
import { modelView } from "./backgroundWords";
import type { BackgroundPreview, BackgroundViewState, UiState } from "./uiState";

export interface BackgroundHost {
  readonly mini: { settings?: Record<string, unknown>; updateSettings?: (patch: Record<string, unknown>) => Promise<unknown> };
  readonly store: AgentStore;
  readonly kv: KvStore;
  getState(): UiState;
  set(patch: Partial<UiState>): void;
  isDisposed(): boolean;
  now?(): number;
}

const empty = (): BackgroundViewState => ({ loading: true, on: false, capUsd: THRESHOLDS.bgDailyBudgetUsd, options: [] });

export class BackgroundActions {
  private seq = 0;
  private previewSeq = 0;
  constructor(private readonly h: BackgroundHost) {}

  private now(): number { return this.h.now?.() ?? Date.now(); }
  private disposed(): boolean { try { return this.h.isDisposed(); } catch { return true; } }
  private patch(p: Partial<BackgroundViewState>): void {
    try { this.h.set({ background: { ...(this.h.getState().background ?? empty()), ...p } }); } catch { /* the view keeps what it shows */ }
  }

  /** Reads the settings, the models and today's spend; a preview already shown is kept. Never throws. */
  async load(): Promise<void> {
    const seq = ++this.seq;
    try {
      if (this.disposed()) return;
      const s = readSettings(this.h.mini.settings);
      const st = this.h.getState();
      const input = { models: st.models, ...(st.modelProviders ? { providers: st.modelProviders } : {}), modelPrices: s.modelPrices };
      const options = eligibleBackgroundModels(input).map(modelView);
      const r = s.backgroundModel ? resolveBackground({ ...input, setting: s.backgroundModel }) : undefined;
      const spend = await readSpendToday(this.h.kv, this.now()); // the day is the device's own: the ledger reads it, the view cannot pass one
      const confirmed = confirmedModelOf(await this.h.kv.get<unknown>(BG_CONSENT_KEY).catch(() => undefined));
      if (seq !== this.seq || this.disposed()) return; // a newer load wins; a closed view is left alone
      const preview = this.h.getState().background?.preview;
      this.h.set({
        background: {
          loading: false,
          on: s.runHealth && s.backgroundAi && r?.kind === "model" && confirmed === r.model.key,
          capUsd: s.backgroundDailyBudgetUsd,
          ...(spend ? { usedUsd: spend.usedUsd } : {}),
          ...(r?.kind === "model" ? { chosen: modelView(r.model) } : {}),
          ...(r?.kind === "none" ? { chosenProblem: r.reason } : {}),
          options,
          ...(preview ? { preview } : {}),
        },
      });
    } catch { /* the view keeps what it shows */ }
  }

  /** The person accepted a model. Saves it; never turns the switch on. */
  choose(key: string): Promise<boolean> { return this.save({ backgroundModel: key }); }

  /**
   * On needs a stored model that resolves (Mini never picks one for the person); off always works. `seen` is the model the
   * screen showed with its price: when another one is stored by now, nothing is agreed to.
   */
  async setOn(on: boolean, seen?: string): Promise<"on" | "off" | "needs_model" | "failed"> {
    if (on) {
      await this.load();
      const chosen = this.h.getState().background?.chosen;
      if (chosen === undefined || (seen !== undefined && chosen.key !== seen)) return "needs_model";
      // The person has just seen this model with its price (the consent step): the gate lets a call go only for the model confirmed here.
      try { await this.h.kv.set(BG_CONSENT_KEY, { v: 1, model: chosen.key }); } catch { this.patch({ failed: "save" }); return "failed"; }
    }
    return (await this.save({ backgroundAi: on })) ? (on ? "on" : "off") : "failed";
  }

  private async save(patch: Record<string, unknown>): Promise<boolean> {
    try {
      if (typeof this.h.mini.updateSettings !== "function") throw new Error("settings cannot be saved here");
      await this.h.mini.updateSettings(patch);
    } catch {
      this.patch({ failed: "save" });
      return false;
    }
    await this.load(); // reads the saved settings back; a fresh state has no `failed`
    return true;
  }

  /** The digest a later call would send for the newest buildable run among the `THRESHOLDS.bgPreviewRuns` newest finished top-level runs. No model is called. */
  async previewDigest(): Promise<void> {
    const seq = ++this.previewSeq;
    const show = (preview: BackgroundPreview): void => { if (seq === this.previewSeq && !this.disposed()) this.patch({ preview }); };
    try {
      const runs = (await this.h.store.listRuns())
        .filter((r) => !r.parentRunId && !r.dryRun && TERMINAL.has(r.status))
        .sort((a, b) => b.startedAt - a.startedAt)
        .slice(0, THRESHOLDS.bgPreviewRuns);
      let first: DigestResult | undefined;
      for (const sum of runs) {
        const run = await this.h.store.getRun(sum.id);
        if (!run) continue;
        const d = buildDigest({ run, conversation: await this.h.store.getConversation(run.conversationId) });
        if (d.ok) return show({ state: "ready", text: d.text, approxTokens: d.approxTokens, dropped: d.dropped });
        first ??= d;
      }
      show({ state: "none", reason: first && !first.ok ? first.reason : "no_run" });
    } catch { show({ state: "failed" }); }
  }
}
