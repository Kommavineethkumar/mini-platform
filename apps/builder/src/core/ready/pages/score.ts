import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./score.html?raw";

const plan = `APP: Score keeper - Keeps score for any board or card game, round by round, and remembers who won.
FOR: People around a table with one phone or computer between them, who want to add points quickly and see who leads.
VIEWS:
- Play: who is playing, where everyone stands, the points of this round, the table of rounds and the lines.
- Past games: how often each person won, and every game that ended or was left.
STYLE: ${STYLES.score}
FEATURES:
- 2 to 8 players, each with a name, a colour and a letter
- Add points for a round in one row for each person, with +1, +5, +10, a minus key, or by typing
- Highest or lowest score wins, with a target that ends the game if you want one
- A table of the rounds with running totals, where any round can be corrected or removed
- A line for each person's total after each round
- Undo for every change, and play again with the same people
- Past games with who won, and games that were left can go on
RULES:
- A total is the sum of a person's points in all rounds; no points typed counts as 0.
- With a target, the game ends after the round in which anyone's total is the target or more. Then the highest total wins, or the lowest when lowest score wins. People with the same total share the win.
- A correction that brings everyone back under the target opens the game again.
- A new game never throws away one that has rounds: it stays under Past games.
STATES:
- Play: with no game, the form that asks who is playing. With two names or more, a line left empty is nobody; otherwise empty names become Player 1, Player 2.
- Past games: No past games yet. When a game ends, it is kept here with who won.
MINI: games are in localStorage "app:games", the open one in "app:current" and the points being typed in "app:draft". The widget (everyone's total and who leads) is saved in tellMini(), only after the person changes something.
DONE WHEN:
1. Start a game with Ana and Ben and a target of 20. Add 12 for Ana and 5 for Ben: it says Ana leads by 7.
2. Add 9 for Ana: the game ends and says Ana won with 21 points after 2 rounds. Undo opens it again on 12 and 5.
3. Close and open the app: the game and its rounds are still there.`;

export default {
  id: "score", name: "Score keeper", icon: "trophy", html, plan,
  description: "Keeps score for any board or card game, round by round, and remembers who won.",
} satisfies ReadyPage;
