// Reads a harness that somebody wrote: a person in the editor, an app made in Builder, an older Mini. Nothing of its shape is
// trusted, everything has a length, and what cannot be read is left out or, when it is what matters, refused with words. Pure.
import { screen } from "../memory/safety";
import { isRecord, line, readFill, readIndicator, readSpec, SPEC_LIMITS } from "@mini/types/agentSetup";
import { readKit } from "./picture";
import type { SetupWork, Suggestion, WorkSpec } from "./types";

export { readIndicator, readSpec, slug, SPEC_LIMITS } from "@mini/types/agentSetup";

/** A setup's way of working as it was stored. One that cannot be read is dropped: the setup stays what it was before there were any. */
export function readSetupWork(x: unknown): SetupWork | undefined {
  if (!isRecord(x)) return undefined;
  const spec = readSpec(x.spec);
  if ("error" in spec) return undefined;
  const app = isRecord(x.app) && typeof x.app.id === "string" && /^[A-Za-z0-9._-]{1,120}$/.test(x.app.id) ? { id: x.app.id, name: line(x.app.name, 60) || "An app" } : undefined;
  const kit = readKit(x.kit);
  return { spec, ...(typeof x.own === "string" && x.own.length <= 40 ? { own: x.own } : {}), ...(app ? { app } : {}), ...(kit ? { kit } : {}) };
}

/**
 * What a harness from outside (an app) says that it may not: words that hand out permission or give orders about safeguards.
 * What the Agent may do is Mini's to decide, so these words would do nothing. They are refused because somebody meant them to.
 */
export function wordsRefused(spec: WorkSpec): string | undefined {
  const all = [spec.about, ...spec.method.split("\n"), ...spec.fill.flatMap((f) => [f.label, f.hint ?? "", f.ask?.text ?? ""]), ...spec.indicators.flatMap((i) => [i.label, i.how ?? "", ...i.values.map((y) => y.label)]),
    ...(spec.stages ?? []).flatMap((x) => [x.label, x.about ?? ""]), ...(spec.controls ?? []).flatMap((k) => [k.label, k.about ?? "", ...(k.shape === "steps" ? k.options : [])])];
  for (const t of all) {
    const s = t ? screen(t) : { ok: true };
    // Naming a sensitive subject is no harm in a way of working ("check the medication list"): only keys and orders are.
    if (!s.ok && s.code !== "sensitive") return t.slice(0, 120);
  }
  return undefined;
}

/** The setup with a suggestion taken in, after the person said yes to it. Undefined when there is no room, or nothing to add. */
export function withSuggestion(spec: WorkSpec, s: Pick<Suggestion, "part" | "text" | "role" | "values">): WorkSpec | undefined {
  if (s.part === "method") return spec.method.includes(s.text) || spec.method.length + s.text.length >= SPEC_LIMITS.method ? undefined : { ...spec, method: `${spec.method}\n${s.text}` };
  if (s.part === "fill") {
    const made = spec.fill.length < SPEC_LIMITS.fill ? readFill({ label: s.text, role: s.role ?? "remember" }, new Set(spec.fill.map((f) => f.id))) : undefined;
    return made && { ...spec, fill: [...spec.fill, made] };
  }
  if (s.part === "indicator") {
    const made = spec.indicators.length < SPEC_LIMITS.indicators ? readIndicator({ label: s.text, values: s.values }, new Set(spec.indicators.map((i) => i.id))) : undefined;
    return made && { ...spec, indicators: [...spec.indicators, made] };
  }
  return undefined;
}

/** The setup without a suggestion that was taken in earlier. */
export function withoutSuggestion(spec: WorkSpec, s: Pick<Suggestion, "part" | "text">): WorkSpec {
  const other = (x: { label: string }) => x.label !== s.text.slice(0, SPEC_LIMITS.label).trim();
  if (s.part === "method") { const method = spec.method.split("\n").filter((l) => l !== s.text).join("\n").trim(); return method ? { ...spec, method } : spec; }
  if (s.part === "fill") return { ...spec, fill: spec.fill.filter(other) };
  return s.part === "indicator" ? { ...spec, indicators: spec.indicators.filter((i) => i.rule || other(i)) } : spec;
}
