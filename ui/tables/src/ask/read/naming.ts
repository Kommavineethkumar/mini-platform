// Finding the table in the words: set phrases first, then the columns and values that are named, then what is nearly a name.
import { COMMON, ROW, ROW_OF, SAME, SPENDING } from "../lexicon";
import { plain, type Ref } from "../line";
import { single } from "../names";
import { misspelt, namedAlike, namedInFull, namedInPart, slipped, valueNamed, valueWith } from "../vocabulary";
import type { Draft } from "./draft";

/** Set phrases, before any word of them can be taken for a column called "Order" or "Least". */
export function readPhrases(draft: Draft): void {
  const { line } = draft;
  line.take("(?:sorted |ordered |in |from )*(?:a to z|alphabetical(?:ly)?(?: order)?|calendar order|date order|order of size|order of date|chronological(?:ly)?(?: order)?|yes before no)", () => { draft.sorted = "own"; return ";"; });
  line.take("(?:sorted |ordered |in )*(descending|ascending)(?: order)?", (m) => { draft.sorted = m[1] === "descending" ? "most" : "least"; return ";"; });
  line.take("(more|greater|higher|bigger|larger|less|lower|smaller|fewer) (?:than )?or (?:is|equal|equals)(?: to)?(?= N)", (m) => /^(more|greater|higher|bigger|larger)$/.test(m[1]) ? "atleast" : "atmost");
  line.take("(?:not (?:between|from)|outside(?: of)?(?: between| from)?)(?= N)", () => "outside");
  line.take("neither", () => "not");
  line.take("(?<=(?:over|above|under|below|than|is|not|atleast|atmost|equal|equals|equal to|<|>) )zero", () => line.mark({ is: "number", n: 0, money: false, percent: false, year: false, text: "zero" }));
  line.take("(?:at least|no less than|not less than|no fewer than|not under|not below|a minimum of|minimum of)", () => "atleast");
  line.take("(?:at most|no more than|not more than|not over|not above|a maximum of|maximum of|up to(?= N))", () => "atmost");
  line.take("(?:from )?(high|highest|biggest|largest|most|low|lowest|smallest|least|fewest) to (?:high|highest|biggest|largest|most|low|lowest|smallest|least|fewest)", (m) => { draft.sorted = /^(low|small|least|few)/.test(m[1]) ? "least" : "most"; return ";"; });
  line.take("(?:everything|everyone|everybody|all|anything|anyone|anybody) but(?: for)?", () => "except");
  line.take("(?:not|without) (?:counting|including)|leaving out|leave out|apart from", () => "except");
  line.take("(?:compared (?:to|with|against)|in comparison (?:to|with)|relative to|as opposed to)", () => "versus");
  // "Less then 100" is how many people write it.
  line.take("(more|higher|greater|bigger|less|fewer|lower|smaller) then(?= N)", (m) => /^(more|higher|greater|bigger)$/.test(m[1]) ? "over" : "under");
  line.take("(?:what|which|how big|how large) (?:a )?part(?= of )", () => "share");
  line.take("(?:percent|percentage) (?:change|increase|decrease|growth|difference|rise|drop)", () => "change");
  line.take("among (?:those|them|the ones)(?: where)?", () => "where");
  line.take("most recent(?:ly)?", () => "latest");
  line.take("(?:day|days) of (?:the )?week", () => "dayofweek");
  line.take("(?<=(?:by|per|each|every|which|what) (?:the )?)(?:weekday|week day)", () => "dayofweek");
  line.take("(?:only from|from)(?= T\\d+ onwards?| T\\d+ on )", () => "since");
}

/** The columns and values that are named word for word, the longest first. */
export function readNames(draft: Draft, least: 1 | 2): void {
  const { line, sheet } = draft;
  const wordAt = (i: number): string | null => { const n = line.ref(line.marks[i], "number"); return n ? plain(n.text).join(" ") || null : /^[\p{Ll}\p{Lo}\p{M}\p{N}]+$/u.test(line.marks[i] ?? "") ? line.marks[i] : null; };
  for (let i = 0; i < line.marks.length; i++) {
    const quote = line.ref(line.marks[i], "quote");
    if (quote && least === 1) { const v = valueNamed(sheet, plain(quote.text)); if (v && !/^contain|^mention|^includ/.test(line.marks[i - 1] ?? "")) line.marks[i] = line.mark(v); continue; }
    for (let n = least === 1 ? 1 : 7; n >= least; n--) {
      if (i + n > line.marks.length) continue;
      const found: string[] = [];
      for (let k = i; k < i + n; k++) { const w = wordAt(k); if (w === null) break; found.push(w); }
      if (found.length < n) continue;
      const owned = line.owned.get(line.at[i + n - 1]), other = owned && !line.ref(line.marks[i + n - 1], "number") ? [...found.slice(0, -1), owned] : null;
      if (n === 1 && (line.ref(line.marks[i], "number") || (COMMON.has(found[0]) && !meantAsName(draft, i, found[0])))) continue;
      const cols = namedInFull(sheet, found), value = valueNamed(sheet, found) ?? (other && valueNamed(sheet, other));
      if (!cols.length && !value) continue;
      // "status is status": after its column, a word is a value; anywhere else a name is a name.
      const after = value && /^(is|are|was|were|=|not)$/.test(line.marks[i - 1] ?? "");
      const ref: Ref = cols.length && !(after && value) ? { is: "col", cols, ...(value && n === 1 ? { doubt: true } : {}) } : value as Ref;
      line.put(i, i + n, line.mark(ref));
      break;
    }
  }
}

