import { callUsd, type BackgroundModel, type CallKind, type NoModelReason } from "../core/background-model";
import type { DigestDropped } from "../core/background-digest";

/** The words for background AI: the spend line, the switch, the model's price and the digest preview. Pure: no storage, no model. */

/** USD in words: "$0", "less than $0.001", "$0.004" under a cent, "$0.25". */
export function money(usd: number): string {
  if (!(usd > 0)) return "$0";
  if (usd < 0.001) return "less than $0.001";
  return usd < 0.01 ? `$${usd.toFixed(3)}` : `$${usd.toFixed(2)}`;
}

export function spendLine(used: number | undefined, cap: number): string {
  if (!(cap > 0)) return "Background AI today: off (the daily limit is $0)";
  if (used === undefined) return "Background AI today: could not read the spend";
  return `Background AI today: ${money(used)} of ${money(cap)}`;
}

export const costPhrase = (usd: number): string => (usd <= 0 ? "$0" : usd < 0.001 ? "under $0.001" : `about ${money(usd)}`);

export const spendButtonLabel = (m: Pick<BackgroundModel, "model" | "name" | "input" | "output">, kind: CallKind): string =>
  `Uses ${m.name ?? m.model} · ${costPhrase(callUsd(m, kind))}`;

/** A model as the picker shows it. */
export interface BackgroundModelView {
  key: string;
  label: string;
  rates: string;
  /** The most one question ("What went wrong?") costs: the only call Mini makes with it today. */
  call: string;
  free: boolean;
}

const rate = (n: number): string => `$${Number(n.toFixed(4))}`;

export function modelView(m: BackgroundModel): BackgroundModelView {
  const call = callUsd(m, "diagnose");
  return {
    key: m.key,
    label: m.provider ? `${m.provider} · ${m.name ?? m.model}` : (m.name ?? m.model),
    rates: m.free ? "free: runs on this device" : `${rate(m.input)} in / ${rate(m.output)} out per million tokens`,
    call: call <= 0 ? "$0 a question" : `${costPhrase(call)} a question`,
    free: m.free,
  };
}

export const noModelWords: Record<NoModelReason | "not_chosen", string> = {
  explicit_not_found: "The model you chose is not available right now.",
  explicit_local_agent: "A local agent cannot be used for background reading.",
  explicit_unpriced: "The model you chose has no known price, so Mini will not use it. Add its price under Model prices, or choose another.",
  explicit_over_ceiling: "The model you chose costs more than Mini allows for background reading.",
  explicit_small_context: "The model you chose has too small a context window.",
  explicit_ambiguous: "More than one provider offers a model with that name. Type it as provider::model.",
  none_known: "No model with a known low price is set up.",
  not_chosen: "No model is chosen yet.",
};

export const SWITCH_TITLE = "Let Mini read finished runs with a cheaper model";
export const SWITCH_NOTE = "Mini uses it only when you press What went wrong? on a run. Nothing is read or sent on its own. A bot you start has its own terms, and shares this daily limit.";

export const consentText = (v: BackgroundModelView, capUsd: number): string =>
  `Mini would use ${v.label} at ${v.call}, and spend at most ${money(capUsd)} a day. It is used only when you press What went wrong? on a run. Turning it on sends nothing.`;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

export function dropText(d: DigestDropped): string {
  const parts = [
    d.instructionLike > 0 ? plural(d.instructionLike, "instruction-like sentence", "instruction-like sentences") : "",
    d.copiedFromTools > 0 ? `${plural(d.copiedFromTools, "sentence", "sentences")} copied from a tool result` : "",
    d.secrets > 0 ? plural(d.secrets, "credential", "credentials") : "",
  ].filter(Boolean);
  return parts.length ? `Left out: ${parts.join(", ")}.` : "Nothing needed leaving out.";
}

export const previewNoneWords = {
  no_run: "There is no finished run to preview yet.",
  not_shareable: "This run happened in a private tab or a Room, so Mini will not read it in the background.",
  not_finished: "This run has not finished yet.",
  not_eligible: "This kind of run is never read in the background.",
} as const;

export const PREVIEW_INTRO = "This is the digest of this run that Mini would send. Nothing is sent now.";
export const SETTINGS_PAGE_NOTE =
  "Turn it on, choose the model and preview a digest in the Issues tab of the Agent. The model and the daily limit are also among this app's settings.";
