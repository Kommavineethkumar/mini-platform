type Code = "invalid_input" | "not_found" | "conflict" | "forbidden";
/** A no that says what to put right. A plain `Error` reaches an agent as "this app is broken" (docs/dev/CONVENTIONS.md, Error codes 5). */
export const refusal = (code: Code, words: string) => Object.assign(new Error(words), { code });
