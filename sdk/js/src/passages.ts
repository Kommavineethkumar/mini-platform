// Passages that share words with a sentence: "Find support for this" in Notes, and the Reader, which looks through the kept text of
// the person's PDFs for it, use the same rules, so a passage that one of them finds the other marks and ranks alike.
//
// No model and no word list to download. What a sentence is about is read off it: small words go, numbers and names weigh more, and
// a word is the same word in its other everyday forms (harbour, harbours; raise, raising; marea, mareas). The forms are made of a few
// endings that are safe side by side in several languages: each word has a handful of keys, and two words are one when they share a
// key. A passage is as good as the part of the sentence it says, and a little better when it says it close together. Whether it backs
// the sentence or speaks against it is for the person to judge; nothing here claims either.
//
// Pure, and safe in a worker with no DOM and no `Intl`. The text is a stranger's (a page, a PDF): nothing here throws at it or makes a pattern of it.

/** The most of a sentence that is looked at, and the words searched for. */
export const SENTENCE_MAX = 2000, WORDS_MAX = 400, TERMS_MAX = 12;
/** Terms of a script written without spaces: they are pairs of signs, so there are more of them. */
const SIGNS_MAX = 24;
/** Words this far apart still belong to one passage. */
const REACH = 300;
/** How much of what was asked a passage has to say to be shown at all. */
export const CLOSE = 0.28;

export interface Term {
  /** The word as it was written. */
  shown: string;
  weight: number;
  /** Its forms; two words that share one are the same word. Absent for signs of a script without spaces, which are looked for anywhere. */
  keys?: ReadonlySet<string>;
  /** Letters that every form of it starts with, without case and accents: a text without them can be passed over. */
  look: string;
  /** The same letters as written, in lower case: what an app that only finds letters in a text is asked for. */
  letters: string;
}

export interface Passage {
  /** Whole sentences where they are short enough, as they stand in the text. */
  text: string;
  /** Where it is in the text it was found in. */
  from: number; to: number;
  /** The words that match, as places in `text`. */
  marks: [number, number][];
  /** The sentence it is cut from goes on before or after it. */
  before: boolean; after: boolean;
  /** 0 to 1: how much of what was asked it says. */
  score: number;
}

// ---------------------------------------------------------------- words

/** Lower case, without accents: "École" and "ecole" are one word. May change the length. */
export function foldWords(s: string): string {
  const low = s.toLowerCase();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: plain English text needs none of this
  if (!/[^\x00-\x7f]/.test(low)) return low;
  return low.normalize("NFD").replace(/[\u0300-\u036f\u00ad]/g, "").normalize("NFC").replace(/[ßæœøłđıς’]/g, (c) => OTHER[c] ?? c);
}
const OTHER: Record<string, string> = { ß: "ss", æ: "ae", œ: "oe", ø: "o", ł: "l", đ: "d", ı: "i", ς: "σ", "’": "'" };

