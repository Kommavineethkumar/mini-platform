import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./launch.html?raw";

const plan = `APP: Launch check - Every area says if it is ready for a launch, and the team decides go or no go.
FOR: Teams who put something out on a day: a product, a price list, a shop, a campaign. Everyone answers for their own area.
VIEWS:
- Check: one launch, with the answer in large words, the days to go, and a card for each area.
- All launches: the next ones first, then the ones that are over with what was decided.
STYLE: ${STYLES.launch}
FEATURES:
- A launch starts with seven usual areas, or with those of the launch before
- Each area has somebody who says Ready or Not ready; Not ready asks what is missing and by when it is solved
- What is not ready stands first, and Only mine shows only one's own areas
- Go and No go keep who decided, when and why; Go says which areas are not ready
- Copy how it stands as text
RULES:
- Ready and Not ready can be taken back with a second press. Ready clears what was missing.
- Everything is ready only when every area said so. The decision stays with people: Go is allowed with areas open, with a reason.
- The next launch is shown first. A launch is over from the day after its day.
STATES:
- Check: opens with an example. Without any: Nothing to launch yet.
- All launches: No launches yet.
MINI: tables launches and areas (each area belongs to one launch), shared with the workspace from the line at the top. Comments and handing over come from Mini. The widget (what is coming up) and the reminders (nine in the morning on the day before a launch that is not decided) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add a launch called New website: it shows 0 of 7 ready and 14 days to go.
2. Press Ready on six areas and Not ready on The announcement, with "The photos are late": it says 6 of 7 ready, and that card stands first with what is missing.
3. Press Go: it names The announcement as not ready and asks why. With a reason, the answer is Go with who decided. Close and open the app: all is still there.`;

export default {
  id: "launch", name: "Launch check", icon: "rocket", html: together(html), plan,
  description: "Every area says if it is ready for a launch, and the team decides go or no go.",
} satisfies ReadyPage;
