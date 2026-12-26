// What a new note can start from: the text, today's date in it, and where the caret goes. The first three are offered as cards
// while there are no notes at all (FirstNote.tsx); every one of them stays in "Start from a template…" (EditorMenus.tsx).
// Pure: no UI, no SDK.
import { homeWeek } from "@mini/types/region";

/** A note to begin with, and where in it the person starts writing. Never a selection: selected words bring up Mini's menu for them. */
export interface StartNote { text: string; caret: number }
export interface Starter { id: string; label: string; icon: string; /** Said under the label on a card. */ about: string; make(now: Date, locale?: string): StartNote }

const day = (d: Date, locale?: string) => d.toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
/** The first day of `now`'s week, as the person's weeks begin, at noon so a clock change never moves it. */
const weekOf = (now: Date, locale?: string) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 7 - homeWeek(locale).first) % 7), 12);

/** `|` marks the caret, and goes; without one it is at the end. */
function withCaret(marked: string): StartNote {
  const at = marked.indexOf("|");
  return at < 0 ? { text: marked, caret: marked.length } : { text: marked.slice(0, at) + marked.slice(at + 1), caret: at };
}

/** The three an empty library offers. */
export const FIRST_STARTERS: readonly Starter[] = [
  {
    id: "meeting", label: "Meeting notes", icon: "users", about: "Who, what was decided, who does what",
    make: (now, locale) => withCaret(`# Meeting · ${day(now, locale)}\n\nWith: |\n\n## To talk about\n- \n\n## Decided\n- \n\n## To do\n- [ ] `),
  },
  {
    id: "week", label: "Things to do this week", icon: "check", about: "What must happen, and what can wait",
    make: (now, locale) => withCaret(`# Week of ${weekOf(now, locale).toLocaleDateString(locale, { day: "numeric", month: "long" })}\n\n## Must happen\n- [ ] |\n- [ ] \n- [ ] \n\n## If there is time\n- [ ] \n\n## Waiting for someone\n- [ ] `),
  },
  {
    id: "project", label: "A page about a project", icon: "folder", about: "The aim, next steps and links in one place",
    make: (now, locale) => withCaret(`# Project: |\n\nStarted ${now.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" })}\n\n## What done looks like\n- \n\n## Next steps\n- [ ] \n\n## People\n- \n\n## Links\n- `),
  },
];

/** The rest of the menu. */
export const MORE_STARTERS: readonly Starter[] = [
  { id: "todo", label: "To-do list", icon: "list", about: "", make: () => withCaret("# To-do\n\n- [ ] |\n- [ ] \n- [ ] ") },
  { id: "journal", label: "Daily journal", icon: "edit", about: "", make: (now, locale) => withCaret(`# Journal · ${now.toLocaleDateString(locale, { month: "short", day: "numeric" })}\n\n`) },
];
