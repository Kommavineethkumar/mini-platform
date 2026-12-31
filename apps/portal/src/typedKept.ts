// The sign-in can end while somebody is filling in a form. The page is taken away then, as it is no longer theirs to see, and with
// it what they typed. A form that is long to fill in leaves it here, in memory only, and has it back once the same person has signed
// in again. A form that is closed, or finished, leaves nothing.
const ended = new Set<string>();
const kept = new Map<string, unknown>();

/** The portal no longer knows the sign-in of `account`: called before its pages are taken away. */
export const signInEnded = (account: string) => { ended.add(account); };
/** `account` is signed in: a form that is closed from here on is closed by the person. */
export const signedInAgain = (account: string) => { ended.delete(account); };

/** Called as a form goes. `key` names the form, the person and the organisation; nothing is kept unless their sign-in ended. */
export function leaveTyped(account: string, key: string, typed: unknown) { if (ended.has(account)) kept.set(key, typed); }
/** Whether something typed waits for this form. */
export const hasTyped = (key: string): boolean => kept.has(key);
/** What was typed, given back once. */
export function takeTyped<T>(key: string): T | undefined {
  const typed = kept.get(key) as T | undefined;
  kept.delete(key);
  return typed;
}
