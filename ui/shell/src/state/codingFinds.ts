// The coding things that are always there, so no switch in Labs names them: how a person finds them by the words they would type.
// The command bar lists them as rows that open the app (frame/codingCommands.ts), and Settings search says in one line where they
// are (pages/settings/search.ts). Coding features that have a switch are found by labMoreWords.ts and the older words in search.ts.
// Pure words and ids. The tour of all of it is docs/apps/coding.md.

import * as MINI from "@mini/types/appIds";

// Written out, since Settings search reads this list without the rest of the shell (labs.ts brings it along). No imports.
const EDITOR_APP = MINI.editor, TERMINAL_APP = MINI.terminal;

export interface CodingFind {
  id: string;
  /** What it does, as the command bar names it. */
  title: string;
  /** Where it is, under the name. */
  sub: string;
  /** The same for Settings search, as a sentence: there is nothing to turn on. */
  say: string;
  app: string;
  icon: string;
  /** Lower case, two words or more where one alone means something else as well. */
  words: readonly string[];
  /** The switches that come closest, as rows of Settings › Labs. */
  labs: readonly string[];
}

export const CODING_FINDS: readonly CodingFind[] = [
  {
    id: "conflict", title: "Settle a merge conflict", sub: "Editor: open the file and press F8", app: EDITOR_APP, icon: "branch",
    say: "The Editor always helps with a merge conflict. Open the file and press F8.",
    words: ["merge conflict", "merge conflicts", "resolve conflicts", "settle a conflict", "git conflict", "rebase conflict"], labs: ["lab-commitfiles"],
  },
  {
    id: "place", title: "Open the line an error names", sub: "Editor: press Paste an error where no file is open", app: EDITOR_APP, icon: "code",
    say: "The Editor always does this. Press Paste an error where no file is open.",
    words: ["paste an error", "stack trace", "traceback", "error line", "open an error"], labs: ["lab-runerrors", "lab-openerrors"],
  },
  {
    id: "again", title: "Run the last command again", sub: "Terminal: More, or right-click", app: TERMINAL_APP, icon: "refresh",
    say: "Terminal always does this. It is in More, and in the right-click menu.",
    words: ["run again", "rerun", "re-run", "run the last command again", "repeat the last command"], labs: ["lab-repeatrun", "lab-afterfail"],
  },
  {
    id: "site", title: "Open the site you are running", sub: "Terminal: its bar shows the address while it runs", app: TERMINAL_APP, icon: "globe",
    say: "Terminal always shows the address of a site you run, with Open beside it.",
    words: ["localhost", "local site", "dev server", "open localhost", "preview my site"], labs: ["lab-localsite"],
  },
  {
    id: "port", title: "Find what uses a port", sub: "Terminal: its bar says so when a port is taken", app: TERMINAL_APP, icon: "warn",
    say: "Terminal always says when a port is already in use, and takes you to the session that has it.",
    words: ["port in use", "port already in use", "address already in use", "eaddrinuse", "port taken"], labs: [],
  },
  {
    id: "test", title: "Run one test or script from its file", sub: "Editor: the mark beside the line", app: EDITOR_APP, icon: "play",
    say: "The Editor always shows a mark beside each test and script. Press it to run that one.",
    words: ["run one test", "run a single test", "run this test"], labs: ["lab-runandfix"],
  },
  {
    id: "tests", title: "Go from a file to its tests", sub: "Editor: in More, while a file with code is open", app: EDITOR_APP, icon: "code",
    say: "The Editor always does this. It is in More while a file with code is open, and goes back from the tests too.",
    words: ["go to test", "go to tests", "go to its tests", "find the tests", "jump to test", "open the test file", "write tests", "unit tests"], labs: ["lab-runandfix"],
  },
];
