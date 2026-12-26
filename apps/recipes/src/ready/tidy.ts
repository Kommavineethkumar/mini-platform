// Ready-made recipes for notes and files: chores that need no AI model. Data only; core.ts lists them with the other built-in ones.
//
// The ones that keep a list keep one note for it and write their own part of it again each time, under one heading: a list
// from last week is of no use beside this week's, and what the person wrote in that note themselves stays. The version before
// is in the note's history, and "Undo this run" brings it back.
import type { Recipe, RecipeStep } from "../core";

const FILES = "dev.mini.files", NOTES = "dev.mini.notes", BROWSER = "dev.mini.browser", SYSMON = "dev.mini.sysmon";
/** Only when step 1 found something, by its count. */
export const IF_ANY: Pick<RecipeStep, "when"> = { when: { value: "{{steps.0.output.count}}", is: "some" } };
/** A list in a note of its own, written again each time. */
export const listNote = (title: string, label: string): RecipeStep =>
  ({ label, action: "notes.append.v1", input: { title, heading: "The latest list", text: "Looked on {{date}}.\n\n{{steps.0.output.text}}", replace: true }, ...IF_ANY });

type Ready = Omit<Recipe, "prompt" | "actions" | "mode" | "builtin"> & Partial<Pick<Recipe, "mode">>;
/** Steps only, allowed no more than its own steps, and in Ask: the most any of them does is change something in Mini. */
export const ready = (r: Ready): Recipe => ({ ...r, prompt: "", actions: [...new Set(r.steps.map((s) => s.action))], mode: r.mode ?? "ask", builtin: true });

