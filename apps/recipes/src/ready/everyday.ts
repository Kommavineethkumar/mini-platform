// Ready-made recipes for the everyday apps that had none, or only one, of their own: Flashcards, Habits, Belongings, Spending and
// Shared costs. They need no AI model. Data only; core.ts lists them with the other built-in ones.
//
// As in home.ts they pay, send and order nothing, and what they write is a note, a file of its own or cards that Undo takes out
// again. Articles, the Reader and People give what they hold to the person alone, not to another app, so nothing here asks them;
// Tables and Canvas have nothing to read while their view is closed. A file these make (.csv) opens in Tables.
import type { Recipe } from "../core";
import { IF_ANY, listNote, ready } from "./tidy";

const NOTES = "dev.mini.notes", FILES = "dev.mini.files", FLASHCARDS = "dev.mini.flashcards", HABITS = "dev.mini.habits", BELONGINGS = "dev.mini.belongings", SPENDING = "dev.mini.spending", SHARED = "dev.mini.sharedcosts";

export const EVERYDAY: Recipe[] = [
  ready({
    id: "note-to-flashcards",
    title: "Make flashcards from a note",
    description: "Turns each line like “hola - hello” into a card, in a deck named after the note. The note stays as it is.",
    icon: "layers",
    category: "notes",
    inputs: [{ name: "note", label: "Note", type: "note", required: true }],
    steps: [
      { label: "Read the note", action: "notes.get.v1", input: { id: "{{note}}" } },
      { label: "Find the cards in it", action: "flashcards.cards.read.v1", input: { text: "{{steps.0.output.note.text}}", title: "{{steps.0.output.note.title}}" } },
      { label: "Add the cards", action: "flashcards.cards.add.v1", input: { deck: "{{steps.1.output.deck}}", cards: "{{steps.1.output.cards}}" }, when: { value: "{{steps.1.output.count}}", is: "some" } },
    ],
    apps: [NOTES, FLASHCARDS],
  }),
  ready({
    id: "flashcards-ready",
    title: "Tell me when flashcards are ready",
    description: "Shows a short message with how many cards are ready to review. On a day with none it stays quiet.",
    icon: "bell",
    category: "other",
    inputs: [],
    steps: [
      { label: "See what is ready", action: "flashcards.due.v1", input: {} },
      { label: "Show the message", action: "platform.notify.v1", input: { text: "Flashcards ready to review: {{steps.0.output.ready}}" }, when: { value: "{{steps.0.output.ready}}", is: "some" } },
    ],
    apps: [FLASHCARDS],
    suggested: { kind: "daily", at: "18:00" },
  }),
  ready({
    id: "habits-in-log",
    title: "Add today’s habits to my daily log",
    description: "Puts the habits you did today in the note “Daily log”, under today’s date.",
    icon: "edit",
    category: "other",
    inputs: [],
    steps: [
      { label: "Look at today’s habits", action: "habits.today.v1", input: {} },
      { label: "List the ones you did", action: "recipes.text.list.v1", input: { items: "{{steps.0.output.habits}}", where: { field: "today.state", is: "equals", value: "done" }, line: "  - {{item.name}}" } },
      { label: "Add them to “Daily log”", action: "notes.append.v1", input: { title: "Daily log", heading: "{{today}}", text: "- {{time}} Habits, {{steps.0.output.text}}\n{{steps.1.output.text}}" }, when: { value: "{{steps.1.output.count}}", is: "some" } },
    ],
    apps: [HABITS, NOTES],
    suggested: { kind: "daily", at: "21:00" },
  }),
  ready({
    id: "who-owes-whom",
    title: "Who owes whom",
    description: "The payments that would make everyone even, for all your groups, in one note. It moves no money and tells nobody.",
    icon: "users",
    category: "other",
    inputs: [],
    steps: [
      { label: "Work out who owes whom", action: "sharedcosts.owed.v1", input: {} },
      listNote("Who owes whom", "Write it in one note"),
    ],
    apps: [SHARED, NOTES],
    suggested: { kind: "days", days: [0], at: "18:00" },
  }),
  ready({
    id: "spending-to-file",
    title: "Save my spending as a file",
    description: "Everything in Spending in one file with today’s date, to keep or to open in Tables. Nothing in Spending changes.",
    icon: "download",
    category: "other",
    inputs: [{ name: "folder", label: "Save in", type: "folder", required: true, default: "Backups/Spending" }],
    steps: [
      { label: "Read your spending", action: "spending.export.v1", input: {} },
      { label: "Save the file", action: "files.write.many.v1", input: { folder: "{{folder}}", files: [{ name: "Spending {{today}}.csv", content: "{{steps.0.output.csv}}" }] }, when: { value: "{{steps.0.output.rows}}", is: "some" } },
    ],
    apps: [SPENDING, FILES],
  }),
  ready({
    id: "belongings-to-file",
    title: "List my belongings for the insurance",
    description: "Name, serial number, day bought and price of each thing in one file, to keep in a safe place or send to an insurer yourself.",
    icon: "shield",
    category: "other",
    inputs: [{ name: "folder", label: "Save in", type: "folder", required: true, default: "Backups/Belongings" }],
    steps: [
      { label: "Read your belongings", action: "belongings.insurance.v1", input: {} },
      { label: "Save the file", action: "files.write.many.v1", input: { folder: "{{folder}}", files: [{ name: "Belongings {{today}}.csv", content: "{{steps.0.output.csv}}" }] }, ...IF_ANY },
    ],
    apps: [BELONGINGS, FILES],
  }),
];
