// The coding keys in the Editor's "Keyboard shortcuts": what each does, other words for it, and the switches in Labs it comes with
// (any one of them is enough). The keys are taken where the features live (run/useRun.ts, gitchanges/, commit/, names/, changes/). No imports.
import type { KeyRow } from "./list";

export interface CodingKeyRow extends KeyRow {
  /** Other words a person would look for. */
  words?: string;
  /** Manifest settings: works while one of them is on. Absent: always. */
  labs?: readonly string[];
  /** The name in Labs of the switch to turn on for it. */
  lab?: string;
}

export const CODING_KEYS: readonly CodingKeyRow[] = [
  { does: "Run a command of this project", keys: "Shift+F9", words: "tests test what i changed lint build script start npm", labs: ["labsRun"], lab: "Run and fix" },
  { does: "Run it again", keys: "F9", words: "rerun repeat command tests", labs: ["labsRun"], lab: "Run and fix" },
  { does: "Next error from your last run, or the one before", keys: "F8 Shift+F8", words: "go to failed tests fix type compile problem", labs: ["labsRunErrors", "labsRun"], lab: "Errors from your last run, in the code" },
  { does: "Go to a file's tests, or from tests to the code", keys: "Shift+Alt+T", words: "test spec unit jump switch between implementation" },
  { does: "Changed files", keys: "Shift+Alt+G", words: "git diff status review changes since your last commit", labs: ["labsGitChanges"], lab: "Changes since your last commit" },
  { does: "Review and commit", keys: "Shift+Alt+C", words: "git stage commit message push send stash set aside discard put back changes", labs: ["labsCommit"], lab: "Review and commit" },
  { does: "Next file in Changes, or the one before", keys: "Alt+Down Alt+Up", words: "git review commit list", labs: ["labsCommit"], lab: "Review and commit" },
  { does: "Tick or untick the file in Changes", keys: "Space", words: "git stage unstage", labs: ["labsCommit"], lab: "Review and commit" },
  { does: "Commit what is ticked", keys: "Mod+Enter", words: "git message", labs: ["labsCommit"], lab: "Review and commit" },
  { does: "Next change in this file, or the one before", keys: "Alt+F5 Shift+Alt+F5", words: "git diff", labs: ["labsChanges", "labsGitChanges"], lab: "Changes since your last commit" },
  { does: "Go to where a name is defined", keys: "F12", words: "jump definition function symbol", labs: ["labsNames"], lab: "Go to where a name is defined" },
  { does: "See everywhere a name is used", keys: "Shift+F12", words: "find references uses symbol", labs: ["labsNames"], lab: "Go to where a name is defined" },
  { does: "Find a name in the project", keys: "Mod+T", words: "symbol function class", labs: ["labsNames"], lab: "Go to where a name is defined" },
  { does: "Go to a part of the file", keys: "Mod+Shift+O", words: "outline symbols function heading", labs: ["labsParts"], lab: "Go to a part of the file" },
  { does: "Show a value when it runs, or take its line out", keys: "Shift+Alt+V", words: "print console.log debug log variable inspect watch", labs: ["labsSeeValue"], lab: "See a value when it runs" },
  { does: "Work on a task of your board", keys: "Shift+Alt+J", words: "board todo ticket issue", labs: ["labsTask"], lab: "Work on a task" },
  { does: "Why the line you are on is here", keys: "Shift+Alt+W", words: "git blame annotate history commit who wrote", labs: ["labsLineStory"], lab: "The story of a line" },
  { does: "To-dos in the code", keys: "Shift+Alt+D", words: "todo fixme hack tasks comments", labs: ["labsCodeTodos"], lab: "To-dos in your code" },
  { does: "Format document", keys: "Shift+Alt+F", words: "prettier tidy indent code" },
  { does: "Say what should change, or be written here", keys: "Mod+Shift+I", words: "ai rewrite edit generate ask inline", labs: ["labsSayEdit"], lab: "Change code by saying so" },
  { does: "Ask the Agent to explain the selection", keys: "Shift+Alt+E", words: "what this code does" },
  { does: "Ask the Agent to review the selection", keys: "Mod+Shift+R", words: "bugs code review" },
  { does: "Ask the Agent to fix the selection", keys: "Mod+Shift+X", words: "bugs correct error" },
];
/** Other words for rows of the Editor's own list (list.ts), by what they do. */
export const MORE_WORDS: Readonly<Record<string, string>> = {
  "Next merge conflict or error, or the one before": "git resolve settle rebase",
  "Next place from a pasted error, or the one before": "stack trace traceback line",
  "Find in files": "search project grep",
  "Open a file": "quick open go to",
  "Heading 1 to 4, or plain text": "markdown title style paragraph",
  "List, numbered list or tasks": "markdown bullets checklist to-do",
  "Link to a file by its name": "markdown wiki link page",
  "Item in a list further in or out; next cell of a table, or the one before": "markdown indent outdent nest",
};
