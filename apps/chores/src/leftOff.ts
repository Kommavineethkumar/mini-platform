// The small forms about one chore whose words are kept (kit keptForm): how each is called there, and what is said of it when Mini closed on it.
const LEFT = { done: "marking done", entry: "changing the history of", note: "leaving a note on", hand: "asking for a hand with" } as const;
type Left = keyof typeof LEFT;

/** `day`: which entry of its history. */
export const smallForm = (kind: Left, id: string, day = ""): string => [kind, id, day].filter(Boolean).join(" ");

/** `other` of the kit's LeftForm: `goOn` opens that form again. */
export function leftOff(form: string, nameOf: (id: string) => string | undefined, goOn: (kind: Left, id: string, day: string) => void): { title: string; goOn: () => void } | "gone" | null {
  const [kind = "", id = "", day = ""] = form.split(" ");
  if (!(kind in LEFT)) return null;
  const name = nameOf(id);
  return name === undefined ? "gone" : { title: `You were ${LEFT[kind as Left]} “${name}”`, goOn: () => goOn(kind as Left, id, day) };
}
