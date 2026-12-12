// The keys a phone keyboard lacks and a shell needs: Esc, Tab, Ctrl-C, Ctrl-D and the arrows. Each is the exact byte
// sequence a terminal sends for it, typed into the session through `terminal.input.v1` (no Enter appended).

export interface TermKey {
  id: string;
  /** The text on the button. */
  label: string;
  /** What a screen reader says: the name of the key and what it does in a shell. */
  title: string;
  /** What is sent to the session. */
  data: string;
}

export const TERM_KEYS: readonly TermKey[] = [
  { id: "esc", label: "Esc", title: "Escape", data: "\u001b" },
  { id: "tab", label: "Tab", title: "Tab: complete the word", data: "\t" },
  { id: "ctrl-c", label: "Ctrl-C", title: "Control C: stop the running command", data: "\u0003" },
  { id: "ctrl-d", label: "Ctrl-D", title: "Control D: end of input, closes an idle shell", data: "\u0004" },
  { id: "up", label: "↑", title: "Up arrow: previous command", data: "\u001b[A" },
  { id: "down", label: "↓", title: "Down arrow: next command", data: "\u001b[B" },
  { id: "left", label: "←", title: "Left arrow", data: "\u001b[D" },
  { id: "right", label: "→", title: "Right arrow", data: "\u001b[C" },
];

/** The `terminal.input.v1` input that presses one key in a session. */
export const keyInput = (sessionId: string, key: TermKey) => ({ sessionId, data: key.data });
