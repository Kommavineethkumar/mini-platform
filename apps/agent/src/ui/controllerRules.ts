// The person's own rules in the view (core/person-rules.ts): write, change, pause and remove one. This is the only place a rule
// is written, and only on a press: no action of the agent's leads here.
import { changeRules, loadRules, loadUses, RULES_KEY, ruleText, type PersonRule, type RuleCheck, type RuleStores, type RuleUse } from "../core/person-rules";
import { ruleIn } from "../core/person-rule-cue";
import type { UiState } from "./uiState";

export interface RulesHost {
  readonly stores: RuleStores;
  set(patch: Partial<UiState>): void;
  isDisposed(): boolean;
  newId(): string;
  now(): number;
}

export interface RulesRead { rules: PersonRule[]; uses: Record<string, RuleUse> }

export class RuleActions {
  constructor(private readonly host: RulesHost) {}

  /** Opens the sheet, with words already in the box when they come from a message or a note. */
  open(text?: string): void { this.host.set({ hooksOpen: true, ...(text ? { ruleDraft: ruleText(ruleIn(text)) } : {}) }); }

  /** Throws when the stored rules cannot be read. How often each was used is only a note, so it is left out then. */
  async read(): Promise<RulesRead> {
    const [rules, uses] = await Promise.all([loadRules(this.host.stores), loadUses(this.host.stores).catch(() => ({}))]);
    return { rules, uses };
  }

  /** Whether these words are a rule already, so that nobody is offered it twice. */
  async has(text: string): Promise<boolean> {
    const same = (t: string) => ruleText(ruleIn(t)).toLowerCase().replace(/[.!]+$/, "");
    return (await loadRules(this.host.stores)).some((r) => same(r.text) === same(text));
  }

  async save(r: { id?: string; text: string; check?: RuleCheck }): Promise<PersonRule[]> {
    const text = ruleText(r.text);
    if (!text) throw new Error("Write the rule first.");
    const next = { text, ...(r.check ? { check: r.check } : {}) };
    return changeRules(this.host.stores, (rules) => (r.id && rules.some((x) => x.id === r.id)
      ? rules.map((x) => (x.id === r.id ? { id: x.id, on: x.on, at: x.at, ...next } : x))
      : [...rules, { id: this.host.newId(), on: true, at: this.host.now(), ...next }]));
  }

  turn(id: string, on: boolean): Promise<PersonRule[]> { return changeRules(this.host.stores, (rules) => rules.map((r) => (r.id === id ? { ...r, on } : r))); }
  remove(id: string): Promise<PersonRule[]> { return changeRules(this.host.stores, (rules) => rules.filter((r) => r.id !== id)); }

  /** Takes a removal back, where it stood. */
  putBack(rule: PersonRule, at: number): Promise<PersonRule[]> {
    return changeRules(this.host.stores, (rules) => (rules.some((r) => r.id === rule.id) ? rules : [...rules.slice(0, at), rule, ...rules.slice(at)]));
  }

  /** For rules that cannot be read: starts again with none. */
  async startOver(): Promise<void> {
    const kv = this.host.stores.personStore ?? this.host.stores.store;
    await kv.set(RULES_KEY, { v: 1, rules: [] }, { aboutMe: true });
  }
}
