// Page scripts kept as plain files (`?raw`): each is one expression after its opening comment, put together here and evaluated in a page.

/** The expression, without the comment above it. */
export const bodyOf = (source: string): string => source.replace(/^(?:\/\/[^\n]*\n)+/, "").trimEnd();
/** A value inside a script, as data and never as code. */
export const asData = (v: unknown): string => JSON.stringify(v).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
