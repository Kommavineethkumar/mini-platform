// Who put something on the team's lists and when, in the words the lists share.
import { midSentence, savedWords } from "../core/readLater";
import type { Person } from "../core/teamPages";

/** "You, today", "Ben, 3 days ago". */
export const addedWords = (x: { mine: boolean; by: Person; at: number }, now: number): string => `${x.mine ? "You" : x.by.name || "A teammate"}, ${midSentence(savedWords(x.at, now))}`;
