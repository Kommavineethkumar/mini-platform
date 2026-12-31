import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./sums.html?raw";

const plan = `APP: Sums practice - Ten mental sums at a time, with the missed ones again at the end and a picture of the tables you know.
FOR: A child or an adult who wants to get surer at the times tables or at sums in the head.
VIEWS:
- Practise: choose what, then ten sums on squared paper with a number pad.
- Times tables: a square of 12 by 12 that shows what is known well, needs practice or is new.
- Past rounds: finished rounds by day, and the last two weeks.
STYLE: ${STYLES.sums}
FEATURES:
- Times tables of your choice, with divide if you like, or plus, minus, times and divide at three levels
- One large sum at a time, answered on the pad or on the keyboard
- After a miss, the right answer and a way to get there with the numbers of that sum
- Missed sums come again at the end of the round
- What needs practice comes up more often than what is known
- A round that was left half done is still there later
- No clock. How long a round took is told at the end only if you ask for it
RULES:
- A sum of the tables is known well after three right answers in a row, needs practice when it was asked and is not there yet, and is new before that.
- 7 x 8, 8 x 7, 56 / 7 and 56 / 8 count as one, so there are 78 in all.
- A missed sum comes again after the others, twice at most. Right the first time counts only the first ten.
- Answers of minus and divide are always whole and never below zero.
STATES:
- Practise: opens on the choice, with a sum of that kind on the paper.
- Times tables: Nothing here yet. The squares fill as you practise the times tables.
- Past rounds: No rounds yet. A round is ten sums and takes a few minutes.
MINI: the choice, the open round, what is known and finished rounds are in localStorage "app:plan", "app:round", "app:facts" and "app:rounds". The widget (rounds on the last day with one, the last round, table sums known well) is saved in tellMini(), only once a round is finished.
DONE WHEN:
1. Choose the table of 7 alone and start: ten sums, each with a 7. Type an answer and press Enter: the next one comes.
2. Give a wrong answer: the right one shows with a way to get there, and the same sum comes again after the tenth.
3. After the round, Past rounds has it under Today, and the squares in the row of 7 are no longer all new.`;

export default {
  id: "sums", name: "Sums practice", icon: "calculator", html, plan,
  description: "Ten mental sums at a time, with the missed ones again at the end and a picture of the tables you know.",
} satisfies ReadyPage;
