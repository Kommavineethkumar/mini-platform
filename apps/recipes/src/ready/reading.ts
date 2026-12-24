// Ready-made recipes for what a person reads in Articles: the pages they saved and have not finished, and what they highlighted.
// Data only; core.ts lists them with the other built-in ones. They need no AI model and send nothing.
//
// Articles gives these to recipes only once the person turned that on there, and only for a run they started (../privateReads.ts).
// With nothing to read or nothing highlighted no note is written, and the run says so.
import type { Recipe } from "../core";
import { IF_ANY, listNote, ready } from "./tidy";

const ARTICLES = "dev.mini.articles", NOTES = "dev.mini.notes";

export const READING: Recipe[] = [
  ready({
    id: "to-read-this-week",
    title: "What to read this week",
    description: "A few pages you saved in Articles and have not finished, as links in one note. The oldest come first.",
    icon: "reader",
    category: "browser",
    inputs: [{ name: "pages", label: "How many pages", type: "choice", options: ["3", "5", "10", "20"], default: "5", required: true }],
    steps: [
      { label: "Find what you have left to read", action: "articles.recipes.unread.v1", input: { limit: "{{pages}}" } },
      listNote("What to read this week", "Write them in one note"),
    ],
    apps: [ARTICLES, NOTES],
    suggested: { kind: "days", days: [1], at: "08:30" },
  }),
  ready({
    id: "highlights-this-week",
    title: "My highlights from this week",
    description: "What you highlighted in Articles in the last 7 days, in the note “My highlights”. The newest week is on top.",
    icon: "edit",
    category: "browser",
    inputs: [],
    steps: [
      { label: "Find what you highlighted", action: "articles.recipes.highlights.v1", input: { days: 7 } },
      { label: "Add them to “My highlights”", action: "notes.append.v1", input: { title: "My highlights", heading: "Week up to {{today}}", at: "top", replace: true, text: "{{steps.0.output.text}}" }, ...IF_ANY },
    ],
    apps: [ARTICLES, NOTES],
    suggested: { kind: "days", days: [0], at: "18:30" },
  }),
];
