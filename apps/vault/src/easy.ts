// Whether a password someone types is one that is guessed early, said in plain words. Worked out here and at once: the password
// goes nowhere, is not kept, and is never part of the answer. Only clear cases: no word from here means a password is strong.

/** The only words Vault made passphrases from until late December 2026. With so few, six of them are tried in no time. */
export const OLD_WORDS: ReadonlySet<string> = new Set("acorn amber anchor apple arch arrow aspen atlas bamboo bay beach birch bloom blue breeze brook cedar cherry cloud clover coral cove dawn dune elm ember fern field finch flame flint forest frost garden glade gold harbor hazel hill honey island ivy jade lake leaf lemon light maple meadow moon moss north ocean olive orbit otter pearl pine rain reed river robin rose sage shore sky snow stone sun tide willow".split(" "));
/** With ten words even the old list was long enough. */
const ENOUGH_OLD_WORDS = 10;

const COMMON = new Set("password passwort passw pass qwerty qwertz azerty letmein welcome admin login iloveyou monkey dragon football baseball sunshine princess superman batman master shadow michael charlie jordan liverpool chelsea arsenal summer winter spring autumn january february march april june july august september october november december monday friday secret changeme hello computer internet starwars pokemon trustno freedom whatever mustang".split(" "));
const RUNS = ["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm", "1q2w3e4r5t6y7u8i9o0p", "1qaz2wsx3edc4rfv5tgb"];
const LETTER_FOR: Record<string, string> = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };

/** "Amber-Moss-River-3" as Vault made them: words joined by hyphens, perhaps with capitals and a digit at the end. */
export function fromOldWords(password: string): boolean {
  const parts = password.trim().toLowerCase().split("-");
  if (parts.length > 1 && /^\d$/.test(parts.at(-1) ?? "")) parts.pop();
  return parts.length > 1 && parts.length < ENOUGH_OLD_WORDS && parts.every(word => OLD_WORDS.has(word));
}

const letters = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z]/g, "");
/** "P@ssw0rd2024!" is "password" with a tail; what is left once the tail is off and the look-alikes are read as letters. */
const core = (password: string) => letters([...password.toLowerCase().replace(/[^a-z]+$/, "")].map(char => LETTER_FOR[char] ?? char).join(""));
const isRun = (text: string) => RUNS.some(run => run.includes(text) || [...run].reverse().join("").includes(text));

/** Why it is easy to guess, to follow "Easy to guess: ". Null when nothing plain is wrong with it, or nothing was typed. */
export function easyBecause(password: string, about: { name?: string; site?: string; username?: string } = {}): string | null {
  if (!password) return null;
  if (fromOldWords(password)) return "all its words are from the 71 an earlier Vault picked from";
  const low = password.toLowerCase();
  if (password.length < 8) return "it is short";
  if (/^(.{1,4})\1+$/.test(low)) return "it repeats itself";
  if (isRun(low) || (low.length < 14 && isRun(low.replace(/(.)\1+$/, "$1").replace(/\W+$/, "")))) return "its keys follow one another";
  if (/^\d+$/.test(password) && password.length < 15) return "it is only numbers";
  const word = core(password);
  if (word && password.length < 16) {
    if (COMMON.has(word)) return "it is a common word with little added";
    const own = [about.name, about.username?.split("@")[0], about.site?.replace(/^[a-z]+:\/\//i, "").replace(/^www\./i, "").split(/[/.:]/)[0]].map(text => letters(text ?? "")).filter(text => text.length > 2);
    if (own.includes(word)) return "it is made from the site or your name there";
  }
  return null;
}
