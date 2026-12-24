// The ending of a file's name says what opens it. Renaming is about the words before it, so those are what Rename marks, and
// an ending that is typed away is offered back. Pure.

/** ".txt" of "lease.txt". Nothing for a name that starts with its only dot, and not a number, as in "plan v1.2". */
export function endingOf(name: string): string {
  const dot = name.lastIndexOf(".");
  const ending = dot > 0 ? name.slice(dot) : "";
  return /^\.[a-z0-9]{1,8}$/i.test(ending) && /[a-z]/i.test(ending) ? ending : "";
}

/** The ending `next` lost: `before` had one and `next` has none. Another ending is a choice, and nothing is said about it. */
export const lostEnding = (before: string, next: string): string => next.trim() && !endingOf(next.trim()) ? endingOf(before) : "";
/** `next` with that ending on it again. */
export const withEnding = (next: string, ending: string): string => `${next.trim().replace(/\.+$/, "")}${ending}`;
