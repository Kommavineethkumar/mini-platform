// Plain words read into a question, by rules alone. Being wrong while sounding certain is the worst this can do, so it is `sure`
// only when every word that means something has been used and nothing could have been meant two ways; anything else is a guess
// that says so, for the person (or a model) to settle. Each step takes what it understands out of the line and leaves the rest
// to the next: their order is part of the grammar.
import type { Sheet } from "../../types";
import { NUMBERS, QUIET, SAME } from "../lexicon";
import { lineOf, plain } from "../line";
import { dayOf, MONTHS, todayOf } from "../time";
import { valueNamed } from "../vocabulary";
import { readConditions, readLimits, readUnits, readValues } from "./conditions";
import { Draft } from "./draft";
import { readCompared, readFigure } from "./figures";
import { finish, type Reading, settle } from "./finish";
import { readGroups, readMost, readSize } from "./grouping";
import { readGroupLimits, readMeans, readPicks, readShares, readWhole } from "./parts";
import { mendSlips, readLooseNames, readNames, readPhrases } from "./naming";
import { readTimes, readWhens } from "./times";

export type { Reading };

export function read(sheet: Sheet, typed: string, now: number = Date.now()): Reading {
  if (!sheet.columns.length || !plain(typed).length) return { question: null, sure: false, missed: plain(typed) };
  const draft = new Draft(sheet, todayOf(now));
  draft.line = lineOf(typed.replace(new RegExp(`\\b(${MONTHS})[-–](?=(?:${MONTHS})\\b)`, "giu"), "$1 - "), dayOf, NUMBERS);
  draft.typed = typed.toLowerCase();
  readPhrases(draft);
  readNames(draft, 2);
  readTimes(draft);
  readNames(draft, 1);
  readLooseNames(draft);
  const { line } = draft;
  // "Total for it", where a team is called IT: the word may be the value, or no more than a word.
  if (line.marks.some((w) => QUIET.has(w) && /^\p{Ll}+$/u.test(w) && valueNamed(sheet, [w === "as" ? "a" : w]))) draft.doubt = true;
  line.marks = line.marks.map((w) => SAME.get(w) ?? w);
  mendSlips(draft);
  draft.torn = line.marks.some((w, i, all) => w[0] === "C" && /[ ](in|on|by|for|from|to|of)$/i.test(line.raws[i]) && (/^T/.test(all[i + 1] ?? "") || (/^V/.test(all[i + 1] ?? "") && !line.ref(all[i + 1], "value")?.hits.some((h) => line.ref(w, "col")?.cols.includes(h.col)))));

  readUnits(draft);
  readShares(draft);
  readGroupLimits(draft);
  readPicks(draft);
  readConditions(draft);
  readGroups(draft);
  readMost(draft);
  readWhens(draft);
  readCompared(draft);
  readSize(draft);
  readValues(draft);
  readLimits(draft);
  readWhole(draft);
  readMeans(draft);
  readFigure(draft);
  settle(draft);
  return finish(draft, typed);
}
