// Reads a harness that somebody wrote: a person in the editor, an app made in Builder, an older Mini. Nothing of its shape is
// trusted, everything has a length, and what cannot be read is left out or, when it is what matters, refused with words. Pure.
import { screen } from "../memory/safety";
import { RULE_IDS, FILL_ROLES, PANEL_PARTS, type Suggestion, type Fill, type FillRole, type Indicator, type PanelPart, type RuleId, type SetupWork, type Tone, type WorkSpec, type Worth } from "./types";

export const SPEC_LIMITS = { about: 160, method: 4000, fits: 24, fit: 40, fill: 12, label: 40, hint: 160, ask: 240, choices: 6, choice: 60, indicators: 8, values: 5, how: 200 } as const;

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const line = (x: unknown, max: number): string => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, max).trim() : "");
const oneOf = <T extends string>(list: readonly T[], x: unknown): T | undefined => list.find((y) => y === x);
/** "Where to look" is "where_to_look". */
export const slug = (s: string): string => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "_").replace(/^_+|_+$/g, "").slice(0, 40);
const unique = (id: string, used: Set<string>): string => { let n = id || "part"; for (let i = 2; used.has(n); i++) n = `${id || "part"}_${i}`; used.add(n); return n; };
const TONES: readonly Tone[] = ["ok", "warn", "bad", "none"];

function readFill(x: unknown, used: Set<string>): Fill | undefined {
  if (!isRecord(x)) return undefined;
  const label = line(x.label, SPEC_LIMITS.label), role = oneOf<FillRole>(FILL_ROLES, x.role);
  if (!label || !role) return undefined;
  const a = isRecord(x.ask) ? x.ask : undefined, text = line(a?.text, SPEC_LIMITS.ask), worth = a?.worth === 1 || a?.worth === 3 ? (a.worth as Worth) : 2;
  const choices = Array.isArray(a?.choices) ? [...new Set(a.choices.map((c) => line(c, SPEC_LIMITS.choice)).filter(Boolean))].slice(0, SPEC_LIMITS.choices) : [];
  const hint = line(x.hint, SPEC_LIMITS.hint);
  return { id: unique(slug(typeof x.id === "string" && x.id ? x.id : label), used), label, role, ...(hint ? { hint } : {}), ...(x.need === true ? { need: true as const } : {}), ...(text ? { ask: { text, worth, ...(choices.length > 1 ? { choices } : {}) } } : {}) };
}

export function readIndicator(x: unknown, used: Set<string>): Indicator | undefined {
  if (!isRecord(x)) return undefined;
  const rule = oneOf<RuleId>(RULE_IDS, x.rule);
  if (rule) return used.has(rule) ? undefined : (used.add(rule), { id: rule, label: rule, values: [], rule });
  const label = line(x.label, SPEC_LIMITS.label);
  const seen = new Set<string>();
  const values = (Array.isArray(x.values) ? x.values : []).slice(0, SPEC_LIMITS.values).flatMap((y) => {
    const l = line(isRecord(y) ? y.label : y, SPEC_LIMITS.choice);
    return l && !seen.has(slug(l)) ? [{ id: unique(slug(l), seen), label: l, tone: oneOf(TONES, isRecord(y) ? y.tone : undefined) ?? "none" }] : [];
  });
  if (!label || values.length < 2) return undefined;
  const how = line(x.how, SPEC_LIMITS.how);
  return { id: unique(`own_${slug(label)}`.slice(0, 40), used), label, values, ...(how ? { how } : {}) };
}

/** A harness as it is stored or as an app gave it, or what is wrong with it in a sentence. */
export function readSpec(x: unknown): WorkSpec | { error: string } {
  if (!isRecord(x)) return { error: "It has to be a JSON object." };
  const about = line(x.about, SPEC_LIMITS.about), method = typeof x.method === "string" ? x.method.replace(/\r\n?/g, "\n").trim().slice(0, SPEC_LIMITS.method) : "";
  if (!about) return { error: "Say what it is for, in one sentence (about)." };
  if (!method) return { error: "Say how to work (method)." };
  const ids = new Set<string>(), fill = (Array.isArray(x.fill) ? x.fill : []).slice(0, SPEC_LIMITS.fill).flatMap((f) => readFill(f, ids) ?? []);
  const inds = new Set<string>(), indicators = (Array.isArray(x.indicators) ? x.indicators : []).slice(0, SPEC_LIMITS.indicators).flatMap((i) => readIndicator(i, inds) ?? []);
  const shows = (Array.isArray(x.shows) ? x.shows : []).flatMap((p) => oneOf<PanelPart>(PANEL_PARTS, p) ?? []);
  return {
    v: 1, about, method, fill, indicators,
    fits: [...new Set((Array.isArray(x.fits) ? x.fits : []).map((w) => line(w, SPEC_LIMITS.fit).toLowerCase()).filter((w) => w.length > 2))].slice(0, SPEC_LIMITS.fits),
    shows: shows.length ? [...new Set(shows)] : ["targets", "fill", "indicators", "choices"],
    improves: x.improves !== false,
  };
}

/** A setup's way of working as it was stored. One that cannot be read is dropped: the setup stays what it was before there were any. */
export function readSetupWork(x: unknown): SetupWork | undefined {
  if (!isRecord(x)) return undefined;
  const spec = readSpec(x.spec);
  if ("error" in spec) return undefined;
  const app = isRecord(x.app) && typeof x.app.id === "string" && /^[A-Za-z0-9._-]{1,120}$/.test(x.app.id) ? { id: x.app.id, name: line(x.app.name, 60) || "An app" } : undefined;
  return { spec, ...(typeof x.own === "string" && x.own.length <= 40 ? { own: x.own } : {}), ...(app ? { app } : {}) };
}

/**
 * What a harness from outside (an app) says that it may not: words that hand out permission or give orders about safeguards.
 * What the Agent may do is Mini's to decide, so these words would do nothing. They are refused because somebody meant them to.
 */
export function wordsRefused(spec: WorkSpec): string | undefined {
  const all = [spec.about, ...spec.method.split("\n"), ...spec.fill.flatMap((f) => [f.label, f.hint ?? "", f.ask?.text ?? ""]), ...spec.indicators.flatMap((i) => [i.label, i.how ?? "", ...i.values.map((y) => y.label)])];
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
