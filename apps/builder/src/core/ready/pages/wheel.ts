import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./wheel.html?raw";

const plan = `APP: Pick for me - A wheel to spin that picks one thing from a list, for when you cannot choose.
FOR: Families, friends and teams who want a fair pick: what to eat, which film, or who goes first.
VIEWS:
- Wheel: the list that is chosen, the wheel with its Spin button, the answer, and what is on the list
- Lists: every saved list, to use, change or remove, and a new one
- Last picks: what came up, from which list and when
STYLE: ${STYLES.wheel}
FEATURES:
- Press Spin -> the wheel turns, slows down and stops, and the answer shows in large words
- Take the answer off the list, or spin again
- Add one thing at a time, change its words in place, or edit the whole list as lines
- Turn on no repeats: nothing comes up again until all have had a turn, and what is still to come is shown
- Remove a thing, a list or a pick, and undo it
RULES:
- Each thing has the same chance. The pick is made with crypto.getRandomValues before the wheel turns, and the wheel stops on it
- With no repeats, the pick is among those that have not had a turn; when all have, the next spin starts a new round
- A list needs at least two things to spin and holds at most 200; the last 200 picks are kept
- With reduced motion asked for on the device, the wheel does not turn and the answer shows at once
STATES:
- Wheel: with no list, a button to make one; with fewer than two things, a line that says what to add
- Lists: with none, a button that brings back the three from the start
- Last picks: a line that says what is kept here, and a button to the wheel
MINI: lists, picks, chosen and view are kept with save(). The widget (the last pick and its list) is saved with save("widget") from the person's own spins only, in keepPicks().
DONE WHEN:
1. Choose "Who goes first" and press Spin: the wheel stops with its pointer on the name that shows as the answer
2. Turn on no repeats and spin four times: each of the four names comes up once
3. Press "Take it off the list", then Undo: the name is back in the same place
4. Close the app and open it again: the lists and the last picks are unchanged`;

export default {
  id: "wheel",
  name: "Pick for me",
  description: "A wheel to spin that picks one thing from a list, for when you cannot choose",
  icon: "target",
  html,
  plan,
} satisfies ReadyPage;
