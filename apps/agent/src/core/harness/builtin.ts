// The ways of working that come with Mini. Performance is the full example: every part of a harness is in use there. The others
// are shorter on purpose, since a part that is not needed is one more thing to fill in. Words here are read by the person (labels,
// hints, questions) and by the Agent (method), so both are plain.
import type { Setup } from "../setups";
import type { SetupWork, WorkSpec } from "./types";

const PERFORMANCE: WorkSpec = {
  v: 1,
  about: "Make something faster, smaller or cheaper, with numbers that show it.",
  fits: ["performance", "slow", "speed", "fast", "lag", "latency", "optimise", "optimize", "memory use", "load time", "bundle size", "startup", "stutter", "freeze"],
  method: [
    "Measure first. Before you change anything, find how to measure each target and take at least three readings the same way. If it cannot be measured here, say so and ask how.",
    "Find where the time or space goes before you guess at a cause. Name the step that shows it.",
    "Change one thing at a time. After each change measure again in the same way, three times or more, and keep the change only when the numbers are better by more than the runs differ among themselves. Take back a change that did not help.",
    "Start with the largest cost that is cheap to remove. Say what each option costs in work, risk or upkeep.",
    "After each change check that what must stay as it is still is.",
    "Stop when the targets are reached, or when three tries in a row bring nothing, and say which.",
    "At the end list what was changed, what was tried and left out, and how to measure it again.",
  ].join("\n"),
  fill: [
    { id: "targets", label: "Targets", role: "target", need: true, hint: "Opens in under 200 ms", ask: { text: "What number would make this good enough, and what is it now?", worth: 3 } },
    { id: "where", label: "Where to look", role: "focus", need: true, hint: "The start page, on an old phone", ask: { text: "Where do you notice it most: which screen or step, and on what kind of computer or phone?", worth: 3 } },
    { id: "keep", label: "What must stay as it is", role: "keep", need: true, hint: "No feature goes, results stay the same", ask: { text: "What may not change, even if it would be faster?", worth: 3 } },
    { id: "remember", label: "Keep in mind", role: "remember", hint: "The list has 5,000 rows for some people", ask: { text: "How large is the real data, and has something been tried before?", worth: 2 } },
    { id: "doubt", label: "Where it may be wrong", role: "doubt", hint: "Numbers it did not measure, functions that do not exist" },
    { id: "stop", label: "When to stop", role: "stop", hint: "When the targets are reached, or after three tries", ask: { text: "Is reaching the targets enough, or should it go as far as it can?", worth: 1, choices: ["Reaching them is enough", "As far as it can"] } },
    { id: "direction", label: "Directions", role: "direction", hint: "Leave the images for later" },
  ],
  indicators: [
    { id: "request", label: "request", values: [], rule: "request" },
    { id: "targets", label: "targets", values: [], rule: "targets" },
    { id: "steady", label: "steady", values: [], rule: "steady" },
    { id: "known", label: "known", values: [], rule: "known" },
    { id: "proof", label: "proof", values: [], rule: "proof" },
    { id: "security", label: "security", values: [], rule: "security" },
    { id: "guesses", label: "guesses", values: [], rule: "guesses" },
    { id: "own_upkeep", label: "Harder to maintain", values: [{ id: "no", label: "No", tone: "ok" }, { id: "a_little", label: "A little", tone: "warn" }, { id: "much", label: "Much", tone: "bad" }], how: "Whether the faster version is harder to read, test or change than the one before." },
  ],
  shows: ["targets", "fill", "indicators", "choices"],
  improves: true,
  stages: [
    { id: "measure", label: "Measure", art: "dial", about: "take the first readings of each target" },
    { id: "find", label: "Find the cost", art: "flask", about: "see where the time or space goes" },
    { id: "change", label: "Change one thing", art: "wrench", about: "make a single change" },
    { id: "again", label: "Measure again", art: "chart", about: "same way as before; keep the change or take it back" },
    { id: "report", label: "Hand over", art: "letter", about: "what changed, what was left out" },
  ],
  controls: [
    { id: "bold", label: "How far it may go", about: "how large a change may be to gain speed", shape: "steps", options: ["Small fixes", "Usual", "Rework it"], start: "Usual" },
    { id: "runs", label: "Runs for each number", about: "how often each reading is taken", shape: "number", min: 1, max: 15, step: 1, start: 5 },
    { id: "tries", label: "Tries without a gain", about: "stop after this many changes in a row that bring nothing", shape: "number", min: 1, max: 10, step: 1, start: 3 },
    { id: "readable", label: "Keep the code easy to read", about: "leave out a gain that makes it much harder to maintain", shape: "switch", start: true },
  ],
};

