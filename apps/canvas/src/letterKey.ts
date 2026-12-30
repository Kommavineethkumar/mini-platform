/**
 * The letter a key press means to a shortcut. On a keyboard set to Russian, Greek, Hebrew, Arabic or Hindi the Z key types a letter of
 * that script, and Ctrl+Z is still the key it always was: such a press goes by the key's place. Any keyboard that types Latin letters goes
 * by the letter, so on Dvorak or AZERTY a shortcut stays on its own letter. With Alt a key types signs, and is left as it is.
 */
export function letterKey(e: Pick<KeyboardEvent, "key" | "altKey"> & { code?: string }): string {
  const k = e.key.toLowerCase(), place = e.altKey ? undefined : /^Key([A-Z])$/.exec(e.code ?? "")?.[1];
  // biome-ignore lint/suspicious/noControlCharactersInRegex: everything plain keyboards type
  return place && !/[\u0000-\u007f]|\p{Script=Latin}/u.test(k) ? place.toLowerCase() : k;
}
