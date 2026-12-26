// The highlights in use, ready to be looked for: compiled once, one list for each profile, and a watch on what each costs. Patterns that
// could freeze Terminal were refused before they got here (pattern.ts); a rule that is still slow is switched off, and the person is told.
import { compile, hits, spansOf, type Matcher, type Rule, type Span } from "./model";

/** One line may take this long once, by accident; the second time the rule is off. */
export const SLOW_LINE_MS = 80;
/** All of a rule's work in `WINDOW_MS` may take this long. */
export const SLOW_ALL_MS = 500;
const WINDOW_MS = 5000;

export class Engine {
  private matchers: readonly Matcher[] = [];
  private lists = new Map<string, { all: readonly Matcher[]; tell: readonly Matcher[] }>();
  private spent = new Map<string, { from: number; ms: number; late: number }>();
  /** The rules that were too slow, as they were then: one that is changed is tried again. */
  private readonly slow = new Map<string, string>();
  /** Goes up with every change, so that what was drawn is drawn again. */
  version = 0;

  constructor(private readonly tooSlow: (rule: Rule) => void, private readonly clock: () => number = () => performance.now()) {}

  set(rules: readonly Rule[]): void {
    for (const [id, was] of this.slow) { const r = rules.find((x) => x.id === id); if (!r || key(r) !== was) this.slow.delete(id); }
    this.matchers = rules.flatMap((r) => { if (!r.on || this.slow.has(r.id)) return []; const c = compile(r); return c.ok ? [c.matcher] : []; });
    this.lists.clear(); this.spent.clear();
    this.version++;
  }
  isSlow(id: string): boolean { return this.slow.has(id); }

  /** What to look for in a terminal of this profile, and which of it to tell about. */
  for(profile: string): { all: readonly Matcher[]; tell: readonly Matcher[] } {
    let l = this.lists.get(profile);
    if (!l) {
      const all = this.matchers.filter((m) => !m.rule.profiles.length || m.rule.profiles.includes(profile));
      l = { all, tell: all.filter((m) => m.rule.tell) };
      this.lists.set(profile, l);
    }
    return l;
  }

  find(m: Matcher, line: string): ReturnType<typeof hits> {
    if (this.slow.has(m.rule.id)) return [];
    const from = this.clock(), found = hits(m, line), now = this.clock(), took = now - from;
    let s = this.spent.get(m.rule.id);
    if (!s || now - s.from > WINDOW_MS) { s = { from, ms: 0, late: s && s.late > 0 && now - s.from < 2 * WINDOW_MS ? s.late : 0 }; this.spent.set(m.rule.id, s); }
    s.ms += took;
    if (took > SLOW_LINE_MS) s.late++;
    if (s.late < 2 && s.ms < SLOW_ALL_MS) return found;
    this.slow.set(m.rule.id, key(m.rule));
    this.matchers = this.matchers.filter((x) => x.rule.id !== m.rule.id);
    this.lists.clear();
    this.version++;
    this.tooSlow(m.rule);
    return [];
  }

  spans(list: readonly Matcher[], line: string): Span[] {
    const found = [];
    for (const m of list) { const ranges = this.find(m, line); if (ranges.length) found.push({ rule: m.rule, ranges }); }
    return found.length ? spansOf(found, line.length) : [];
  }
}
/** What makes a rule cost what it costs. */
const key = (r: Rule): string => JSON.stringify([r.kind, r.find, r.matchCase, r.wholeWord]);