const FIX: WorkSpec = {
  v: 1,
  about: "Find why something goes wrong, and mend the cause.",
  fits: ["bug", "broken", "error", "crash", "fix", "fails", "failing", "does not work", "not working", "wrong result"],
  method: [
    "Make it go wrong once yourself before you change anything, and say how. If you cannot, ask for the steps.",
    "Find the cause, not only the place where it shows. Name the step that proves it.",
    "Make the smallest change that mends the cause. Then do the same steps again and show that it is mended.",
    "Look for the same mistake in other places, and say where you looked.",
    "Add a check that would have caught it, when there is a place for one.",
  ].join("\n"),
  fill: [
    { id: "wrong", label: "What goes wrong", role: "focus", need: true, hint: "Saving shows an empty page", ask: { text: "What do you do, what happens, and what should happen?", worth: 3 } },
    { id: "since", label: "Keep in mind", role: "remember", hint: "Since Tuesday, only on the phone", ask: { text: "Since when, and does it happen every time?", worth: 2, choices: ["Every time", "Now and then", "I don't know"] } },
    { id: "keep", label: "What must stay as it is", role: "keep", hint: "Saved files stay readable" },
    { id: "direction", label: "Directions", role: "direction" },
  ],
  indicators: [{ id: "request", label: "request", values: [], rule: "request" }, { id: "proof", label: "proof", values: [], rule: "proof" }, { id: "known", label: "known", values: [], rule: "known" }, { id: "security", label: "security", values: [], rule: "security" }, { id: "guesses", label: "guesses", values: [], rule: "guesses" }],
  shows: ["fill", "saw", "indicators", "choices"],
  improves: true,
  stages: [
    { id: "repeat", label: "Make it happen", art: "bug", about: "see it go wrong once" }, { id: "cause", label: "Find the cause", art: "signpost", about: "follow it to where it starts" },
    { id: "mend", label: "Mend it", art: "wrench", about: "the smallest change that mends the cause" }, { id: "prove", label: "Show it works", art: "checklist", about: "the same steps again, and the places like it" },
  ],
  controls: [
    { id: "wide", label: "How wide to look", about: "whether to look for the same mistake elsewhere", shape: "steps", options: ["Only this", "Nearby", "Everywhere"], start: "Nearby" },
    { id: "ideas", label: "Causes to weigh", about: "how many possible causes to hold against each other before settling on one", shape: "number", min: 1, max: 6, step: 1, start: 3 },
    { id: "check", label: "Add a check for next time", about: "a test that would have caught it", shape: "switch", start: true },
  ],
};

const RESEARCH: WorkSpec = {
  v: 1,
  about: "Look into a question and come to an answer you can use.",
  fits: ["research", "compare", "find out", "look into", "which one", "options for", "investigate", "evaluate"],
  method: [
    "Say in one line what decision the answer is for.",
    "Look in several places that do not copy from each other, and name the source of each fact. When they disagree, say so.",
    "Keep apart what a source says, what you worked out, and what nobody knows.",
    "Compare the options by what matters to the person, not by everything there is.",
    "End with one recommendation, the reason, and what would change it.",
  ].join("\n"),
  fill: [
    { id: "for", label: "What it is for", role: "focus", need: true, hint: "Choosing a phone plan for four", ask: { text: "What will you decide with this?", worth: 3 } },
    { id: "matters", label: "What matters most", role: "quality", need: true, hint: "Price first, then coverage", ask: { text: "What matters most to you, in order?", worth: 3 } },
    { id: "must", label: "What it must have", role: "must", hint: "Works in India, under 500 a month", ask: { text: "Is there anything it must have, or that rules an option out?", worth: 2 } },
    { id: "doubt", label: "Where it may be wrong", role: "doubt", hint: "Prices change, reviews may be paid for" },
    { id: "direction", label: "Directions", role: "direction" },
  ],
  indicators: [
    { id: "request", label: "request", values: [], rule: "request" },
    { id: "proof", label: "proof", values: [], rule: "proof" }, { id: "known", label: "known", values: [], rule: "known" }, { id: "guesses", label: "guesses", values: [], rule: "guesses" },
    { id: "own_agree", label: "Sources agree", values: [{ id: "yes", label: "Yes", tone: "ok" }, { id: "partly", label: "Partly", tone: "warn" }, { id: "no", label: "No", tone: "bad" }], how: "Whether sources that do not copy each other say the same." },
  ],
  shows: ["fill", "saw", "indicators", "choices"],
  improves: true,
  stages: [
    { id: "look", label: "Look", art: "globe", about: "gather from places that do not copy each other" }, { id: "weigh", label: "Weigh", art: "switch", about: "hold the options against what matters" },
    { id: "doubt", label: "Doubt", art: "flask", about: "look for what speaks against the answer" }, { id: "advise", label: "Recommend", art: "signpost", about: "one answer, the reason, what would change it" },
  ],
  controls: [
    { id: "deep", label: "How deep", about: "how much to read before answering", shape: "steps", options: ["Quick look", "Usual", "Thorough"], start: "Usual" },
    { id: "sources", label: "Sources for each fact", about: "how many places have to say it", shape: "number", min: 1, max: 5, step: 1, start: 2 },
    { id: "fresh", label: "Only recent sources", about: "leave out what is older than about a year", shape: "switch", start: false },
  ],
};

