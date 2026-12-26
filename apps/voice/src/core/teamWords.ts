// Words a workspace uses that Voice mishears for everyone there ("Cooper Netties" for "Kubernetes"): one person shares a fix of theirs,
// and everyone's Voice makes it after their own. Pure: no room, no storage, no DOM.
//
// A teammate's fix changes what goes to an agent in the person's name, so it may only ever correct how a word is spelled. Checked on
// what goes out and again on everything that comes in, at every use (`wordProblem`):
// - at most 4 words and 40 letters in one alphabet; no signs that make an address, a link or a command;
// - what Voice hears and what it writes have to be alike: a misheard word sounds like the right one, another word does not;
// - nothing that says do this, yes, no or how many may be changed, added or left out, in the languages Voice offers.
// They also never change the whole of what was said (`applyAllFixes`), and are not used while Mini's command bar listens, where "do it"
// runs something (`VoiceController.withFixes`). The words are shown as they were sent, and an agent still asks before it acts.
import { shortHash } from "@mini/types/itemDiscussion";
import { termSensitive } from "./debrief";
import { plain, type RoomEntry } from "./teamHandoff";
import { wordKey, type WordFix } from "./wordFixes";

/** How many a workspace uses at a time: the ones shared first. */
export const WORDS_MOST = 100;
/** The most one of them may take in the room, in bytes. */
export const WORD_ENTRY_MOST = 1024;
const LETTERS_MOST = 40;
const NAME_MOST = 80;

export interface TeamWord extends WordFix {
  key: string;
  /** Who shared it, as they were called then. */
  by: string;
  mine: boolean;
  /** Kept on this device until there is a connection. */
  waiting: boolean;
}

/** One entry for each heard word, so two people cannot share it twice. */
export const teamWordKey = (from: string): string => `w-${shortHash(wordKey(from))}`;

// ------------------------------------------------------------------ what may be shared

/** Alphabets that put spaces between words. In the others a fix would be made in the middle of a word. */
const ALPHABETS = ["Latin", "Cyrillic", "Greek", "Hebrew", "Arabic", "Devanagari", "Bengali", "Gurmukhi", "Gujarati", "Tamil", "Telugu", "Kannada", "Malayalam", "Hangul"]
  .map((name) => new RegExp(`^[\\p{Script=${name}}\\p{Script=Common}\\p{Script=Inherited}]+$`, "u"));
