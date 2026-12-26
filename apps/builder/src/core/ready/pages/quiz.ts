import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import html from "./quiz.html?raw";

const plan = `APP: Quiz night - Write a quiz, play it full size with teams, or practise it on your own.
FOR: Families, friends, teachers and teams who want to play a quiz on one screen, and anyone learning something by heart.
VIEWS:
- Quizzes: the quiz played last on top, the others under it, and the page where a quiz is written.
- Results: every quiz played to the end, with the points or the score.
STYLE: ${STYLES.quiz}
FEATURES:
- Questions with 2 to 4 answers, one of them right, and a line on why
- Play full size with 1 to 6 teams: show the answer, then give the point to each team that had it
- Practise on your own, with a score at the end and the ones you missed once more
- A timer for each question if you want one, and questions and answers in a new order
- Keys: 1 to 4 choose an answer, then 1 to 6 give a team its point, and Enter goes on
- Two short quizzes to begin with. Quizzes can be changed, copied and removed, with Undo
- A game you leave can go on later
RULES:
- A question is played only when it has its words, two answers or more and the right one marked. The others are kept and said to be not finished.
- With teams each right answer is one point, and any number of teams can have it. On your own an answer counts once, and no answer when the time is up is a miss.
- When the time is up with teams, the answer still waits for you to show it.
- Trying the missed ones again is not kept as a result.
STATES:
- Quizzes: No quizzes yet. Write your own, or begin with two short ones that are ready to play.
- Results: No results yet. Play a quiz to the end and how it went is kept here.
MINI: quizzes are in localStorage "app:quizzes", results in "app:results" and a game that is not finished in "app:run". The widget (the last result) is saved in tellMini(), only after a quiz was played to the end. The full size part is the dialog with id stage, drawn by drawStage() and drawEnd().
DONE WHEN:
1. Play Everyday science on your own and answer the first question wrong: the right answer and why show, and Enter goes to the next.
2. At the end the score is 5 of 6 when only that one was wrong, and Try the one you missed asks just that question.
3. Play with two teams, show the answer and press 1: the first team has 1 point. Leave, open the app again, and the game can go on.`;

export default {
  id: "quiz", name: "Quiz night", icon: "idea", html, plan,
  description: "Write a quiz, play it full size with teams, or practise it on your own.",
} satisfies ReadyPage;
