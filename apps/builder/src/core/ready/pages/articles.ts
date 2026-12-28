import type { ReadyPage } from "../made";
import { STYLES } from "../spec";
import { together } from "../together";
import html from "./articles.html?raw";

const plan = `APP: Articles - From the first idea to the day it comes out, with every change to the text.
FOR: A small publisher, a magazine, a club letter or a website: people write, somebody edits, somebody reads last, and it all comes out on a day.
VIEWS:
- Articles: every article by whose turn it is, and beside it one with its text, what changed in it, its pictures and all that happened before.
- Release days: what comes out together and when, the articles in their order, how long they are, and what is not ready.
- To do: what to put right, change, read, edit and write, for everybody or only mine.
- Pictures: who made each one, who has to be named, and whether it may be used.
STYLE: ${STYLES.articles}
FEATURES:
- Add an article, or only the idea, with who writes, edits and reads it last, how long it should be and by when
- Write the text in the app, or add a file or a link
- Hand it in, edit it, hand it on, or send it back with what should change
- See every word somebody changed, taken out or new, and all versions before
- Add a release day, put its articles in order, and see the words against how many fit
- Say that it is out: what is not ready goes on to the next release day
- Keep pictures with who made them and whether they said yes
- Note what is wrong after it is out, put it right, and copy a note for readers
- Undo on every step
RULES:
- This app publishes nothing. The text is copied to where it comes out.
- The last read is for exactly the text that was read. Once a word is changed, it is read again.
- Without a last reader, the editor's word is the last one.
- One's own text goes on where it was. Once it was handed on, or is somebody else's, what is changed becomes a new version.
- Two versions written from the same text at the same time both stay, and the newer one says what is not in it.
- A picture is cleared when its maker said yes. Until then the article says so in red.
STATES:
- Articles: opens with an example issue. Without articles: Nothing here yet.
- To do: Everything is written, read and out.
MINI: tables issues, articles (each may belong to a release day), versions, steps, pictures and fixes (each belongs to an article), shared with the workspace from the line at the top. Steps and versions are records of their own, so nobody writes over anybody. Comments and handing over come from Mini. The widget (what waits for the person) and the reminders (nine in the morning of the day a text is due, all texts have to be ready, or it comes out) are saved in tellMini(), only from the person's own records.
DONE WHEN:
1. Add the release day Issue 1 for tomorrow, then an article in it with Tom Reed to write, Lena Moss to edit and Ana Costa to read last: it stands under To write. Write the text and hand it in: it stands under To edit.
2. Change a word and hand it on: the word is marked, and it reads Ana Costa reads it last. Press Read, it is ready: it reads It is ready. Change a word: it is read once more.
3. Add a second article without a text and press Out, without the 1 not ready: Issue 1 is out with one article. Close and open the app: all is still there.`;

export default {
  id: "articles", name: "Articles", icon: "news", html: together(html), plan,
  description: "From the first idea to the day it comes out, with every change to the text.",
} satisfies ReadyPage;
