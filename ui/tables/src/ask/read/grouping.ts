// One answer for each what, in what order, and how many of them.
import type { Every } from "../../types";
import { wordsOf } from "../cells";
import { canAdd, canAverage } from "../fits";
import { calendarOf, weekdayNamed } from "../groups";
import { isId, isLevel, spread } from "../names";
import type { Draft } from "./draft";
import { EVERY, LEAST, MOST, ROWS, SPEND, UNIT, unitOf } from "./words";

export function readGroups(draft: Draft): void {
  const { line } = draft, C = "(C\\d+)", N = "(N\\d+)", unit = `(${UNIT})`;
  const group = (mark: string | undefined): number | null => draft.grouper(mark), set = (column: number, every?: Every): boolean => draft.setBy(column, every);
  const inSteps = (every: Every, mark?: string): boolean => { if (draft.by) return false; const c = draft.dateColumn(mark); return c !== null && set(c, every); };
  /** The date column that "month of Order date" names, if one follows. */
  const of = `(?:(?: of| in)?(?: the)? ${C})?`;

  // "Which day of the week", "by weekday": a column that says "Monday" itself is as good as the dates, so with both it is a guess.
  const week = (): boolean => { const named = draft.sheet.columns.findIndex((_, i) => (calendarOf(draft.sheet, i) ?? []).length > 1 && wordsOf(draft.sheet, i).folds.slice(1).every((w) => weekdayNamed(w) >= 0)); if (named < 0) return inSteps("weekday"); if (draft.sheet.columns.some((c) => c.kind === "date")) draft.doubt = true; return set(named); };
  const busy = "(?:(?:is|has|on|the|are) )*(?:the )?(busiest|quietest)", busiest = (w: string): void => {
    draft.one = true; draft.measure = { of: "rows" }; draft.order = w === "busiest" ? "most" : "least";
    // A busy month has many rows. A busy person may have a few long ones.
    if (draft.by && draft.kind(draft.by.column) !== "date") draft.doubt = true;
    // Four lines of one order are no four orders.
    if (draft.sheet.columns.some((_, i) => { const { different, filled } = spread(draft.sheet, i); return isId(draft.sheet, i) && different < filled; })) draft.doubt = true;
  };
  line.take(`(?:which|what) (?:dayofweek|(${UNIT})|(C\\d+)) ${busy}`, (m) => { const c = m[2] ? group(m[2]) : null; if (m[2] ? c === null || !set(c) : m[1] ? !inSteps(unitOf(m[1])) : !week()) return null; if (/^day/.test(m[1] ?? "")) draft.doubt = true; busiest(m[3]); return ";"; });
  line.take(`(?:what |which )?${busy} (?:dayofweek|(${UNIT})|(C\\d+))`, (m) => { const c = m[3] ? group(m[3]) : null; if (m[3] ? c === null || !set(c) : m[2] ? !inSteps(unitOf(m[2])) : !week()) return null; if (/^day/.test(m[2] ?? "")) draft.doubt = true; busiest(m[1]); return ";"; });
  line.take("(?:which|what|on which|on what) dayofweek", () => { if (!week()) return null; draft.which = true; return ";"; });
  line.take("(?:(?:split|grouped|group|for|in|of|on) )*(?:by|per|across)(?: (?:by|per|all|the))* dayofweek", () => week() ? ";" : null);

  // The order first: "highest first" must not be taken for "the highest".
  line.take(`(?:sorted |ordered |in |from |with )*(?:the )?(highest|most|top|more|biggest|lowest|fewest|less|latest|earliest) (?:(?:ones|${UNIT}) )?(?:first|on top|at the top)`, (m) => {
    const w = m[1];
    draft.sorted = /highest|most|top|more/.test(w) ? "most" : /lowest|fewest|less/.test(w) ? "least" : w as "latest";
    return ";";
  });
  line.take(`(?:the )?first ${N} only`, (m) => draft.few(m[1]));

  const T = `(?:the )?(?:(top|bottom|highest|lowest|most|fewest) ${N}|${N} (highest|lowest|most|fewest|top|bottom))`;
  line.take(`${T}(?: (?:C\\d+ )?${unit})`, (m) => { const least = /bottom|lowest|fewest/.test(m[1] ?? m[4]); if (!inSteps(unitOf(m[5]))) return null; draft.few(m[2] ?? m[3]); draft.order = least ? "least" : "most"; return ";"; });
  line.take(`${T}(?: ${C})?`, (m) => {
    const word = m[1] ?? m[4], after = draft.next(m[5] ?? m[2] ?? word);
    if (m[5]) { const c = group(m[5]); if (c === null || !set(c)) return null; }
    // "The 5 biggest orders" are rows to look at, not groups.
    else if (new RegExp(`^(${ROWS})$`).test(after)) return null;
    draft.few(m[2] ?? m[3]);
    draft.order = /bottom|lowest|fewest/.test(word) ? "least" : "most";
    return ";";
  });
  line.take(`(?:the )?top ${C}`, (m) => { const c = group(m[1]); if (c === null || !set(c)) return null; draft.order = "most"; return ";"; });

  // "Best selling item", "3 best customers", "worst month", "least popular item", "which item sells best". What makes one the best
  // is for the person to say, so this is never sure. "Least" is "fewest" by now.
  const which = (step?: string, mark?: string): boolean => { const c = group(mark); return mark ? c !== null && set(c, draft.stepNamed(mark)) : inSteps(unitOf(step ?? "")); };
  const best = (word: string): string => { draft.one = true; draft.order = /worst|fewest/.test(word) ? "least" : "most"; draft.doubt = true; return ";"; }, one = `(?:${unit}|${C})`, sort = "(?: (?:selling|sold|performing))?";
  line.take(`(?:(?:which|what|who|was|is|are|were|the|our|my) )*(?:${N} )?(best|worst)${sort}(?: ${N})? ${one}`, (m) => { if (!which(m[4], m[5])) return null; const n = m[1] ?? m[3]; if (n) draft.few(n); return best(m[2]); });
  // "Biggest supplier", where a supplier has many rows: the one with the most to its name. "Highest price" and "biggest order" are not groups.
  line.take(`(?:(?:which|what|who|was|is|are|were|the|our|my) )*(highest|lowest) ${C}`, (m) => {
    const cols = line.ref(m[2], "col")?.cols ?? [];
    if (draft.by || draft.pick || cols.length !== 1 || draft.kind(cols[0]) !== "text" || draft.counted(m[2])?.of !== "different" || isId(draft.sheet, cols[0]) || !which("", m[2])) return null;
    return best(m[1] === "lowest" ? "worst" : "best");
  });
  line.take(`(?:(?:which|what|is|are|the|our|my) )*fewest (?:popular|common|sold) ${C}`, (m) => { if (!which("", m[1])) return null; draft.measure = { of: "rows" }; return best("fewest"); });
  line.take(`(?:which|what) ${one} (?:(?:sells?|sold|did|does|performs?|performed|was|is|were|are|the) )*(?:(best|worst)|(?:sells?|sold) (?:the )?(most|fewest))`, (m) => which(m[1], m[2]) ? best(m[3] ?? m[4]) : null);

  // "The top people by number of orders": the figure, not another group.
  line.take("by (?=(?:the )?(?:total|average|median|number|count|how)\\b)(the|total|average|median|number|count|how)", (m) => { if (!draft.by) return null; draft.order ??= "most"; return m[1] === "the" ? ";" : m[1]; });

  // "Which 3 people spent the most", "the three teams with the lowest hours".
  line.take(`(?:which |what |the )?${N} ${C}(?= (?:.* )?(?:${MOST}|${LEAST}) )`, (m) => { const c = group(m[2]); if (c === null || draft.by || !draft.few(m[1])) return null; set(c); draft.which = true; return ";"; });
  // "The team with the most hours" asks which team.
  const sized = `(?: (?:with|that|which|has|is))+(?= (?:the )?(?:${MOST}|${LEAST}) )`;
  if (!line.has("which C\\d+")) {
    line.take(`(?:the )?${C}${sized}`, (m) => { const c = group(m[1]); if (c === null || !set(c, draft.stepNamed(m[1]))) return null; draft.which = true; return ";"; });
    line.take(`(?:the )?${unit}${sized}`, (m) => { if (!inSteps(unitOf(m[1]))) return null; draft.which = true; return ";"; });
  }
  line.take(`(?:which|what) (?:of (?:the )?)?${C}`, (m) => { const c = group(m[1]); if (c === null || !set(c, draft.stepNamed(m[1]))) return null; draft.which = true; return ";"; });
  line.take(`(?:which|what) ${unit}${of}`, (m) => { if (!inSteps(unitOf(m[1]), m[2])) return null; draft.which = true; return ";"; });

  const by = "(?:(?:split|grouped|group|broken down|breakdown|broken) )?(?:(?:for|in|of|from|on|with) )?(?:by|per|across)(?: (?:by|per|all|the|different|of))*";
  line.take(`${by} ${unit}${of}`, (m) => {
    const mean = m[2] ? line.ref(m[2], "col")?.cols.some((c) => draft.kind(c) === "date") : false;
    if (m[2] && !mean) return null;
    return inSteps(unitOf(m[1]), m[2]) ? ";" : null;
  });
  line.take(`${by} ${C}(?: by| per)? ${unit}`, (m) => { const c = line.ref(m[1], "col"); return c?.cols.some((i) => draft.kind(i) === "date") && inSteps(unitOf(m[2]), m[1]) ? ";" : null; });
  line.take(`${by} ${C}`, (m) => {
    const c = group(m[1]);
    if (c !== null) return set(c, draft.stepNamed(m[1])) ? ";" : null;
    if (draft.size) return null;
    draft.size = m[1];
    return ";";
  });
  // "How much a month, on average". Without the average it is how much in one month, and of which?
  if (line.has("average")) line.take(`(?:a|an|in a|in an) (day|week|month|quarter|year)`, (m) => inSteps(m[1] as Every) ? ";" : null);
  line.take(`(${Object.keys(EVERY).join("|")})`, (m) => { if (line.has("median")) draft.doubt = true; return inSteps(EVERY[m[1]]) ? ";" : null; });
  line.take("(?:over time|day by day|week by week|month by month|year by year)", (m) => { const c = draft.by ? null : draft.dateColumn(); if (c === null) return null; const u = /^(day|week|month|year) /.exec(m[0]); set(c, u ? u[1] as Every : undefined); return ";"; });
}

