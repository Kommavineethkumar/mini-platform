/**
 * A formula among words, $x^2$, for a pattern with the "u" flag; its one group is what stands between the signs. The signs touch
 * what is between them, and no letter or number touches them from outside, so "$5 and $10" are prices and "US$" is money.
 */
export const FORMULA = `(?<![\\\\\\p{L}\\p{N}$])\\$(?![\\s$]|\\d[^$\\\\\\n]*[\\s(]\\p{L}{2,})((?:\\\\.|[^$\\\\\\n])+?)(?<!\\s)\\$(?![\\p{L}\\p{N}$])`;