export const TIDY: Recipe[] = [
  ready({
    id: "tidy-folder",
    title: "Tidy a folder",
    description: "Moves the loose files in a folder into folders by kind or by month. Undo puts them all back.",
    icon: "folder",
    category: "other",
    inputs: [
      { name: "folder", label: "Folder", type: "folder", required: true },
      { name: "by", label: "Sort by", type: "choice", options: ["Kind", "Month", "Kind and month"], default: "Kind", required: true },
    ],
    steps: [
      { label: "See what can go where", action: "files.tidy.plan.v1", input: { path: "{{folder}}", by: "{{by}}" } },
      { label: "Move the files", action: "files.tidy.apply.v1", input: { path: "{{folder}}", by: "{{by}}", expectedDigest: "{{steps.0.output.digest}}" }, ...IF_ANY },
    ],
    apps: [FILES],
    suggested: { kind: "days", days: [5], at: "17:00" },
  }),
  ready({
    id: "big-old-files",
    title: "Find big files I no longer use",
    description: "Lists the biggest files you haven’t changed for a while in one note. Nothing is moved or deleted.",
    icon: "search",
    category: "other",
    inputs: [
      { name: "folder", label: "Folder", type: "folder", required: true, default: "." },
      { name: "size", label: "At least", type: "choice", options: ["10 MB", "50 MB", "100 MB", "500 MB"], default: "50 MB", required: true },
      { name: "age", label: "Not changed for", type: "choice", options: ["30 days", "90 days", "180 days", "365 days"], default: "180 days", required: true },
    ],
    steps: [
      { label: "Look for big files", action: "files.large.v1", input: { path: "{{folder}}", minMb: "{{size}}", olderThanDays: "{{age}}", limit: 50 } },
      listNote("Big files I no longer use", "Write them in one note"),
    ],
    apps: [FILES, NOTES],
    suggested: { kind: "days", days: [0], at: "10:00" },
  }),
  ready({
    id: "backup-notes",
    title: "Back up my notes to a folder",
    description: "Saves your notes as text files in a new folder with today’s date. Your notes stay as they are.",
    icon: "download",
    category: "notes",
    inputs: [
      { name: "changed", label: "Notes changed", type: "choice", options: ["Any time", "Last 30 days", "Last 7 days"], default: "Any time", required: true },
      { name: "folder", label: "Keep the backups in", type: "folder", required: true, default: "Backups/Notes" },
    ],
    steps: [
      { label: "Read the notes", action: "notes.backup.v1", input: { changed: "{{changed}}", limit: 2000, sayWhatIsLeft: true } },
      { label: "Save them as files", action: "files.write.many.v1", input: { folder: "{{folder}}/{{today}}", files: "{{steps.0.output.files}}" }, ...IF_ANY },
    ],
    apps: [NOTES, FILES],
    suggested: { kind: "days", days: [0], at: "18:00" },
  }),
  ready({
    id: "open-todos",
    title: "All my open to-dos in one note",
    description: "Gathers the unticked to-dos from all your notes in the note “Open to-dos”, and keeps it up to date.",
    icon: "check",
    category: "notes",
    inputs: [],
    steps: [
      { label: "Find the open to-dos", action: "notes.todos.open.v1", input: { limit: 500 } },
      { label: "Write them in “Open to-dos”", action: "notes.append.v1", input: { title: "Open to-dos", heading: "In my notes", text: "{{steps.0.output.text}}", replace: true } },
    ],
    apps: [NOTES],
    suggested: { kind: "daily", at: "08:00" },
  }),
  ready({
    id: "forgotten-todos",
    title: "To-dos I forgot",
    description: "Lists the open to-dos in notes you haven’t touched for a while, in one note.",
    icon: "clock",
    category: "notes",
    inputs: [{ name: "age", label: "In notes not changed for", type: "choice", options: ["14 days", "30 days", "60 days"], default: "30 days", required: true }],
    steps: [
      { label: "Find old open to-dos", action: "notes.todos.open.v1", input: { olderThanDays: "{{age}}", limit: 80 } },
      listNote("To-dos I forgot", "Write them in one note"),
    ],
    apps: [NOTES],
    suggested: { kind: "days", days: [1], at: "09:00" },
  }),
  ready({
    id: "daily-log",
    title: "Add to today’s log",
    description: "Adds a line with the time under today’s date in the note “Daily log”.",
    icon: "edit",
    category: "notes",
    inputs: [{ name: "text", label: "What to write down", type: "text", required: true, placeholder: "What you did, or want to remember" }],
    steps: [{ label: "Add it to “Daily log”", action: "notes.append.v1", input: { title: "Daily log", heading: "{{date}}", text: "- {{time}} {{text}}" } }],
    apps: [NOTES],
  }),
  ready({
    id: "old-notes",
    title: "Notes I haven’t changed for a long time",
    description: "Lists them in one note with a link to each, the oldest first, so you can go through them. Pinned notes are left out.",
    icon: "history",
    category: "notes",
    inputs: [{ name: "age", label: "Not changed for", type: "choice", options: ["90 days", "180 days", "365 days"], default: "180 days", required: true }],
    steps: [
      { label: "Find old notes", action: "notes.unchanged.v1", input: { olderThanDays: "{{age}}", limit: 100 } },
      listNote("Old notes to look through", "Write them in one note"),
    ],
    apps: [NOTES],
  }),
  ready({
    id: "save-note-as-file",
    title: "Save a note as a file",
    description: "Saves one note as a text file in a folder. A file that is there already is never replaced.",
    icon: "download",
    category: "notes",
    inputs: [
      { name: "note", label: "Note", type: "note", required: true },
      { name: "folder", label: "Save in", type: "folder", required: true, default: "Saved notes" },
    ],
    steps: [
      { label: "Read the note", action: "notes.export.v1", input: { id: "{{note}}" } },
      { label: "Save it as a file", action: "files.write.many.v1", input: { folder: "{{folder}}", files: [{ name: "{{steps.0.output.fileName}}", content: "{{steps.0.output.text}}" }] } },
    ],
    apps: [NOTES, FILES],
  }),
  ready({
    id: "checklist-again",
    title: "Start a checklist again",
    description: "Makes a new copy of a note with every box unticked and today’s date in its title.",
    icon: "refresh",
    category: "notes",
    inputs: [{ name: "note", label: "Checklist", type: "note", required: true }],
    steps: [{ label: "Copy it with the boxes unticked", action: "notes.copy.v1", input: { id: "{{note}}", addToTitle: "{{date}}", todos: "unticked" } }],
    apps: [NOTES],
    suggested: { kind: "days", days: [1], at: "08:00" },
  }),
  ready({
    id: "carry-open-todos",
    title: "Go on with what is still open",
    description: "Makes a new copy of a note with today’s date and without the to-dos you ticked.",
    icon: "right",
    category: "notes",
    inputs: [{ name: "note", label: "Note", type: "note", required: true }],
    steps: [
      { label: "Find what is still open", action: "notes.todos.open.v1", input: { noteId: "{{note}}" } },
      { label: "Copy it without the ticked ones", action: "notes.copy.v1", input: { id: "{{note}}", addToTitle: "{{date}}", todos: "openOnly" }, ...IF_ANY },
    ],
    apps: [NOTES],
  }),
  ready({
    id: "copy-folder-today",
    title: "Make a dated copy of a folder",
    description: "Copies a folder with all that is in it, with today’s date in its name, beside the first one.",
    icon: "copy",
    category: "other",
    inputs: [{ name: "folder", label: "Folder", type: "folder", required: true }],
    steps: [{ label: "Copy the folder", action: "files.copy.v1", input: { path: "{{folder}}", addToName: "{{today}}" } }],
    apps: [FILES],
  }),
  ready({
    id: "copy-file-today",
    title: "Make a dated copy of a file",
    description: "Keeps the file as it is now under a name with today’s date, before you go on with it.",
    icon: "copy",
    category: "other",
    inputs: [{ name: "file", label: "File", type: "path", required: true, placeholder: "docs/plan.md" }],
    steps: [{ label: "Copy the file", action: "files.copy.v1", input: { path: "{{file}}", addToName: "{{today}}" } }],
    apps: [FILES],
  }),
  // The next three take several things at once (an input for several), so one run does it and one Undo takes it back.
  ready({
    id: "files-to-folder",
    title: "Copy these files into a new folder",
    description: "Makes a folder with today’s date in its name and copies the files you pick into it. The files themselves stay where they are.",
    icon: "folder",
    category: "other",
    inputs: [
      { name: "files", label: "Files", type: "path", multiline: true, required: true, placeholder: "docs/plan.md" },
      { name: "name", label: "Name of the folder", type: "text", required: true, default: "Copies" },
    ],
    steps: [
      // All of them, so that a run says how many it did not come to and the next one can go on (../eachRest.ts).
      { label: "Read your list", action: "recipes.text.lines.v1", input: { text: "{{files}}", limit: 1000 } },
      { label: "Make the folder", action: "files.folder.create.v1", input: { path: "{{name}} {{today}}", ifTaken: "number" }, ...IF_ANY },
      { label: "Copy the files", action: "files.copy.v1", input: { path: "{{item}}", to: "{{steps.1.output.path}}" }, each: "{{steps.0.output.items}}", onFail: "carry" },
    ],
    apps: [FILES],
  }),
  ready({
    id: "files-list-note",
    title: "List these files in a note",
    description: "Writes a new note with the place of each file you pick, one on each line, to tick off or to share.",
    icon: "list",
    category: "other",
    inputs: [{ name: "files", label: "Files", type: "path", multiline: true, required: true, placeholder: "docs/plan.md" }],
    steps: [
      { label: "Read your list", action: "recipes.text.lines.v1", input: { text: "{{files}}", limit: 1000 } },
      // All of them: a run takes no longer list than fits one note (../longList.ts).
      { label: "Put it in words", action: "recipes.text.list.v1", input: { items: "{{steps.0.output.items}}", line: "- [ ] {{item}}", limit: 1000 } },
      { label: "Write the note", action: "notes.create.v1", input: { text: "Files, {{date}} at {{time}}\n\n{{steps.1.output.text}}" }, ...IF_ANY },
    ],
    apps: [NOTES],
  }),
  ready({
    id: "bookmarks-to-note",
    title: "Make a reading list of these bookmarks",
    description: "Writes the bookmarks you pick as links in one new note, by folder.",
    icon: "bookmark",
    category: "browser",
    inputs: [{ name: "pages", label: "Bookmarked pages", type: "url", multiline: true, required: true }],
    steps: [
      { label: "Read your list", action: "recipes.text.lines.v1", input: { text: "{{pages}}", kind: "web address" } },
      { label: "Find those bookmarks", action: "browser.bookmarks.list.v1", input: { urls: "{{steps.0.output.items}}" } },
      { label: "Write the note", action: "notes.create.v1", input: { text: "Reading list, {{date}}\n\n{{steps.1.output.text}}" }, when: { value: "{{steps.1.output.count}}", is: "some" } },
    ],
    apps: [BROWSER, NOTES],
  }),
  ready({
    id: "folder-list",
    title: "List what is in a folder",
    description: "Writes the folders and files in it, with when each file changed, under today’s date in a note.",
    icon: "list",
    category: "other",
    inputs: [{ name: "folder", label: "Folder", type: "folder", required: true }],
    steps: [
      { label: "Look in the folder", action: "files.list.v1", input: { path: "{{folder}}" } },
      { label: "Put its folders in a list", action: "recipes.text.list.v1", input: { items: "{{steps.0.output.entries}}", where: { field: "kind", is: "equals", value: "dir" }, line: "- {{item.name}}", empty: "None.", limit: 100 } },
      { label: "Put its files in a list", action: "recipes.text.list.v1", input: { items: "{{steps.0.output.entries}}", where: { field: "kind", is: "equals", value: "file" }, line: "- {{item.name}}, changed {{item.mtime}}", dateFields: ["mtime"], empty: "None.", limit: 150 } },
      { label: "Write it in a note", action: "notes.append.v1", input: { title: "What is in {{steps.0.output.name}}", heading: "{{date}}", at: "top", replace: true, text: "Folders ({{steps.1.output.count}})\n\n{{steps.1.output.text}}\n\nFiles ({{steps.2.output.count}})\n\n{{steps.2.output.text}}" }, when: { value: "{{steps.0.output.entries}}", is: "some" } },
    ],
    apps: [FILES, NOTES],
  }),
  // Offered from System Monitor, filled in (apps/sysmon/src/core/watch.ts names it and its choices).
  ready({
    id: "mini-size",
    title: "Tell me when Mini takes too much",
    description: "Looks at the disk space and memory Mini itself takes, and shows a message only when it is more than you allow.",
    icon: "bell",
    category: "other",
    inputs: [
      { name: "disk", label: "Most disk space", type: "choice", options: ["5 GB", "10 GB", "20 GB", "50 GB", "100 GB"], default: "10 GB", required: true },
      { name: "memory", label: "Most of this computer’s memory", type: "choice", options: ["25 percent", "50 percent", "75 percent"], default: "50 percent", required: true },
    ],
    steps: [
      { label: "See what Mini takes", action: "sysmon.check.v1", input: { diskGb: "{{disk}}", memoryPercent: "{{memory}}" } },
      { label: "Show the message", action: "platform.notify.v1", input: { text: "{{steps.0.output.text}}" }, ...IF_ANY },
    ],
    apps: [SYSMON],
    suggested: { kind: "days", days: [1], at: "09:00" },
  }),
];