const WRITING: WorkSpec = {
  v: 1,
  about: "Write something other people will read.",
  fits: ["write", "draft", "letter", "email", "article", "announcement", "blog post", "proposal"],
  method: [
    "Know who reads it and what they should do or think afterwards. That comes first in the text too.",
    "Use only facts the person gave or that you looked up, and mark a gap instead of filling it.",
    "Write it once in full, then take out what the reader would not miss.",
    "Say which two or three choices of tone or order you made, so that the person can turn them round.",
  ].join("\n"),
  fill: [
    { id: "reader", label: "Who reads it", role: "focus", need: true, hint: "Parents of the class", ask: { text: "Who reads this, and what should they do after it?", worth: 3 } },
    { id: "must", label: "What it must say", role: "must", need: true, hint: "Date, place, what to bring", ask: { text: "What has to be in it?", worth: 3 } },
    { id: "sound", label: "How it sounds", role: "quality", hint: "Warm, short, no jargon", ask: { text: "How should it sound?", worth: 2, choices: ["Warm", "Formal", "Short and direct", "Like I write"] } },
    { id: "keep", label: "What to leave out", role: "keep", hint: "Nothing about the budget" },
    { id: "direction", label: "Directions", role: "direction" },
  ],
  indicators: [
    { id: "request", label: "request", values: [], rule: "request" },
    { id: "known", label: "known", values: [], rule: "known" }, { id: "guesses", label: "guesses", values: [], rule: "guesses" },
    { id: "own_read", label: "Easy to read", values: [{ id: "yes", label: "Yes", tone: "ok" }, { id: "mostly", label: "Mostly", tone: "warn" }, { id: "no", label: "No", tone: "bad" }], how: "Whether the reader it is for gets it in one reading." },
  ],
  shows: ["fill", "choices", "indicators"],
  improves: true,
  stages: [
    { id: "plan", label: "Plan", art: "checklist", about: "who reads it and what has to be in it" }, { id: "draft", label: "Draft", art: "page", about: "write it once in full" },
    { id: "trim", label: "Trim", art: "filter", about: "take out what the reader would not miss" }, { id: "hand", label: "Hand over", art: "letter", about: "the text, and the choices made" },
  ],
  controls: [
    { id: "tone", label: "Tone", about: "how it speaks to the reader", shape: "steps", options: ["Formal", "Neutral", "Warm", "Playful"], start: "Neutral" },
    { id: "long", label: "Length", about: "how long the text is", shape: "number", min: 50, max: 1500, step: 50, unit: "words", start: 300 },
    { id: "versions", label: "Two versions to pick from", about: "write it two ways that differ in more than words", shape: "switch", start: false },
  ],
};

const BUILT_IN: Readonly<Record<string, { name: string; spec: WorkSpec }>> = {
  performance: { name: "Performance", spec: PERFORMANCE },
  fix: { name: "Fix a problem", spec: FIX },
  research: { name: "Research", spec: RESEARCH },
  writing: { name: "Writing", spec: WRITING },
};

const setupId = (key: string): string => `mini-${key}`;
/** Mini's own, as setups. They set nothing but how to work, so the chat keeps its model, mode and limits. */
export const OWN_SETUPS: readonly Setup[] = Object.entries(BUILT_IN).map(([own, { name, spec }]) => ({ id: setupId(own), name, work: { own, spec } }));

/** How a setup works now: one of Mini's own that was not changed takes the words of the Mini that runs. */
export const specOf = (w: SetupWork): WorkSpec => (w.own && Object.hasOwn(BUILT_IN, w.own) ? BUILT_IN[w.own]!.spec : w.spec);

/** The person's setups, and after them Mini's own. One the person changed is stored under the same id and stands in its place. */
export const withOwn = (stored: readonly Setup[]): Setup[] => [...stored, ...OWN_SETUPS.filter((o) => !stored.some((s) => s.id === o.id || s.name.toLowerCase() === o.name.toLowerCase()))];
export const isOwnId = (id: string): boolean => OWN_SETUPS.some((o) => o.id === id);
