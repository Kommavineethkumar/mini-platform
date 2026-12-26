// What looks private in the words a person is about to take out of the Agent, and taking it out of them. It finds by how things look
// (a key, a card number, a mail address, a phone number, a home folder) and by what a sentence gives away ("the password is …"): it
// does not know a name or a figure that should stay private, so the person can add words of their own. Pure.
import { EMAIL, HIDDEN, HOME, PHONE, hider, secretsIn } from "../redact-run";
import { HIDDEN_MARK } from "./words";

export type PrivateKind = "secrets" | "emails" | "phones" | "folders";
export const PRIVATE_KINDS: readonly PrivateKind[] = ["secrets", "emails", "phones", "folders"];
/** What is taken out. Passwords and keys always start hidden. */
export interface Hiding { secrets: boolean; emails: boolean; phones: boolean; folders: boolean; words: readonly string[] }
export const HIDE_FIRST: Hiding = { secrets: true, emails: false, phones: false, folders: false, words: [] };

export interface PrivateFound { kind: PrivateKind; /** How many places. */ count: number; /** The first few, each once. A secret is shown by its ends only. */ like: string[] }

const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const own = (words: readonly string[]): RegExp | undefined => {
  const all = [...new Set(words.map((w) => w.trim()).filter((w) => w.length > 1))].sort((a, b) => b.length - a.length);
  return all.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${all.map(escaped).join("|")})(?![\\p{L}\\p{N}])`, "giu") : undefined;
};
/** "Priya, Acme Ltd; 14 Elm Road" as the words to hide. */
export const wordsToHide = (typed: string): string[] => [...new Set(typed.split(/[,;\n，、]/).map((w) => w.trim()).filter((w) => w.length > 1))].slice(0, 50);

const fold = (s: string): string => (s.length <= 6 ? "••••" : `${s.slice(0, 3)}••••${s.slice(-2)}`);
/** A folder's owner that says nothing of a person. */
const NOBODY = /^(?:shared|public|someone|user|runner|root)$/i;

/** One reader for a whole chat: a password given away in one message is found wherever it stands in another. */
export function privacyOf(texts: readonly string[]) {
  const said = secretsIn(texts), secrets = hider({ words: said });
  const strip = (text: string): string => (text ? secrets.plain(text).replaceAll(HIDDEN, HIDDEN_MARK) : text);
  return {
    found(): PrivateFound[] {
      const count: Record<PrivateKind, number> = { secrets: 0, emails: 0, phones: 0, folders: 0 };
      const like: Record<PrivateKind, Set<string>> = { secrets: new Set(said.map(fold)), emails: new Set(), phones: new Set(), folders: new Set() };
      for (const raw of texts) {
        if (!raw) continue;
        const text = strip(raw);
        count.secrets += text.split(HIDDEN_MARK).length - raw.split(HIDDEN_MARK).length;
        for (const m of text.matchAll(EMAIL)) { count.emails++; like.emails.add(m[0]); }
        for (const m of text.matchAll(PHONE)) { count.phones++; like.phones.add(m[0]); }
        for (const m of text.matchAll(HOME)) if (!NOBODY.test(m[2] ?? "")) { count.folders++; like.folders.add(m[0]); }
      }
      return PRIVATE_KINDS.filter((k) => count[k] > 0).map((kind) => ({ kind, count: count[kind], like: [...like[kind]].slice(0, 3) }));
    },
    hide(o: Hiding): (text: string) => string {
      const mine = own(o.words);
      return (raw) => {
        let t = o.secrets ? strip(raw) : raw;
        if (mine) t = t.replace(mine, HIDDEN_MARK);
        if (o.emails) t = t.replace(EMAIL, HIDDEN_MARK);
        if (o.phones) t = t.replace(PHONE, HIDDEN_MARK);
        if (o.folders) t = t.replace(HOME, (all, at: string, name: string) => (NOBODY.test(name) ? all : `${at}${HIDDEN_MARK}`));
        return t;
      };
    },
  };
}
