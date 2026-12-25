// What somebody typed as one line: what the shared rooms keep of a title, a name or a note.

/** One line without hidden characters, cut at `max`. Anything but text is nothing. */
export const oneLine = (v: unknown, max: number): string => (typeof v === "string" ? [...v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim()].slice(0, max).join("").trim() : "");
