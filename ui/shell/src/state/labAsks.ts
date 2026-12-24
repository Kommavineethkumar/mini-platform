// The labs that the one switch for all of Labs leaves alone (Settings › Labs, pages/settings/LabsAll.tsx). Turning one of these on is
// already the start of something a person should say yes to by itself, with no further press: a record of what they do, something
// other people or devices then see, or an agent, an app, a phone or Mini itself doing more than before. Each keeps its own switch, with
// its own words. A lab that asks before every time it does such a thing, or waits for a press, is not here. docs/design/labs-page.md.
import type { LabId } from "./labs";

export interface LabAsk { id: string; /** What the ones under it do. */ name: string; labs: readonly LabId[] }

export const LAB_ASKS: readonly LabAsk[] = [
  { id: "record", name: "Keep a record", labs: ["lookagain", "recall", "tape", "journal", "cairn", "wentto", "grow", "dashwrite", "recipeideas", "filestory", "pocket", "hostnotes", "workspacehistory", "typedkept", "pagewords", "runtime", "stain", "termatwork"] },
  { id: "share", name: "Show or send something to others", labs: ["pointers", "faces", "activity", "reveal", "sorttogether", "overdays", "linecomments", "sharedfiles", "closedtabs", "phonetoday", "runcard", "sayland", "stepnarrate"] },
  { id: "reach", name: "Let an agent, an app or a phone do more", labs: ["desktop", "wakelater", "outsideboards", "testagent", "projects", "remotehand", "cookienotices"] },
];

const ASKS: ReadonlySet<LabId> = new Set(LAB_ASKS.flatMap((a) => a.labs));
/** Whether a lab waits for its own yes. */
export const labAsks = (id: LabId): boolean => ASKS.has(id);