const SHAPE = /^[\p{L}0-9][\p{L}\p{M}0-9 '’&+-]*$/u;
const set = (words: string): ReadonlySet<string> => new Set(words.split(/\s+/));

/** Words that make a request what it is: yes and no, to whom, and what to do. English forms ("deleted") are found from the first one. */
const ACTS = set(`
  yes yeah yep yup ok okay sure no nope nah not dont never none nothing without except cannot cant wont if unless only
  all any every everyone everybody everything nobody me my you your us them this that
  do go stop cancel archive ask tell told give gave sent paid bought sold remind schedule delete remove erase clear drop wipe undo reset send forward reply email mail message call text post publish share invite
  pay buy order book sell transfer refund spend approve allow accept agree confirm grant deny reject decline refuse sign submit
  run start open close install merge deploy push commit revert move rename replace change edit write save download upload
  enable disable turn on off lock unlock block unblock now today tomorrow yesterday tonight always before after
  monday tuesday wednesday thursday friday saturday sunday
  ja nein nicht kein keine nie alle alles löschen lösche entfernen senden sende schicken schicke bezahlen kaufen stoppen abbrechen erlauben bestätigen ablehnen
  sí si nunca jamás todo todos todas borrar borra eliminar elimina enviar envía envia pagar paga comprar compra cancelar cancela permitir aprobar aceptar rechazar
  oui non ne pas jamais tout tous toutes supprimer supprime effacer envoyer envoie payer acheter annuler annule autoriser approuver accepter refuser
  sì mai tutto tutti tutte eliminare cancellare inviare invia pagare comprare annullare annulla consentire approvare accettare rifiutare
  sim não nao tudo excluir exclui apagar apaga remover enviar pagar permitir aprovar aceitar recusar
  हाँ हां जी नहीं मत ना सब सभी हटाओ हटाएं मिटाओ भेजो भेजें रोको रद्द खरीदो भुगतान मंज़ूर मंजूर
  ஆம் ஆமாம் சரி இல்லை வேண்டாம் எல்லாம் அனைத்தும் அனைவரும் நீக்கு அழி அனுப்பு நிறுத்து ரத்து வாங்கு செலுத்து அனுமதி
`.trim());
const COUNTS = set("zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred thousand million billion half double twice first second third");

const acts = (w: string): boolean => {
  if (ACTS.has(w)) return true;
  const stem = w.replace(/(?:ing|ed|es|s|d)$/, "");
  return stem.length > 2 && (ACTS.has(stem) || ACTS.has(`${stem}e`) || (stem.at(-1) === stem.at(-2) && ACTS.has(stem.slice(0, -1))));
};
/** Its words as they are compared: no capitals, no apostrophes, joined parts apart. */
const wordsOf = (s: string): string[] => wordKey(s).replace(/['’]/g, "").split(/[ &+-]+/).filter(Boolean);
const lettersOf = (s: string): string => wordsOf(s).join("").normalize("NFD").replace(/[\u0300-\u036f]/g, "");

/** How many letters have to change to get from one to the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length] ?? 0;
}
/** Of the longer one's letters, how many may differ. */
const UNLIKE = 0.6;

/** One text as it is shared: the same letters, one way to write them. */
const clean = (v: string): string => v.normalize("NFC").replace(/\s+/g, " ").trim();
export const cleanFix = (fix: WordFix): WordFix => ({ from: clean(fix.from), to: clean(fix.to) });

/** Why this fix is not one to share, in words for the person, or null when it is. */
export function wordProblem({ from, to }: WordFix): string | null {
  if (from === to) return "Those are the same.";
  if ([...from].length < 3 || [...to].length < 2) return "That is too short to share. Short words turn up in too much of what people say.";
  for (const s of [from, to]) {
    if (s.length > LETTERS_MOST || s.split(" ").length > 4) return `Only a name or a term can be shared, up to 4 words and ${LETTERS_MOST} letters.`;
    if (!SHAPE.test(s) || s !== clean(s)) return "Only letters, numbers, spaces, hyphens and the signs ' & + can be shared.";
  }
  if (!/\p{L}/u.test(from) || !/\p{L}/u.test(to) || !ALPHABETS.some((a) => a.test(from) && a.test(to))) return "Both have to be written in the same alphabet. Chinese, Japanese and Thai words cannot be shared yet.";
  const a = wordsOf(from), b = wordsOf(to), done = b.filter(acts);
  const said = a.filter(acts);
  if (said.join(" ") !== done.join(" ")) return `“${said.find((w) => !done.includes(w)) ?? done.find((w) => !said.includes(w)) ?? said[0]}” is a word people use to ask for things, so a shared word cannot change it.`;
  const x = lettersOf(from), y = lettersOf(to);
  if (from.replace(/\D/g, "") !== to.replace(/\D/g, "") || a.some((w) => COUNTS.has(w) && !y.includes(w)) || b.some((w) => COUNTS.has(w) && !a.includes(w))) return "A shared word cannot change a number.";
  if (distance(x, y) > UNLIKE * Math.max(x.length, y.length)) return "These two do not sound alike. Only a word that Voice mishears can be shared.";
  return null;
}

/** The same, and nothing that looks like a key or a number of somebody's. Only on the way out: one that is there already can still be seen, and taken back. */
export const shareProblem = (fix: WordFix): string | null =>
  wordProblem(fix) ?? ([fix.from, fix.to].some(termSensitive) ? "This looks like a secret, a number or a contact detail, so it cannot be shared." : null);

// ------------------------------------------------------------------ the room

/** A room entry as a fix that may be used, or null. Run on what goes out and on what comes in. */
export function readWord(id: string, value: unknown): (WordFix & { by: string }) | null {
  const v = value as { v?: unknown; from?: unknown; to?: unknown; by?: unknown } | null;
  if (!v || typeof v !== "object" || v.v !== 1 || typeof v.from !== "string" || typeof v.to !== "string") return null;
  // Its length first: nothing below may cost more than an honest entry.
  if (v.from.length > LETTERS_MOST || v.to.length > LETTERS_MOST || id !== teamWordKey(v.from) || wordProblem({ from: v.from, to: v.to })) return null;
  return { from: v.from, to: v.to, by: plain(v.by, NAME_MOST) };
}

/** The words a workspace shares, the first shared first, and no more than Voice uses. */
export function readTeamWords(entries: readonly RoomEntry[], me: string): TeamWord[] {
  const out: TeamWord[] = [];
  for (const e of [...entries].sort((a, b) => Number(!!a.pending) - Number(!!b.pending) || a.seq - b.seq)) {
    const w = readWord(e.id, e.value);
    if (w) out.push({ ...w, key: e.id, by: e.by === me ? "you" : w.by || "a teammate", mine: e.by === me, waiting: !!e.pending });
    if (out.length === WORDS_MOST) break;
  }
  return out;
}

// ------------------------------------------------------------------ turned off by one person

/** Which of them this person turned off for themselves, by heard word. Kept on this device only. */
export const offKey = (scope: string, me: string): string => `voice.fixes.off:${encodeURIComponent(scope)}:${encodeURIComponent(me)}`;
export const readOff = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((k): k is string => typeof k === "string" && k.length <= 64).slice(-2 * WORDS_MOST) : []);
