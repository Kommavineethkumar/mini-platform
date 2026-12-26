// The places dictated words go to and the ways to write them, in the words the person reads.
import type { Place, StyleId } from "@mini/sdk/dictation";

export const PLACE_NAMES: Record<Place, { title: string; icon: "agent" | "note" | "kanban" | "chat"; what: string }> = {
  agent: { title: "Agent", icon: "agent", what: "What you ask, and what you dictate into its message box" },
  notes: { title: "Notes", icon: "note", what: "What you say and keep as a note" },
  board: { title: "Board", icon: "kanban", what: "Tasks and events you say" },
  messages: { title: "Messages", icon: "chat", what: "Messages and answers to your team and your bots" },
};
export const STYLE_NAMES: Record<StyleId, { title: string; what: string }> = {
  said: { title: "As spoken", what: "Only your words and snippets are changed." },
  tidy: { title: "Tidy sentences", what: "No “um”, capitals and full stops, and your spoken line breaks and bullet points." },
  short: { title: "Short line", what: "Tidy, on one line, with no full stop at the end." },
  formal: { title: "Formal", what: "Tidy, with “can't” and “I'm” written out." },
  casual: { title: "Casual", what: "Tidy, with “can't” and “I'm”, and no full stop at the end." },
};
