// Ready-made routines that read what a document says (Labs, `labsReadInside`; docs/design/recipes-read-inside.md). Data, in the same
// shape as starts.ts and checked by the same test. None of them needs a window open, none sends anything out or deletes anything,
// and what could not be read or told for certain is left where it is and said in a note.
import type { Start } from "./starts";

const NOTES = "dev.mini.notes", FILES = "dev.mini.files";
const FILE = { name: "path", label: "File", type: "path", required: true } as const;
const READ = { label: "Read the file", action: "files.text.read.v1", input: { path: "{{path}}" } } as const;
const FIND = { label: "Find the date, amount and sender", action: "recipes.text.find.v1", input: { text: "{{steps.0.output.text}}", what: ["date", "sender", "amount"] } };

export const DOCUMENT_STARTS: readonly Start[] = [
  {
    id: "file-invoices",
    title: "File each invoice by who it is from",
    when: { on: "file", match: "*.pdf, *.docx" },
    what: "an invoice",
    eventInputs: { path: "path", folder: "folder" },
    folder: "Invoices",
    // Undo puts a file back where files arrive, and that is an arrival. The folders it goes into are one down, which is not watched.
    tip: "An invoice that does not clearly say all three stays where it is, with a line in a note. To put files back, pause the routine first, then undo the run.",
    recipe: {
      id: "file-invoice-by-sender",
      title: "File an invoice by who it is from",
      description: "Reads the date, the sender and the total on an invoice, names the file after them, like “2026-12-24 Acme 120.00 EUR”, and puts it in a folder for that sender. No AI is used.",
      icon: "folder",
      category: "other",
      inputs: [FILE, { name: "folder", label: "Make the folders in", type: "folder", required: true }, { name: "note", label: "Note for the ones that stay", type: "text", required: true, default: "Invoices to file by hand" }],
      prompt: "",
      steps: [
        READ, FIND,
        { label: "Name it and put it in its folder", action: "files.move.v1", input: { path: "{{path}}", to: "{{folder}}/{{steps.1.output.folder}}", name: "{{steps.1.output.name}}", makeFolder: true }, when: { value: "{{steps.1.output.complete}}", is: "some" } },
        { label: "Say which one stayed", action: "notes.append.v1", input: { title: "{{note}}", text: "- [ ] {{path}} stayed where it was. {{steps.0.output.note}} {{steps.1.output.note}}" }, when: { value: "{{steps.1.output.complete}}", is: "none" } },
      ],
      apps: [FILES, NOTES],
      actions: ["files.text.read.v1", "recipes.text.find.v1", "files.move.v1", "notes.append.v1"],
      mode: "ask",
    },
  },
  {
    id: "bills-list",
    title: "Keep a list of my bills",
    when: { on: "file", match: "*.pdf, *.docx" },
    what: "a bill",
    eventInputs: { path: "path" },
    folder: "Bills",
    recipe: {
      id: "bill-to-list",
      title: "Add a bill to a list",
      description: "One line in a note for each bill, newest first: its date, who it is from and the total. What it does not clearly say is marked as not found. The file stays where it is. No AI is used.",
      icon: "list",
      category: "other",
      inputs: [FILE, { name: "note", label: "Note to add it to", type: "text", required: true, default: "My bills" }],
      prompt: "",
      steps: [
        READ, FIND,
        { label: "Add a line", action: "notes.append.v1", input: { title: "{{note}}", at: "top", text: "- {{steps.1.output.line}} ({{steps.0.output.name}})" }, when: { value: "{{steps.0.output.text}}", is: "some" } },
        { label: "Say why it could not be read", action: "notes.append.v1", input: { title: "{{note}}", at: "top", text: "- {{steps.0.output.name}}: {{steps.0.output.note}}" }, when: { value: "{{steps.0.output.text}}", is: "none" } },
      ],
      apps: [FILES, NOTES],
      actions: ["files.text.read.v1", "recipes.text.find.v1", "notes.append.v1"],
      mode: "ask",
    },
  },
  {
    id: "summarise-documents",
    title: "Summarise each document that arrives",
    when: { on: "file", match: "*.pdf, *.docx, *.pptx" },
    what: "a document",
    eventInputs: { path: "path" },
    folder: "To read",
    tip: "The words of each document go to the AI service your Agent uses. One with no text in it, such as a scan, is not sent.",
    recipe: {
      id: "summarise-document",
      title: "Summarise a document",
      description: "The agent gets what the document says and saves a short note: what it is, the main points, and what it asks of you by when.",
      icon: "reader",
      category: "notes",
      inputs: [FILE],
      prompt:
        "document_text holds what a file of mine says: {{path}}. Save one note with notes.create.v1 about it. Its first line is the document's own title, or the name of the file if it has none. Then one sentence on what it is and who it is from, the main points in at most five bullets, and, only if it asks something of me, a heading To-dos with one \"- [ ]\" line for each, with the day it is due. End with the file's path. Write only what the document says, in the language it is written in. If its note says that some of it was left out, say so in the note.",
      steps: [READ],
      apps: [FILES, NOTES],
      actions: ["files.text.read.v1", "notes.create.v1"],
      mode: "ask",
    },
  },
];
