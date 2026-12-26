// What a look back is said to hold, on Home and in its dialog. Apart from the dialog, which is loaded when it opens.
import type { CollabScope } from "@mini/types";
import type { Looked } from "@mini/types/lookBacks";
import { RULE_VIA } from "@mini/types/teamRules";

export const some = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
export const wroteWords = (n: number): string => (n ? `${some(n, "person", "people")} wrote` : "Nobody has written yet");
/** "6 notes and 2 next steps" */
export const cameWords = (l: Looked): string => `${some(l.notes.length, "note")}${l.next.length ? ` and ${some(l.next.length, "next step")}` : ""}`;
export const starterWords = (l: Looked, scope: CollabScope): string => `${l.look.by === scope.self?.id ? "You" : l.look.byName}${l.look.via ? ` via ${l.look.via === RULE_VIA ? "a team rule" : l.look.via}` : ""}`;