/** Words that say nothing of what a sentence is about, by language, without accents. Only the list of the sentence's own language counts: "die" is a word in English. */
const SMALL: Record<string, ReadonlySet<string>> = Object.fromEntries(Object.entries({
  en: `a about above according across actually after again against all almost alone along already also although always am among an and another any anybody anyone anything are aren't around as at away back be became
because become been before began behind being below between both but by came can can't cannot come could couldn't did didn't do does doesn't doing don't done down during each either else enough especially etc even ever every
everyone everything except far few for from further gave get gets getting give given gives go goes going gone got had hadn't has hasn't have haven't having he hence her here hers herself him himself his how however i i'd
i'll i'm i've if in indeed instead into is isn't it it's its itself just kept know known largely later least less let let's like likely made mainly make makes making many may maybe me mean means might mine more most mostly much
must my myself near nearly need needs neither never new no nobody none nor not nothing now of off often on once one ones only onto or other others otherwise our ours ourselves out over own per perhaps put quite rather really
said same saw say says see seem seemed seems seen several shall she should shouldn't show showed shown shows since so some someone something sometimes somewhat soon still such take taken takes than that that's the their theirs
them themselves then there there's thereby therefore these they they're they've thing things think this those though through thus to together too took toward towards under unless until up upon us use used uses using usually
very via want was wasn't way ways we we're we've well went were weren't what when where whereas whether which while who whole whom whose why will with within without won't would wouldn't yes yet you you're your yours yourself`,
  es: `a al algo algun alguna algunas alguno algunos ante antes aquel aquella aquellos asi aun aunque bajo bien cada casi como con contra cual cuales cuando cuanto de del desde donde dos durante e el ella ellas ellos en entre era eran es esa
esas ese eso esos esta estaba estan estar estas este esto estos fue fueron ha haber habia hace hacer hacia han hasta hay incluso la las le les lo los mas me mediante menos mi mientras mismo misma mucho mucha muchos muchas muy nada ni no nos
nosotros nuestra nuestro o os otra otras otro otros para pero poco por porque pues puede pueden que quien quienes se sea segun ser si sido sin sino sobre solo son su sus tal tambien tampoco tan tanto te tener tiene tienen toda todas todavia todo
todos tras tu un una unas uno unos usted ya y yo`,
  fr: `a afin ai ainsi alors apres au aucun aucune aussi autre autres aux avait avant avec avoir beaucoup bien car ce ceci cela celle celles celui cependant ces cet cette ceux chaque chez comme comment contre d dans de depuis des deux devant doit
donc dont du elle elles en encore entre est et etaient etait etant etc ete etre eux faire fait fois font hors ici il ils je jusque l la le les leur leurs lors lorsque lui ma mais malgre me meme memes mes moins mon ne ni non nos notre nous on ont ou
par parce parmi pas pendant peu peut peuvent plus plusieurs pour pourquoi pourtant puis quand que quel quelle quelles quelque quelques quels qui quoi sa sans se selon sera ses si son sont sous sur ta tandis tant te tel telle tels tes toi ton tous
tout toute toutes tres trop tu un une vers voici voir vos votre vous y`,
  de: `ab aber alle allem allen aller alles als also am an andere anderen anderer anderes auch auf aus ausser bei beim bereits bevor bis bisher da dabei dadurch dafur dagegen daher damit danach dann daran darauf darf darin daruber darum das dass dein dem den
denen denn der deren derer des deshalb dessen dich die dies diese diesem diesen dieser dieses dir doch dort du durch eben ein eine einem einen einer eines einige er es etwa etwas euch euer falls fast fur ganz gar gegen gewesen gibt habe haben hat hatte
hatten hier hinter ich ihm ihn ihnen ihr ihre ihrem ihren ihrer im immer in ins ist ja jede jedem jeden jeder jedes jedoch jetzt kann kein keine keinen keiner konnen konnte kaum man manche mehr mein meine mich mir mit muss mussen nach nachdem neben nein nicht nichts noch
nun nur ob obwohl oder ohne schon sehr sein seine seinem seinen seiner seit selbst sich sie sind so sogar solche soll sollen sollte sondern sonst sowie uber um und uns unser unter viel viele vielen vom von vor war waren warum was wegen weil weiter welche welcher
wenn wer werden wie wieder will wir wird wo wurde wurden wurde zu zum zur zwar zwei zwischen`,
  it: `a abbiamo ad affinche agli ai al alcune alcuni alla alle allo allora altra altre altri altro anche ancora avere aveva c che chi ci cio circa come con contro cosi cui da dagli dai dal dalla dalle dallo degli dei del della delle dello dentro di dopo dove due durante e
ecco ed era erano essere fa fino fra gia gli ha hanno ho i il in infatti insieme invece io l la le lei li lo loro lui ma mai me meno mentre mi mia mio molta molte molti molto ne negli nei nel nella nelle nello nessun nessuna no noi non nostra nostro o ogni oltre oppure
ora per perche pero piu poco poi prima proprio puo qua quale quali quando quanto quasi quella quelle quelli quello questa queste questi questo qui quindi se sempre senza si sia siamo solo sono sopra sotto sta stata stati stato su sua sue sugli sui sul sulla sulle sullo suo
suoi tanto te tra tranne tu tua tutta tutte tutti tutto un una uno va verso vi voi`,
  pt: `a ainda alem algo alguem algum alguma algumas alguns ambos ante antes ao aos apenas apos aquela aquele aqueles aquilo as assim ate atraves cada com como contra contudo da das de dela dele deles depois desde dessa desse desta deste do dos durante e ela elas ele eles em embora
enquanto entre era eram essa essas esse esses esta estao estas estava este estes eu foi foram ha isso isto ja la lhe lhes logo mais mas me mediante meio menos mesma mesmo meu minha muita muitas muito muitos na nada nao nas nem nenhum nenhuma no nos nossa nosso num numa o onde os ou
outra outras outro outros para pela pelas pelo pelos perante pode podem por porem porque pouco quais qual quando quanto quase que quem sao se segundo seja sem sempre sendo ser seu seus sido sim so sob sobre sua suas tal tambem tanto tao te tem tendo ter teve todas todo todos tu tudo um
uma umas uns voce`,
  nl: `aan achter af al alle alleen als altijd andere anders bij binnen boven buiten daar daarom dan dat de deze die dit doch doen door dus echter een eens elk elke en er etc ge geen geweest haar had hadden heb hebben heeft hem het hier hij hoe hun ik in is ja je kan kon konden kunnen maar me meer men
met mij mijn moet moeten na naar niet niets nog nu of om omdat onder ons onze ook op over per reeds s sinds steeds te tegen ten ter terwijl tijdens toch toen tot tussen u uit uw van vanaf veel verder via volgens voor vooral waar waarom wanneer want waren was wat we weer wel welke werd werden
wie wij wil worden wordt zal ze zeer zelf zich zij zijn zo zoals zonder zou zouden`,
  sv: `alla allt andra anvander att av bara bland blev bli blir da dar de dem den denna deras dess dessa det detta dig din du efter ej eller en ett flera fran for fore ga genom gor ha hade han hans har henne hennes hon hur i icke ingen inom inte ja jag kan kom kunde man med medan mellan men mer mera mest mig min mot
mycket nagon nagot nar nej ni nu och ocksa om oss over pa samma sedan sig sin sina sitt ska skulle som sa sadan till under upp ut utan vad var vara varit varje vem vi vid vilken vill at an`,
}).map(([lang, words]) => [lang, new Set(words.split(/\s+/))]));

