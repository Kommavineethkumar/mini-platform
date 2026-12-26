// What the team's room may hold: each kind has its own rules, and says of an id that is not its own that it has no say. Pure, so the
// room (../teamPages.ts) and the copy a worker reads (../teamCopy.ts) go by the same ones.
import { teamGroupProblem } from "./teamGroups";
import { teamLinkProblem } from "./teamLinks";
import { teamOldProblem } from "./teamOld";
import { teamPagesProblem } from "./teamPages";
import { teamPassageProblem } from "./teamPassages";
import { teamPickProblem } from "./teamPicks";
import { teamReplyProblem } from "./teamReplies";
import { teamSiteProblem } from "./teamSites";
import { teamTakeProblem } from "./teamTakes";
import { teamWantProblem } from "./teamWants";
import { walkCallProblem } from "./walkthroughCall";

export function teamRoomProblem(id: string, value: unknown): string | null {
  for (const wrong of [teamGroupProblem, teamPassageProblem, teamReplyProblem, teamPickProblem, teamSiteProblem, teamLinkProblem, teamTakeProblem, teamWantProblem, teamOldProblem, walkCallProblem]) { const p = wrong(id, value); if (p !== undefined) return p; }
  return teamPagesProblem(id, value);
}