/** Whether an ordinary word ("total", "date", "open", "what") is here the name of a column, or a value that follows one. */
export function meantAsName(draft: Draft, i: number, word: string): boolean {
  const { line, sheet } = draft, back = (n: number): string => line.marks[i - n] ?? "", next = line.marks[i + 1] ?? "", b = /^(the|a|of|is|are|was|not)$/.test(back(1)) ? 2 : 1;
  if (namedInFull(sheet, [word]).length) {
    if (/^(by|per|each|every|across)$/.test(back(b))) return true;
    if (/^(average|avg|mean|median|highest|lowest|biggest|smallest|largest|max|maximum|min|minimum|different|distinct|unique|earliest|latest|sum|up|value|values)$/.test(back(b))) return true;
    if (word === "total" && /^(average|avg|mean|median|highest|lowest|biggest|smallest|largest)$/.test(back(2)) && (ROW_OF.has(single(back(1))) || line.ref(back(1), "col")?.part)) return true;
    if (/^(where|only|whose|with|and)$/.test(back(1)) && next) return true;
    // "Number by shop", where a column is called Number: what else would be counted is not said.
    if (word === "number" && i === 0 && (!next || /^(by|per|for|in|on|over|each)$/.test(next))) return true;
    // "month is march", but "what is the total".
    if (/^(is|are|=|over|under|above|below|more|less|between|contains|>|<|>=|<=)$/.test(next) && !/^(what|who|when|where|how|which|total|count|average|sum|add|by)$/.test(word)) return true;
    if (/^(day|week|month|quarter|year)s?$/.test(word) && /^(which|what|per|each|every|by|for)$/.test(back(1))) return true;
    // "Paid orders", "not paid": a yes/no column called by its name.
    if (namedInFull(sheet, [word]).some((c) => draft.kind(c) === "yesno") && (/^(not|is|are|were|un)$/.test(back(1)) || ROW.has(single(next)) || ROW_OF.has(single(next)) || (next && namedInPart(sheet, [next]).length > 0))) return true;
    if (/^(spent|cost|costs|paid|price|value|order|title)$/.test(word) && /^(total|much)$/.test(back(1))) return true;
  }
  // "US" and "IT" are no "us" and "it".
  if (/^\p{Lu}+$/u.test(line.raws[i]) && /\p{Ll}/u.test(line.raws.join("")) && word !== "i" && valueNamed(sheet, [word])) return true;
  // "How many are not paid", in a table with a status Paid. "Who paid" may still ask for the money.
  const said = valueNamed(sheet, [word]);
  if (said && new Set(said.hits.map((h) => h.col)).size === 1 && (back(1) === "not" || (word === "paid" && /^(is|are|was|were)$/.test(back(1))))) return true;
  // A value that is an everyday word: otherwise only straight after the column it is in.
  const col = line.ref(back(b), "col") ?? (b === 2 && line.ref(back(3), "col"));
  const beside = [...(col ? col.cols : []), ...namedInPart(sheet, [next || "?"])];
  return !!valueNamed(sheet, [word])?.hits.some((h) => beside.includes(h.col));
}

/** Words that are part of a name or a value, another word for one, or one with a slip in it. */
export function readLooseNames(draft: Draft): void {
  const { line, sheet } = draft;
  for (let i = 0; i < line.marks.length; i++) {
    const w = line.marks[i];
    if (!/^[\p{Ll}\p{Lo}\p{M}\p{N}]+$/u.test(w) || ((COMMON.has(w) || ROW.has(single(w))) && w !== "who")) continue;
    if (w === "who") {
      const cols = namedAlike(sheet, w);
      // "The people who" only says which people.
      if (line.marks[i - 1]?.[0] === "C") { line.marks[i] = "that"; continue; }
      if (cols.length) { line.marks[i] = "which"; line.marks.splice(i + 1, 0, line.mark({ is: "col", cols })); line.raws.splice(i + 1, 0, ""); line.at.splice(i + 1, 0, line.at[i]); i++; }
      continue;
    }
    let n = 1;
    while (i + n < line.marks.length && /^\p{Ll}+$/u.test(line.marks[i + n]) && !COMMON.has(line.marks[i + n]) && namedInPart(sheet, line.marks.slice(i, i + n + 1)).length) n++;
    const run = line.marks.slice(i, i + n), part = namedInPart(sheet, run), value = n === 1 ? valueWith(sheet, w) : null;
    const rowish = ROW_OF.has(single(w)), alike = n === 1 ? namedAlike(sheet, w) : [], pieces = /^(unit|piece)$/.test(single(w)) ? alike.filter((c) => !part.includes(c)) : [];
    let ref: Ref | null = null;
    // "Units" are the quantity, though "Unit price" has the word too.
    if (part.length) ref = { is: "col", cols: pieces.length ? pieces : part, part: n === 1 && rowish, ...(value ? { doubt: true } : {}) };
    else if (value) ref = value;
    else if (rowish || SPENDING.has(w)) continue;
    else ref = alike.length ? { is: "col", cols: alike } : misspelt(sheet, w);
    if (ref) line.put(i, i + n, line.mark(ref));
  }
}

/** "averge", "hihgest": a slip in one of the few words the grammar is made of. */
export function mendSlips(draft: Draft): void {
  const meant = ["average", "median", "total", "highest", "biggest", "largest", "smallest", "lowest", "different", "compare", "between", "without", "monthly", "weekly"];
  draft.line.marks = draft.line.marks.map((w) => {
    if (!/^\p{Ll}{5,}$/u.test(w) || COMMON.has(w) || ROW_OF.has(single(w))) return w;
    const m = meant.find((x) => slipped(w, x) === "sure");
    return m ? SAME.get(m) ?? m : w;
  });
}
