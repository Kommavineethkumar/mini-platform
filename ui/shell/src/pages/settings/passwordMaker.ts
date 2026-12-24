// A strong password for a new Vault item (pure, unit tested). The characters come from the system's own secure randomness, each one
// equally likely. The password is only ever returned: never log it, store it or put it in a message.

/** What a password is made of. The symbols are the ones nearly every site takes. */
export const PASSWORD_SETS = ["abcdefghijklmnopqrstuvwxyz", "ABCDEFGHIJKLMNOPQRSTUVWXYZ", "0123456789", "!@#$%^&*-_=+"] as const;
const ALPHABET = PASSWORD_SETS.join("");

/** How long a made password is: about 124 bits, and short enough for sites that stop at 20. */
export const PASSWORD_LENGTH = 20;

/** `count` numbers from 0 up to `size` (256 at most), each equally likely: a byte past the last whole multiple of `size` is thrown
 *  away and drawn again, since keeping it would favour the first few. */
function evenIndices(count: number, size: number): number[] {
  const limit = 256 - (256 % size);
  const out: number[] = [];
  const bytes = new Uint8Array(count * 2);
  while (out.length < count) {
    crypto.getRandomValues(bytes);
    for (const b of bytes) if (b < limit && out.length < count) out.push(b % size);
  }
  bytes.fill(0);
  return out;
}

/** A new password with a small letter, a capital, a digit and a symbol in it, which most sites ask for. One without all four is
 *  thrown away whole: putting the missing one in afterwards would make some passwords likelier than others. Throws where the system
 *  has no secure randomness, rather than make a weak one. */
export function makePassword(length = PASSWORD_LENGTH): string {
  if (!Number.isInteger(length) || length < 8) throw new RangeError("A password needs at least 8 characters.");
  for (;;) {
    const made = evenIndices(length, ALPHABET.length).map((i) => ALPHABET.charAt(i)).join("");
    if (PASSWORD_SETS.every((set) => [...made].some((c) => set.includes(c)))) return made;
  }
}