/** "By amount", once it is known what the groups are: what they are to be judged by, or else the groups themselves. */
export function readSize(draft: Draft): void {
  const { line, size } = draft, c = size && draft.col(size, (i) => draft.kind(i) === "number");
  if (!size || c === null || c === "") return;
  if (!draft.by) { draft.by = { column: c }; if (!line.has("(?:how many|count|number|total|average|median|C\\d+)")) draft.doubt = true; }
  else if (line.has("total|average|median")) { line.push(size, ""); }
  else if (line.has("highest|lowest|count|number|how|different")) draft.doubt = true;
  else judgeBy(draft, c);
}

/** "Top 5 people by amount": the most of something is its sum, unless adding it up says nothing. */
export function judgeBy(draft: Draft, col: number): void {
  const c = draft.sheet.columns[col];
  if (!canAdd(c) && !canAverage(c)) { draft.doubt = true; return; }
  if (!canAdd(c) || isLevel(draft.sheet, col)) draft.doubt = true;
  draft.measure = { of: canAdd(c) && !isLevel(draft.sheet, col) ? "sum" : "average", column: col };
  draft.order ??= "most";
}

/** "Which person had the most hours", "who spent the least", "the most common status". */
export function readMost(draft: Draft): void {
  const { line } = draft, C = "(C\\d+)", lead = "(?:(?:has|is|with|in|made|gets?|did|do|we|i) )*(?:the )?", dir = (w: string): "most" | "least" => new RegExp(`^(${LEAST})$`).test(w) ? "least" : "most";
  line.take(`${lead}(?:most|top) (?:common|frequent|popular|often)(?: ${C})?`, (m) => {
    if (m[1]) { const c = draft.col(m[1], (i) => draft.kind(i) !== "number"); if (c === null || (draft.by && draft.by.column !== c)) return null; draft.by ??= { column: c }; }
    if (!draft.by) return null;
    draft.measure = { of: "rows" }; draft.order = "most";
    return ";";
  });
  if (!draft.by || !(draft.which || draft.order === undefined)) return;
  if (!draft.which && !line.has(`(?:${MOST}|${LEAST}) `)) return;
  if (!draft.which) return;
  const spend = (w: string): string | null => {
    const f = draft.figure(true, true);
    if (!f) return null;
    if (!f.sure) draft.doubt = true;
    draft.measure = { of: "sum", column: f.col }; draft.order = dir(w);
    return ";";
  };
  line.take(`${lead}(${MOST}|${LEAST}) (?:number of |amount of )?different ${C}`, (m) => { const c = draft.col(m[2]); if (c === null) return null; draft.measure = { of: "different", column: c }; draft.order = dir(m[1]); return ";"; });
  line.take(`${lead}(highest|lowest|most|fewest) (?=(?:average|median|total)\\b)(average|median|total)`, (m) => { draft.order = dir(m[1]); return m[2]; });
  line.take(`${lead}(most|fewest|highest|lowest) (?:(?:number|count) of |in )?${C}`, (m) => {
    const ref = line.ref(m[2], "col"), sums = ref?.cols.filter((i) => canAdd(draft.sheet.columns[i]) && !isId(draft.sheet, i)) ?? [];
    const many = / (number|count) of /.test(m[0]);
    if (!many && sums.length) {
      const c = draft.col(m[2], (i) => sums.includes(i));
      if (c === null) return null;
      const level = isLevel(draft.sheet, c);
      // "The highest amount" may be its largest cell or its largest sum; "the most hours" can only be a sum, and "the highest price" a cell.
      if (level ? /most|fewest/.test(m[1]) : /highest|lowest/.test(m[1])) draft.doubt = true;
      draft.measure = level && /highest|lowest/.test(m[1]) ? { of: m[1] as "highest", column: c } : { of: "sum", column: c };
    } else if (!many && ref?.cols.every((i) => draft.kind(i) === "number" && !isId(draft.sheet, i))) {
      const c = draft.col(m[2]);
      if (c === null || /most|fewest/.test(m[1])) return null;
      draft.measure = { of: m[1] as "highest", column: c };
    } else {
      const counted = draft.counted(m[2]);
      if (!counted) return null;
      draft.measure = counted;
    }
    draft.order = dir(m[1]);
    return ";";
  });
  line.take(`${lead}(most|fewest|highest|lowest) (?:(?:number|count) of )?(${ROWS})`, (m) => {
    draft.measure = { of: "rows" }; draft.order = dir(m[1]);
    if (!draft.rowsAre(m[2]) || /highest|lowest/.test(m[1])) draft.doubt = true;
    return ";";
  });
  // "The most lunches", with an s, are counted. "The most food" may be money.
  line.take(`${lead}(most|fewest) (V\\d+)`, (m) => {
    if (draft.measure) return null;
    const raw = line.raws[line.marks.indexOf(m[2])].toLowerCase(), hit = line.ref(m[2], "value")?.hits[0];
    draft.measure = { of: "rows" }; draft.order = dir(m[1]);
    if (!raw.endsWith("s") || hit?.value.toLowerCase().endsWith("s")) draft.doubt = true;
    return m[2];
  });
  line.take(`${lead}(${MOST}|${LEAST}) (?:${SPEND})`, (m) => draft.measure ? null : spend(m[1]));
  line.take(`(?:${SPEND})(?: us)?(?: the)? (most|fewest)(?: (?:on|money|overall))?`, (m) => draft.measure ? null : spend(m[1]));
  line.take(`${lead}(most|fewest) work`, () => null);
}
