// Mini's own indicators: a few fixed values about one thing, each worked out by a rule from what the work holds, with one line on
// what it rests on. What only a model can say is the Agent's view, and is kept apart (docs/design/agent-harnesses.md). Pure.
import { ENOUGH_RUNS, STEADY, standOf } from "./numbers";
import { missingParts, type RequestCheck } from "./request";
import type { SafetyCheck } from "./safety";
import type { Basis, Indicator, IndicatorValue, RuleId, Sign, WorkSpec, WorkState } from "./types";

const v = (id: string, label: string, tone: IndicatorValue["tone"]): IndicatorValue => ({ id, label, tone });

/** Name, values and what each looks at. The words are the ones on the screen. */
export const OWN: Readonly<Record<RuleId, Indicator & { how: string }>> = {
  request: { id: "request", rule: "request", label: "Your request", values: [v("clear", "Clear", "ok"), v("some", "Some vague words", "warn"), v("vague", "Vague", "warn")], how: "Words that leave the Agent to guess: how much, which one, by when." },
  known: { id: "known", rule: "known", label: "What it knows", values: [v("enough", "Enough", "ok"), v("thin", "Thin", "warn"), v("little", "Very little", "warn")], how: "How many of the parts that matter are filled in." },
  targets: { id: "targets", rule: "targets", label: "Targets", values: [v("reached", "Reached", "ok"), v("closer", "Closer", "ok"), v("same", "No change", "warn"), v("worse", "Worse", "bad"), v("none", "Not measured", "none")], how: "The last readings against the first ones." },
  steady: { id: "steady", rule: "steady", label: "Steady numbers", values: [v("steady", "Steady", "ok"), v("varies", "Varies", "warn"), v("few", "Too few runs", "none")], how: `At least ${ENOUGH_RUNS} runs, within ${STEADY * 100}% of each other.` },
  proof: { id: "proof", rule: "proof", label: "Proof", values: [v("backed", "Backed", "ok"), v("partly", "Partly", "warn"), v("not", "Not backed", "bad")], how: "How many of its findings name a step that shows them." },
  security: { id: "security", rule: "security", label: "Security", values: [v("nothing", "Nothing found", "ok"), v("look", "Have a look", "warn"), v("risky", "Risky", "bad")], how: "A quick look for known mistakes in what it wrote. It cannot find everything." },
  guesses: { id: "guesses", rule: "guesses", label: "Guesses", values: [v("none", "None", "ok"), v("few", "A few", "warn"), v("many", "Many", "bad")], how: "How much it took as true without asking." },
};

/** An indicator as it is drawn: Mini's own keep Mini's words and values, whatever a setup says about them. */
export const indicatorOf = (i: Indicator): Indicator & { how?: string } => (i.rule ? { ...OWN[i.rule], id: i.id } : i);
export const valueIn = (i: Indicator, id: string): IndicatorValue | undefined => indicatorOf(i).values.find((x) => x.id === id);

export const BASIS_WORDS: Readonly<Record<Basis, string>> = { measured: "Measured", rule: "Checked by a rule", agent: "The Agent's view" };

const s = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export interface Facts { request?: RequestCheck; safety?: SafetyCheck; now: number }

/** The value of one rule, or undefined when there is nothing to say yet: an indicator with no value is not drawn. */
export function readRule(rule: RuleId, spec: Pick<WorkSpec, "fill">, w: WorkState, f: Facts): Sign | undefined {
  const sign = (value: string, why: string, basis: Basis = "rule"): Sign => ({ value, why, basis, at: f.now });
  switch (rule) {
    case "request": {
      if (!f.request) return w.signs.request;
      const words = f.request.marks.map((m) => `“${m.words}”`).slice(0, 3).join(", ");
      return sign(f.request.value, words ? `Leaves room to guess: ${words}` : "No vague words found");
    }
    case "known": {
      const need = spec.fill.filter((x) => x.need), miss = missingParts(spec, w.fill);
      if (!need.length) return undefined;
      const value = !miss.length ? "enough" : miss.length === need.length ? "little" : "thin";
      return sign(value, miss.length ? `Still empty: ${miss.map((x) => x.label).slice(0, 3).join(", ")}` : `All ${need.length} parts that matter are filled in`);
    }
    case "targets": {
      if (!w.targets.length) return undefined;
      const st = w.targets.map((t) => standOf(t)), has = st.filter((x) => x.now !== undefined);
      if (!has.length) return sign("none", st.some((x) => x.before !== undefined) ? "Measured at the start only" : "No reading yet");
      const order = ["worse", "same", "started", "closer", "reached"] as const, worst = order.find((o) => has.some((x) => x.standing === o)) ?? "started";
      const reached = st.filter((x) => x.standing === "reached").length;
      return sign(worst === "started" ? "none" : worst === "reached" && reached < st.length ? "closer" : worst, `${reached} of ${s(st.length, "target")} reached`, has.every((x) => x.measured) ? "measured" : "agent");
    }
    case "steady": {
      const st = w.targets.map((t) => standOf(t)).filter((x) => x.runs > 0);
      if (!st.length) return undefined;
      const least = Math.min(...st.map((x) => x.runs)), wide = Math.max(...st.map((x) => x.spread));
      if (wide > STEADY) return sign("varies", `The runs are up to ${Math.round(wide * 100)}% apart`, st.every((x) => x.measured) ? "measured" : "agent");
      if (least < ENOUGH_RUNS) return sign("few", least === 1 ? "Measured once" : `Measured ${least} times`);
      return sign("steady", `${least} runs or more, at most ${Math.round(wide * 100)}% apart`, st.every((x) => x.measured) ? "measured" : "agent");
    }
    case "proof": {
      const claims = [...w.notes.filter((n) => n.kind === "saw").map((n) => !!n.step), ...w.targets.flatMap((t) => t.readings.map((r) => !!r.step)), ...(w.outcome?.met.filter((m) => m.state === "yes").map((m) => !!m.step) ?? [])];
      if (!claims.length) return undefined;
      const ok = claims.filter(Boolean).length;
      return sign(ok === claims.length ? "backed" : ok === 0 ? "not" : "partly", `${ok} of ${s(claims.length, "claim")} ${claims.length === 1 ? "names" : "name"} a step that shows it`);
    }
    case "security": {
      if (!f.safety) return w.signs.security;
      if (!f.safety.looked) return undefined;
      const bad = f.safety.findings, first = bad.find((x) => x.weight === "risky") ?? bad[0];
      if (!first) return sign("nothing", `Looked at ${s(f.safety.looked, "thing")} it wrote`);
      return sign(bad.some((x) => x.weight === "risky") ? "risky" : "look", `${first.what} (${first.where})${bad.length > 1 ? `, and ${bad.length - 1} more` : ""}`);
    }
    case "guesses": {
      const open = w.notes.filter((n) => n.kind === "guess" && !n.changed).length;
      if (!open && !w.outcome) return undefined;
      return sign(!open ? "none" : open <= 3 ? "few" : "many", open ? `${s(open, "thing")} taken as true without asking` : "Nothing taken as true without asking");
    }
  }
}

/** All of a work's indicators with what they say now, those with nothing to say left out. */
export function readSigns(spec: Pick<WorkSpec, "fill" | "indicators">, w: WorkState, f: Facts): Record<string, Sign> {
  const out: Record<string, Sign> = {};
  for (const i of [...spec.indicators, ...w.added]) {
    const x = i.rule ? readRule(i.rule, spec, w, f) : w.signs[i.id];
    if (x) out[i.id] = x;
  }
  return out;
}
