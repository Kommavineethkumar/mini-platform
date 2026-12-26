// The prompts that come with Mini, in everyday words. They wait in the library and under "/" once a word of one is typed; using one
// changes nothing, and a copy is the person's own to change. Order is the order they are shown in.
import type { PromptBlank } from "./types";

export interface PromptStarter { id: string; name: string; title: string; folder: string; words: string; blanks: PromptBlank[] }

const starter = (name: string, title: string, folder: string, words: string, blanks: PromptBlank[]): PromptStarter => ({ id: `ready:${name}`, name, title, folder, words, blanks });

export const PROMPT_STARTERS: readonly PromptStarter[] = [
  starter("reply-kindly", "Reply to a message", "Writing",
    "Write a reply to this message:\n\n{{Their message}}\n\nWhat I want to say: {{What you want to say}}\nTone: {{Tone}}\n\nKeep it short, answer everything they asked, and leave a gap in [brackets] for anything you do not know.",
    [{ name: "Their message", kind: "long" }, { name: "What you want to say", kind: "text", optional: true }, { name: "Tone", kind: "choice", options: ["Warm", "Formal", "Short and direct"], start: "Warm" }]),
  starter("say-it-better", "Say it more clearly", "Writing",
    "Rewrite this so it is easier to read. Keep my meaning and every fact, use plain words, and make it {{Length}}.\n\n{{Your text}}\n\nThen list in one line what you changed.",
    [{ name: "Length", kind: "choice", options: ["about as long", "half as long", "one paragraph"], start: "about as long" }, { name: "Your text", kind: "long" }]),
  starter("translate-naturally", "Translate naturally", "Writing",
    "Translate this into {{Language}}, the way a native speaker would say it to {{Who it is for}}.\n\n{{Your text}}\n\nIf a phrase has no good match, say so under the translation.",
    [{ name: "Language", kind: "text", start: "Spanish" }, { name: "Who it is for", kind: "choice", options: ["a friend", "a colleague", "a customer"], start: "a colleague" }, { name: "Your text", kind: "long" }]),
  starter("get-ready-for-a-meeting", "Get ready for a meeting", "Work",
    "Help me get ready for {{Meeting}}.\n\nWhat I want from it: {{What you want from it}}\n\nLook up what I have on this in my notes and tasks. Then give me:\n1. The background in five lines\n2. Three questions to ask\n3. What I should decide or bring",
    [{ name: "Meeting", kind: "event" }, { name: "What you want from it", kind: "text", optional: true }]),
  starter("notes-to-actions", "Turn meeting notes into actions", "Work",
    "Read {{Note}} and list what was agreed.\n\nFor each action give who does it, what, and by when. Put what is still open under its own heading, and say where a name or a day is missing. Do not make anything up.",
    [{ name: "Note", kind: "note" }]),
  starter("weekly-update", "Write my weekly update", "Work",
    "Write my update for the week ending {{Week ending}}, for {{Who reads it}}.\n\nWhat I worked on:\n{{What you worked on}}\n\nStart with the one thing they should know. Then done, next, and where I need help. At most {{Length}}.",
    [{ name: "Week ending", kind: "date", start: "today" }, { name: "Who reads it", kind: "text", start: "my team" }, { name: "What you worked on", kind: "long" }, { name: "Length", kind: "choice", options: ["100 words", "200 words", "one page"], start: "100 words" }]),
  starter("break-down-a-task", "Break a task into steps", "Planning",
    "Break {{Task}} into small steps I can do in under an hour each.\n\nIt has to be done by {{Finished by}}.\n\nPut the steps in order, say which one to start with today, and point out anything I have to wait for someone else on.",
    [{ name: "Task", kind: "task" }, { name: "Finished by", kind: "date", optional: true }]),
  starter("plan-my-day", "Plan my day", "Planning",
    "Plan {{Day}} for me. Look at my schedule and my open tasks.\n\nWhat matters most: {{What matters most}}\nMy energy: {{Energy}}\n\nGive me a simple plan with times, leave room between things, and tell me what can wait.",
    [{ name: "Day", kind: "date", start: "today" }, { name: "What matters most", kind: "text", optional: true }, { name: "Energy", kind: "choice", options: ["Low", "Normal", "High"], start: "Normal" }]),
  starter("help-me-decide", "Help me decide", "Planning",
    "I have to choose: {{The choice}}\n\nWhat matters to me: {{What matters to you}}\n\nCompare the options in a short table, say what I may be missing, and tell me which you would pick and why. Ask me first if one fact would change your answer.",
    [{ name: "The choice", kind: "text" }, { name: "What matters to you", kind: "text", optional: true }]),
  starter("plan-a-trip", "Plan a trip", "Home",
    "Plan a trip to {{Where}} from {{First day}} to {{Last day}}.\n\nWho is going: {{Who is going}}\nPace: {{Pace}}\nBudget: {{Budget}}\n\nGive me one plan for each day with places close to each other, and what to book early.",
    [{ name: "Where", kind: "text" }, { name: "First day", kind: "date" }, { name: "Last day", kind: "date" }, { name: "Who is going", kind: "text", optional: true }, { name: "Pace", kind: "choice", options: ["Slow", "Balanced", "Full"], start: "Balanced" }, { name: "Budget", kind: "text", optional: true }]),
  starter("dinner-from-what-i-have", "Dinner from what I have", "Home",
    "I have {{What you have}}. Suggest three dinners I can make in {{Time}}, for {{How many}} people.\n\nNot allowed: {{What to leave out}}\n\nSay what each one still needs from the shop. Give the full steps for the one you like best.",
    [{ name: "What you have", kind: "text" }, { name: "Time", kind: "choice", options: ["20 minutes", "40 minutes", "an hour"], start: "40 minutes" }, { name: "How many", kind: "text", start: "2" }, { name: "What to leave out", kind: "text", optional: true }]),
  starter("explain-simply", "Explain it simply", "Learning",
    "Explain {{Subject}} to me as if I am {{Who you are}}.\n\nStart with one everyday example, then the idea itself, then where people get it wrong. End with two questions so I can check that I understood.",
    [{ name: "Subject", kind: "text" }, { name: "Who you are", kind: "choice", options: ["new to it", "ten years old", "good at it already"], start: "new to it" }]),
  starter("learn-in-a-month", "Learn something in a month", "Learning",
    "Make me a four week plan to learn {{What to learn}}. I have {{Time a day}} a day and start on {{Start day}}.\n\nEach week: one goal, what to practise, and how I can tell that it worked. Keep the first day so easy that I will do it.",
    [{ name: "What to learn", kind: "text" }, { name: "Time a day", kind: "choice", options: ["15 minutes", "30 minutes", "an hour"], start: "30 minutes" }, { name: "Start day", kind: "date", start: "tomorrow" }]),
  starter("look-for-problems", "Look for problems in my idea", "Learning",
    "Here is my idea:\n\n{{Your idea}}\n\nBe honest and kind. Say what is strong, the three biggest problems, and the cheapest way to test each one. Do not flatter me.",
    [{ name: "Your idea", kind: "long" }]),
];