const DENSE = "\\u0e00-\\u0eff\\u1000-\\u109f\\u1780-\\u17ff\\u3005-\\u3007\\u3040-\\u30ff\\u31f0-\\u31ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff";
/** Scripts written without spaces: Chinese, Japanese, Thai, Lao, Khmer, Burmese. */
const IS_DENSE = new RegExp(`[${DENSE}]`, "u"), DENSE_RUN = new RegExp(`[${DENSE}]+`, "gu"), CJK = /[\u3005-\u3007\u30a0-\u30ff\u31f0-\u31ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u;
/** Between two signs that say something: the small words of Chinese, and the syllables that only join in Japanese. */
const JOINS = /[\u3040-\u309f的了是在和与與及或也都就不而但我你他她它们們这這那有一个個为為以于於中被把从從对對会會能要]+/gu;
/** A number with its point and thousands, or a word, with what follows an apostrophe. */
const TOKEN = /\d+(?:[.,]\d+)*|\p{L}[\p{L}\p{M}\p{N}]*(?:['’]\p{L}[\p{L}\p{M}]*)*/gu;
/** "l'eau", "dell'acqua", "qu'il": the word is after it. */
const ELIDED = /^(?:[cdjlmnst]|qu|lorsqu|puisqu|jusqu|all|dall|dell|nell|sull|un|quell|quest)['’](?=\p{L})/iu;

interface Token { at: number; word: string; folded: string }
function tokensOf(text: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  for (let m = TOKEN.exec(text); m; m = TOKEN.exec(text)) {
    const joined = ELIDED.exec(m[0])?.[0].length ?? 0, word = m[0].slice(joined);
    // "can't" is one word; of "harbour's" only the harbour is.
    out.push({ at: m.index + joined, word, folded: foldWords(word) });
  }
  return out;
}

const owned = (folded: string): string => folded.replace(/'s?$/, "");
const isNumber = (s: string): boolean => /^\d/.test(s);
const letterCount = (s: string): number => [...s].length;

/** The list the small words of a text are on: its language, when enough of them say so, else English. */
function smallOf(tokens: readonly Token[]): ReadonlySet<string> {
  let best = SMALL.en as ReadonlySet<string>, most = Math.max(1, tokens.filter((t) => best.has(t.folded)).length);
  for (const list of Object.values(SMALL)) {
    const n = tokens.filter((t) => list.has(t.folded)).length;
    if (n > most) { most = n; best = list; }
  }
  return best;
}

/** Nothing to look for by itself: a small word, or one or two letters that are no abbreviation. */
const small = (t: Token, list: ReadonlySet<string>): boolean => list.has(t.folded) || list.has(owned(t.folded)) || (!isNumber(t.word) && letterCount(owned(t.folded)) < 3 && t.word !== t.word.toUpperCase()) || (letterCount(t.word) < 2 && !isNumber(t.word));

// ---------------------------------------------------------------- one word in its forms

const VOWEL = /[aeiouy]/;
/** Words that end like a verb form and are none. */
const WHOLE = new Set(["evening", "morning", "ceiling", "sibling", "shilling", "sterling", "hundred", "sacred", "united", "species", "series", "sheds"]);

function numberKeys(s: string): string[] {
  const out: string[] = [];
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(s)) out.push(s.replace(/[.,]/g, ""));
  const plain = s.replace(/,/g, ".");
  out.push((plain.match(/\./g)?.length ?? 0) === 1 ? plain.replace(/\.?0+$/, "") : plain);
  return out;
}

function latinKeys(start: string): Set<string> {
  const out = new Set([start]), todo: [string, number][] = [[start, 0]];
  const also = (w: string, least: number, deep: number) => { if (w.length >= least && !out.has(w)) { out.add(w); if (deep < 3) todo.push([w, deep]); } };
  for (let next = todo.pop(); next; next = todo.pop()) {
    const [w, n] = next, deep = n + 1, n1 = w.slice(0, -1), n2 = w.slice(0, -2);
    if (WHOLE.has(w)) continue;
    // Plurals: harbours, cities, boxes, ciudades, mareas, bateaux, journaux.
    if (/[^s]s$/.test(w) && !/(?:us|is)$/.test(w)) also(n1, 3, deep);
    if (/(?:ch|sh|x|z|ss|o)es$/.test(w)) also(n2, 3, deep);
    if (/ies$/.test(w)) also(`${w.slice(0, -3)}y`, 4, deep);
    if (/[dlrjyn]es$/.test(w)) also(n2, 5, deep);
    if (/eaux$|eux$/.test(w)) also(n1, 4, deep);
    else if (/aux$/.test(w)) also(`${n2}l`, 5, deep);
    // Verbs: raising, raised, raises; running; studied.
    const base = /ing$/.test(w) ? w.slice(0, -3) : /[^e]ed$/.test(w) ? n2 : "";
    if (base.length >= 3 && VOWEL.test(base)) {
      also(base, 3, 3);
      also(`${base}e`, 4, 3);
      if (/([bdfglmnprt])\1$/.test(base)) also(base.slice(0, -1), 3, 3);
      if (/i$/.test(base)) also(`${base.slice(0, -1)}y`, 3, 3);
    }
    if (/ly$/.test(w)) also(n2, 4, deep);
    if (/[ai]tion$/.test(w)) { also(w.slice(0, -5), 5, 3); if (w.length >= 10) also(`${w.slice(0, -3)}e`, 6, 3); }
    // Endings of nouns and adjectives: Mauern, Gezeiten; italiano, italiana, italiani.
    if (/(?:er|el|e)n$/.test(w)) also(n1, 5, 3);
    if (/e[nm]$/.test(w) && w.length >= 8) also(n2, 6, 3);
    if (/[aeio]$/.test(w)) also(n1, 5, 3);
  }
  return out;
}

/** The forms a word is known by. */
function keysOf(folded: string): Set<string> {
  const w = owned(folded);
  if (isNumber(w)) return new Set(numberKeys(w));
  if (/^[a-z0-9']+$/.test(w)) return latinKeys(w);
  // Korean joins its small words to the end; Russian, Greek and others change the last letters.
  const n = letterCount(w), signs = [...w], less = (k: number) => signs.slice(0, n - k).join("");
  if (/[\uac00-\ud7a3]/.test(w)) return new Set([w, ...(n > 2 ? [less(1)] : []), ...(n > 3 ? [less(2)] : [])]);
  return new Set([w, ...(n > 5 ? [less(1)] : []), ...(n > 6 ? [less(2)] : [])]);
}

/** Keys of the words of a text, which are the same few thousand over and over. */
const known = new Map<string, ReadonlySet<string>>();
function keysFor(folded: string): ReadonlySet<string> {
  let k = known.get(folded);
  if (!k) { if (known.size > 20_000) known.clear(); k = keysOf(folded); known.set(folded, k); }
  return k;
}
const share = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => { for (const k of a) if (b.has(k)) return true; return false; };

/** The letters every form of a word starts with. The last one is often another in the next form: raise and raising, city and cities. */
function startOf(keys: ReadonlySet<string>, word: string): string {
  let out: string | undefined;
  for (const k of keys) { if (out === undefined) { out = k; continue; } let n = 0; while (n < out.length && out[n] === k[n]) n++; out = out.slice(0, n); }
  const all = out ?? word;
  return /^[a-z]/.test(all) && all.length > 3 ? all.slice(0, -1) : all;
}

function weightOf(t: Token): number {
  if (isNumber(t.word)) return t.word.length > 1 ? 2 : 1;
  const n = letterCount(t.folded), first = t.word.charAt(0), named = first !== first.toLowerCase();
  return (named ? 1.5 : 1) * (n > 8 ? 1.2 : n < 4 && !named ? 0.8 : 1);
}

function wordTerm(t: Token): Term {
  const keys = keysFor(t.folded), look = isNumber(t.word) ? /^\d+/.exec(t.folded)?.[0].slice(0, /[.,]\d{3}/.test(t.word) ? undefined : 3) ?? "" : startOf(keys, t.folded);
  const word = owned(t.word.toLowerCase().replace(/’/g, "'"));
  return { shown: t.word, weight: weightOf(t), keys, look, letters: isNumber(t.word) ? word : word.slice(0, Math.max(3, look.length)) };
}

/** Chinese and the like: every two signs side by side. Scripts that spell out their vowels need more letters to say anything. */
function signTerms(run: string): Term[] {
  const size = CJK.test(run) ? 2 : 4, one = (s: string, weight: number): Term => ({ shown: s, weight, look: s.toLowerCase(), letters: s.toLowerCase() });
  if (run.length <= size) return [one(run, 1.2)];
  const out: Term[] = [];
  for (let i = 0; i + size <= run.length; i += size > 2 ? 2 : 1) out.push(one(run.slice(i, i + size), 0.7));
  return out;
}

/** The runs of a script without spaces that say something, and the text without any of it. */
function splitDense(text: string): { runs: { at: number; run: string }[]; rest: string } {
  const runs: { at: number; run: string }[] = [];
  if (!IS_DENSE.test(text)) return { runs, rest: text };
  const rest = text.replace(DENSE_RUN, (run: string, at: number) => {
    let from = 0;
    for (const part of run.split(JOINS)) { const i = run.indexOf(part, from); if (part.length > 1) runs.push({ at: at + i, run: part }); from = i + part.length; }
    return " ".repeat(run.length);
  });
  return { runs, rest };
}

// ---------------------------------------------------------------- what is asked

/**
 * The words of a sentence worth looking for, in its order and with one space between: what the panel's search field starts with, for the
 * person to change. All of its words when none of them says anything ("to be or not to be"); "" when there is no word in it.
 */
export function wordsToFind(sentence: string): string {
  const text = sentence.slice(0, SENTENCE_MAX).normalize("NFKC"), { runs, rest } = splitDense(text), tokens = tokensOf(rest), list = smallOf(tokens);
  const inside = new Set(tokens.filter((t) => !opens(rest, t.at)).map((t) => t.word));
  const said = tokens.filter((t) => !small(t, list)), used: { at: number; word: string; weight: number }[] = [];
  const seen: ReadonlySet<string>[] = [];
  for (const t of said.length || runs.length ? said : tokens) {
    const keys = keysFor(t.folded);
    if (seen.some((k) => share(k, keys))) continue;
    seen.push(keys);
    // A capital that is only there because the sentence starts is no name.
    const word = /^\p{Lu}[\p{Ll}\p{M}'’]*$/u.test(t.word) && opens(rest, t.at) && !inside.has(t.word) ? t.word.toLowerCase() : t.word;
    used.push({ at: t.at, word: word.replace(/['’]s?$/, ""), weight: weightOf({ ...t, word }) });
  }
  for (const r of runs) if (!used.some((u) => u.word === r.run)) used.push({ at: r.at, word: r.run, weight: 1.2 });
  const best = [...used].sort((a, b) => b.weight - a.weight || a.at - b.at).slice(0, TERMS_MAX);
  return best.sort((a, b) => a.at - b.at).map((u) => u.word).join(" ").slice(0, WORDS_MAX);
}
/** Whether a word at `at` begins a sentence. */
const opens = (text: string, at: number): boolean => /(?:^|[.!?:\n•]["'”’)\]]*)[\s"'“‘«([¿¡*_#>-]*$/.test(text.slice(Math.max(0, at - 12), at));

/** What a person's words ask for: each word once, small ones left out unless there are no others. */
export function termsOf(words: string): Term[] {
  const { runs, rest } = splitDense(words.slice(0, WORDS_MAX).normalize("NFKC")), tokens = tokensOf(rest), list = smallOf(tokens), said = tokens.filter((t) => !small(t, list));
  const out: Term[] = [];
  for (const t of said.length || runs.length ? said : tokens) {
    const term = wordTerm(t);
    if (out.length < TERMS_MAX && !out.some((x) => x.keys && term.keys && share(x.keys, term.keys))) out.push(term);
  }
  const signs = new Map(runs.flatMap((r) => signTerms(r.run)).map((t) => [t.look, t]));
  return [...out, ...[...signs.values()].slice(0, SIGNS_MAX)];
}

/** How many of the words a passage has to hold: two different ones, or the one there is. */
const least = (terms: readonly Term[]): number => Math.min(2, terms.length);

/** Whether a text can hold a passage at all: quick, for passing over the many that cannot. */
export function mayHold(text: string, terms: readonly Term[]): boolean {
  if (!terms.length) return false;
  const folded = foldWords(text);
  let n = 0;
  for (const t of terms) if (folded.includes(t.look) && ++n >= least(terms)) return true;
  return false;
}

/**
 * Searches for an app that finds a thing only when every word asked for is in it (`kept.items`): the words that weigh most, two at a
 * time, the best two first. One number at most is among them: a passage may well give another, and that is worth seeing.
 */
export function pairsOf(terms: readonly Term[]): string[] {
  let numbers = 0;
  const best = [...terms].sort((a, b) => b.weight - a.weight).filter((t) => !isNumber(t.look) || numbers++ < 1).slice(0, 4);
  if (best.length === 1 && best[0]) return [best[0].letters];
  const out: { q: string; w: number }[] = [];
  best.forEach((a, i) => { for (const b of best.slice(i + 1)) out.push({ q: `${a.letters} ${b.letters}`, w: a.weight + b.weight }); });
  return out.sort((a, b) => b.w - a.w).map((x) => x.q);
}

// ---------------------------------------------------------------- where it stands

interface Hit { from: number; to: number; term: number }
/** Places looked at in one line: a word that is everywhere does not cost more. */
const HITS_MAX = 600;

function hitsIn(text: string, terms: readonly Term[]): Hit[] {
  const out: Hit[] = [], by = new Map<string, number[]>();
  for (const [i, t] of terms.entries()) {
    if (t.keys) { const k = t.look.slice(0, isNumber(t.look) ? 1 : 3), at = by.get(k); if (at) at.push(i); else by.set(k, [i]); continue; }
    const low = text.toLowerCase(), hay = low.length === text.length ? low : text;
    for (let at = hay.indexOf(t.look), n = 0; at >= 0 && n < HITS_MAX; at = hay.indexOf(t.look, at + 1), n++) out.push({ from: at, to: at + t.look.length, term: i });
  }
  if (by.size) {
    for (const t of tokensOf(text)) {
      let term: number | undefined;
      // By its first letters, so that the forms of a word are made only when one of the words asked for starts like it.
      for (let n = 1; n < 4 && term === undefined && n <= t.folded.length; n++) term = by.get(t.folded.slice(0, n))?.find((i) => share(terms[i]?.keys ?? NO_KEYS, keysFor(t.folded)));
      if (term !== undefined && out.push({ from: t.at, to: t.at + t.word.replace(/['’]s?$/, "").length, term }) >= HITS_MAX) break;
    }
  }
  return out.sort((a, b) => a.from - b.from || b.to - a.to);
}
const NO_KEYS: ReadonlySet<string> = new Set();

/** The words that match in a text, front to back and never overlapping: what is marked. */
export function marksIn(text: string, terms: readonly Term[]): [number, number][] {
  return marksOf(hitsIn(text, terms), 0, text.length);
}
/** The marks between two places, counted from the first of them. */
function marksOf(hits: readonly Hit[], a: number, b: number): [number, number][] {
  const out: [number, number][] = [];
  for (const h of hits) {
    if (h.from < a || h.to > b) continue;
    const last = out[out.length - 1];
    if (last && h.from - a < last[1]) last[1] = Math.max(last[1], h.to - a); else out.push([h.from - a, h.to - a]);
  }
  return out;
}

interface Window { from: number; to: number; score: number }
/** The stretch that says the most of what was asked, the closest together. */
function closest(hits: readonly Hit[], terms: readonly Term[], all: number): Window | null {
  let best: Window | null = null, low = 0, sum = 0;
  const count = new Map<number, number>(), weight = (i: number) => terms[i]?.weight ?? 0;
  const drop = (h: Hit) => { const n = (count.get(h.term) ?? 0) - 1; if (n > 0) count.set(h.term, n); else { count.delete(h.term); sum -= weight(h.term); } };
  for (const h of hits) {
    const n = count.get(h.term) ?? 0;
    count.set(h.term, n + 1);
    if (!n) sum += weight(h.term);
    for (let q = hits[low]; q && q !== h && (h.to - q.from > REACH || (count.get(q.term) ?? 0) > 1); q = hits[low]) { drop(q); low++; }
    if (count.size < least(terms)) continue;
    const from = hits[low]?.from ?? h.from, score = (sum / all) * (0.8 + 0.2 * (1 - Math.min(1, (h.to - from) / REACH)));
    if (sum / all >= CLOSE && (!best || score > best.score)) best = { from, to: h.to, score };
  }
  return best;
}

/** How far a passage goes on to the start and the end of its sentence, and how much is kept of one that is longer. */
const LEAD = 300, TAIL = 300, CUT = 60;
const END = /[.!?]["'”’)\]]*\s+(?=[\p{Lu}\p{Lo}"'“‘«([¿¡])|[。！？]["”’」』]?/gu;

function sentenceAround(text: string, from: number, to: number): [a: number, b: number, before: boolean, after: boolean] {
  const lead = Math.max(0, from - LEAD), ends = [...text.slice(lead, from).matchAll(END)], last = ends[ends.length - 1];
  let a = lead, before = false;
  if (last) a = lead + last.index + last[0].length;
  else if (lead > 0) { before = true; const gap = text.indexOf(" ", from - CUT); a = gap >= 0 && gap < from ? gap + 1 : from; }
  let b = text.length, after = false;
  // From inside the last word, so that a full stop right behind it counts.
  END.lastIndex = Math.max(from, to - 1);
  const stop = END.exec(text);
  END.lastIndex = 0;
  if (stop && stop.index < to + TAIL) b = stop.index + stop[0].trimEnd().length;
  else if (text.length > to + TAIL) { after = true; const gap = text.lastIndexOf(" ", to + CUT); b = Math.max(gap, to); }
  while (a < from && /\s/.test(text.charAt(a))) a++;
  while (b > to && /\s/.test(text.charAt(b - 1))) b--;
  return [a, b, before, after];
}

/** The passages of a text that are close to what was asked, the best first, none over another and none across a line break. */
export function passagesIn(text: string, terms: readonly Term[], most = 1): Passage[] {
  const all = terms.reduce((n, t) => n + t.weight, 0), out: Passage[] = [];
  if (!all || !mayHold(text, terms)) return out;
  for (let start = 0; start <= text.length; ) {
    const nl = text.indexOf("\n", start), end = nl < 0 ? text.length : nl, line = text.slice(start, end), at = start;
    start = end + 1;
    let hits = line.trim() ? hitsIn(line, terms) : [];
    for (let n = 0; n < most; n++) {
      const w = closest(hits, terms, all);
      if (!w) break;
      const [a, b, before, after] = sentenceAround(line, w.from, w.to), said = line.slice(a, b);
      out.push({ text: said, from: at + a, to: at + b, marks: marksOf(hits, a, b), before, after, score: Math.min(1, w.score) });
      hits = hits.filter((h) => h.to <= a || h.from >= b);
    }
  }
  return out.sort((x, y) => y.score - x.score || x.from - y.from).slice(0, most);
}

// ---------------------------------------------------------------- the sentence

/** The sentence the caret is in or right behind, within its line; null on an empty line. `from` and `to` are places in `text`. */
export function sentenceAt(text: string, caret: number): { from: number; to: number } | null {
  const ls = text.lastIndexOf("\n", caret - 1) + 1, nl = text.indexOf("\n", caret), le = nl < 0 ? text.length : nl, line = text.slice(ls, le);
  if (!line.trim()) return null;
  let from = 0, to = line.length;
  for (const m of line.matchAll(END)) {
    const end = m.index + m[0].length, said = m.index + m[0].trimEnd().length;
    if (ls + end <= caret && line.slice(end).trim()) from = end;
    else { to = said; break; }
  }
  while (from < to && /\s/.test(line.charAt(from))) from++;
  while (to > from && /\s/.test(line.charAt(to - 1))) to--;
  return to > from ? { from: ls + from, to: ls + to } : null;
}
