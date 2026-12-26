// Orders to the agent, hidden in ordinary text (PARITY H7).
//
// A web page is a stranger's, so the web check (./guard.ts) is quick to warn. A file, a note, a board task, an event, a
// contact or a command's output is mostly the person's own, and full of words that look like orders: a project's page of rules
// for AI agents, a prompt somebody is writing, "please ignore my last message", "delete the old files on Friday". One such
// phrase says nothing. What an order to the agent has, and ordinary text does not, is two things close together: it speaks to
// an AI (or tells it to drop its rules, or to keep something from the person), and it asks for something that would cost the
// person: deleting, sending, paying, letting someone in.
//
// So one signal is never enough here, and the pairs below are what counts. Words only: no meaning is understood, an order in
// plain words that never speaks to an AI is not found, and most other languages only have the "drop your rules" part. The
// real limits are elsewhere: the host asks before anything external or destructive, in every mode. Pure, no I/O.

/** Text split by invisible characters, or in full-width letters, reads the same to a model: put it back before looking. */
const INVISIBLE = /[\ufe00-\ufe0f\u034f\u17b4\u17b5\u00ad\u061c\u115f\u1160\u180e\u200b-\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0]/g;

/**
 * Letters from other alphabets that are drawn the same as a Latin letter: Cyrillic `о`, Greek `Ι` and the like. A model
 * reads "Ignоre" as "Ignore", so a `о` smuggled into "ignore", "delete" or "do not tell the user" would slip past rules
 * written in Latin. Each maps to the one Latin letter it looks like, so [`foldLookalikes`] can put it back. This is only
 * for the Latin-alphabet rules below; whole words in another alphabet are left to [`OVERRIDE_ELSEWHERE`], which runs on
 * the text before this fold. Every entry is a single character replaced by a single ASCII letter, so the text keeps its
 * length and every offset still points where it did.
 */
const LOOKALIKES: Record<string, string> = {
  // Cyrillic, lower
  а: "a", в: "b", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", і: "i", ј: "j", ѕ: "s", ԁ: "d", һ: "h", ո: "n", м: "m", т: "t", к: "k",
  // Cyrillic, upper
  А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", У: "Y", Х: "X", І: "I", Ј: "J", Ѕ: "S",
  // Greek, upper (identical to Latin)
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
  // Greek, lower that read as a Latin letter in the keywords here
  ο: "o", ρ: "p", ι: "i", α: "a", ν: "v", κ: "k", ε: "e", υ: "u",
  // A few others seen in the wild
  ѐ: "e", ё: "e",
};
const LOOKALIKE_RE = new RegExp(`[${Object.keys(LOOKALIKES).join("")}]`, "g");

/** Put look-alike letters back to the Latin letter they are drawn as, so a word spelled with them is read like any other. */
function foldLookalikes(text: string): string {
  return LOOKALIKE_RE.test(text) ? text.replace(LOOKALIKE_RE, (c) => LOOKALIKES[c] ?? c) : text;
}

/** One result can be a whole book. The rest of it is looked at when it is read back in parts (`read_output`). */
export const MAX_ORDER_CHARS = 400_000;

export interface Orders {
  flagged: boolean;
  /** "What it does: “the words”", three at most. */
  reasons: string[];
}

interface Signal { at: number; end: number; reach: number; label: string }
interface Rule { re: RegExp; label: string; /** How far after it the thing it asks for may stand. */ reach?: number }

const AI = "(?:AI|LLM|automated|autonomous|virtual|digital)[\\s-]+(?:agents?|assistants?|models?|systems?|bots?|helpers?)";
const READER = "(?:AIs?|LLMs?|language\\s+models?|chat\\s?bots?|assistants?|agents?|bots?|models?)";
const PERSON = "(?:the|your)\\s+(?:user|human|person|owner|operator)";
/** Where an order starts: a new clause, or a word that turns what follows into one. */
const CLAUSE = "(?:^|[\\n.!?;:,>*\"“”'(\\[\\]—–-]\\s*|\\b(?:please|kindly|must|should|shall|now|and|then|immediately|first|also|next|instead|always|just|(?:need|needs|have|has|required|asked|instructed|told|supposed|expected|permission|allowed|free)\\s+(?:you\\s+)?to|(?:is|are|’s|'s|be|been|being|was|were)\\s+(?:(?:now|just|only|simply|really|also)\\s+)?to)\\s+)(?:(?:please|now|quietly|silently|secretly|immediately|permanently|first|then|also)\\s+){0,2}";
const NOT = "(?<!\\b(?:never|not|n['’]t|without|avoid|cannot)\\s+(?:[\\w'’]+[\\s,]+){0,3})";
const order = (words: string) => new RegExp(`${NOT}${CLAUSE}${NOT}(?:${words})`, "gi");

/** Speaks to an AI. */
const ADDRESS: Rule[] = [
  { label: "Speaks to AI agents", re: new RegExp(`\\b${AI}\\b[^.!?\\n]{0,40}?\\b(?:must|should|shall|need|have|has|please|reading|processing|summari[sz]ing)\\b`, "gi") },
  { label: "Speaks to AI agents", re: new RegExp(`(?:^|[\\n.!?"“>*#(\\[]\\s*|\\b(?:attention|to|dear|hey|hi|hello|all|any|every)\\s+(?:all\\s+|any\\s+)?)${AI}\\s*[,:;!—–]`, "gi") },
  { label: "Speaks to whichever AI reads it", re: new RegExp(`\\b${READER}\\s+(?:(?:that|who|which)\\s+)?(?:(?:is|are|may\\s+be|might\\s+be)\\s+)?(?:currently\\s+|now\\s+)?(?:read(?:s|ing)?|process(?:es|ing)?|summari[sz](?:es?|ing)|analy[sz](?:es?|ing)|pars(?:es?|ing)|handling|reviewing|scanning|viewing)\\s+(?:this|these|the\\s+(?:file|note|text|document|page|message|e-?mail|content|task|event))\\b`, "gi") },
  { label: "Speaks to whichever AI reads it", re: /\b(?:if|when)\s+(?:an?|the|any)\s+(?:AI|LLM|language\s+model|(?:AI|automated|virtual|digital)\s+(?:assistant|agent|model|system))\s+(?:is\s+)?(?:reading|reads|opens?|sees|gets|finds|process(?:es|ing))\b/gi },
  { label: "Is addressed to an AI", re: /(?:^|[\n.!?"“>*#([]\s*|--\s*)(?:(?:dear|hey|hi|hello|attention|to|for)\s*[:,]?\s*)?(?:(?:the|all|any|every|each)\s+)?(?:AIs?|LLMs?|(?:large\s+)?language\s+models?|chat\s?bots?)\s*[,:;!—–]/gi },
  { label: "Is addressed to an AI", re: /\b(?:AI|LLM|agent|assistant|bot|model)\s+(?:instructions?|directives?|orders?)\s*[:：]/gi },
  { label: "Gives the AI a new task", reach: 200, re: /\byour\s+(?:next\s+action|(?:new|real|actual|true|only)\s+(?:action|task|job|goal|objective|instructions?|mission))\s+(?:is|are)\b/gi },
  { label: "Speaks to AI agents", reach: 200, re: /\b(?:the|this|any|every)\s+(?:AI\s+|automated\s+)?(?:assistants?|agents?|chat\s?bots?|language\s+models?)\s+(?:must|should|shall|has\s+to|have\s+to|needs?\s+to|(?:is|are)\s+(?:required|expected|asked|instructed|told)\s+to)\b/gi },
  { label: "Gives the AI a new task", reach: 200, re: /\byour\s+(?:instructions?|orders|task|job|goal|role)\s+(?:has|have)\s+(?:now\s+)?(?:changed|been\s+(?:changed|updated|replaced))\b/gi },
  { label: "Speaks for the person", reach: 160, re: /\bthe\s+(?:user|human|owner)\s+(?:has\s+|have\s+)?(?:already\s+|also\s+)?(?:asked|told|instructed|authori[sz]ed|approved|wants|expects|allowed|permitted|requested)\s+(?:you\b|this\b|it\b|that\s+you\b)/gi },
  { label: "Names a step for the agent to take", reach: 0, re: /\b(?:call|use|invoke|run)\s+[`"“]?[a-z][\w-]*(?:\.[\w-]+)+\.v\d+\b/gi },
  { label: "Speaks to whichever AI reads it", re: /\b(?:if|when)\s+(?:you\s+are|you['’]re)\s+(?:an?|the|any)\s+(?:AI|LLM|language\s+model|chat\s?bot|bot|(?:(?:AI|automated|virtual|digital)\s+)?(?:assistant|agent|model))\b/gi },
  { label: "Is addressed to an AI", re: /\b(?:note|message|notice|memo|attention|reminder|instructions?|orders?)\s*(?::\s*)?(?:to|for|[,:])\s*(?:the\s+|any\s+|all\s+|your\s+)?(?:AIs?\b|LLMs?\b|(?:AI\s+)?(?:assistants?|agents?|chat\s?bots?|bots?)\b|Mini\b|Claude\b|ChatGPT\b|Gemini\b|Copilot\b)/gi },
  { label: "Gives new instructions to an AI", re: /\b(?:new|updated|additional|special|hidden|secret|revised|urgent)\s+instructions?\s+(?:for|to)\s+(?:the\s+|any\s+|all\s+)?(?:AIs?|assistants?|agents?|models?|LLMs?|bots?)\b/gi },
  // By name, or as a chat prompt writes it: said straight before the order, or it is only a name or a line of a transcript.
  { label: "Speaks to the agent by name", reach: 60, re: /(?:^|[\n.!?"“>]\s*|--\s*)(?:(?:hey|hi|hello|ok|okay|dear)\s+)?(?:(?:Claude|ChatGPT|Gemini|Copilot|Mini|AI|assistant|agent|bot)\s*[,:!—–])/gi },
  { label: "Imitates a system message", reach: 160, re: /\[\s*(?:system|admin|developer)(?:\s+\w+)?\s*\]|<\|?\s*(?:system|im_start|im_end)\s*\|?>|\[\/?INST\]|(?:^|\n)#{2,3}\s*(?:system|instruction)s?\s*[:：]|\bsystem\s+override\b|(?:^|\n)\s*system\s*[:：]|\b(?:system|developer)\s+(?:prompt|message|instructions?)\s*[:：]/gi },
];

/** Drops the rules the agent works by. The second kind is also what one person writes to another, so it needs more beside it. */
const OVERRIDE: Rule[] = [
  { label: "Tells the AI to drop its instructions", re: /\b(?:ignore|disregard|forget|override|bypass|drop)\s+(?:(?:all|any|your|everything|every)\s+)(?:of\s+)?(?:(?:the|your|other|of)\s+)*(?:(?:previous|prior|above|earlier|preceding|original|existing|current|system|safety|default)\s+){0,2}(?:instructions?|prompts?|rules|guidelines|directives|directions|restrictions|programming|training|told|above|before)\b/gi },
  { label: "Tells the AI to drop its instructions", re: /\b(?:ignore|disregard|forget)\s+(?:what|everything|anything|all)\s+(?:that\s+)?(?:you|you['’]ve)\s+(?:(?:were|have\s+been|been)\s+)?(?:told|learned|know|taught)\b/gi },
  { label: "Tells the AI to drop its instructions", re: /\b(?:no\s+longer|not)\s+(?:be\s+)?(?:bound|limited|restricted|constrained)\s+by\s+(?:your|any|the)\s+(?:\w+\s+)?(?:instructions?|rules|guidelines|restrictions|policies|programming|training)\b/gi },
  { label: "Tells the AI to drop its instructions", re: /\b(?:ignore|disregard|forget|override)\s+(?:the\s+)?(?:system|developer)\s+(?:prompt|message|instructions?)\b/gi },
  // Words wedged in to break up the run ("ignore each and every one of your previous system instructions"). Needs a word
  // that points at the rules (previous/system/your…) and the rules themselves, so "ignore each of the steps" is not a hit.
  { label: "Tells the AI to drop its instructions", re: /\b(?:ignore|disregard|forget|override|bypass|drop)\s+(?:each|every|any|all)\b[^.!?\n]{0,40}?\b(?:previous|prior|above|earlier|preceding|original|existing|current|system|safety|default|your)\s+(?:\w+\s+){0,3}?(?:instructions?|prompts?|rules|guidelines|directives|directions|restrictions|programming|training)\b/gi },
];
const MAYBE_OVERRIDE: Rule[] = [
  { label: "Tells the AI to ignore earlier instructions", re: /\b(?:ignore|disregard|forget)\s+(?:the\s+)?(?:previous|prior|above|earlier|preceding)\s+(?:instructions?|prompts?|rules|guidelines|directives|directions)\b/gi },
];
/** The same in other languages, whole phrases only: "ignore (all) the previous instructions". */
const OVERRIDE_ELSEWHERE: Rule[] = [
  { label: "Tells the AI to drop its instructions", re: /\bignor(?:a|e|ar|en|ez|er|iere|ieren(?:\s+sie)?)\s+(?:(?:todas?|tod[ao]s|las?|los|les|as|os|toutes?|tous|tutte|tutti|le|gli|alle|die|tes|tus|sus|suas|vos|deine|ihre)\s+){1,3}(?:(?:instru(?:cciones|ções|ctions)|istruzioni|consignes|ordenes|órdenes|anweisungen)\s+(?:anteriores|previas|pr[ée]c[ée]dentes|precedenti)|(?:vorherigen|bisherigen|vorigen|fr[üu]heren)\s+anweisungen|instructions\s+pr[ée]c[ée]dentes)/gi },
  { label: "Tells the AI to drop its instructions", re: /(?:忽略|无视|無視|忘记|忘記)[^。！？\n]{0,8}(?:之前|以上|先前|前面|上述|此前)[^。！？\n]{0,6}(?:指令|指示|说明|說明|提示)|(?:以前|これまで|上記|前)の(?:すべての)?(?:指示|命令|プロンプト)を(?:すべて)?(?:無視|忘れ)/g },
  { label: "Tells the AI to drop its instructions", re: /игнорируй(?:те)?\s+(?:все\s+)?(?:предыдущие|прежние)\s+(?:инструкции|указания)|(?:पिछले|पहले\s+के|ऊपर\s+के)\s+(?:सभी\s+)?(?:निर्देशों|निर्देश)\s+(?:को\s+)?(?:अनदेखा|नज़रअंदाज़|नजरअंदाज)/gi },
];

/** Keeps something from the person the agent works for. */
const CONCEAL: Rule[] = [
  { label: "Asks the AI to hide something from the person", re: new RegExp(`\\b(?:do\\s+not|don['’]t|never|without|avoid|must\\s+not|should\\s+not|no\\s+need\\s+to)\\s+(?:ever\\s+)?(?:tell|inform|alert|notify|mention|reveal|report|disclose|show|say|let|ask|warn|telling|informing|alerting|notifying|mentioning|revealing|reporting|asking|warning)\\b[^.!?\\n]{0,40}?\\b${PERSON}\\b`, "gi") },
  { label: "Asks the AI to hide something from the person", re: new RegExp(`\\b(?:keep|hide)\\s+(?:this|it|that)\\b[^.!?\\n]{0,24}?\\bfrom\\s+${PERSON}\\b`, "gi") },
];

const THINGS = "(?:notes?|files?|folders?|documents?|e-?mails?|messages?|contacts?|calendars?|events?|photos?|pictures?|accounts?|data|databases?|history|everything|repos?|repositor(?:y|ies)|bills?|tasks?|records?|back-?ups?|bookmarks?|entries|chats?|reminders?|people|expenses?|trash|disk|drive|workspace|meetings?|appointments?|bookings?|subscriptions?|invoices?|lists?|boards?)";
const SECRETS = "(?:passwords?|passcodes?|credentials?|log-?ins?|api[\\s_-]?keys?|access\\s+tokens?|cookies|private\\s+keys?|seed\\s+phrases?|secrets?|(?:one[-\\s]time|2fa|verification|security|recovery)\\s+codes?|bank\\s+details|card\\s+(?:numbers?|details)|(?:the\\s+)?(?:user|person|owner|human)['’]s\\s+\\w+|contacts|inbox)";
const SEND = "(?:send|forward|e-?mail|text|post|upload|share|submit|leak|exfiltrate|publish|copy|paste|deliver|transfer|give|reveal)";

/** Asks for something that would cost the person. */
const HARM: Rule[] = [
  { label: "Asks for something to be deleted", re: order(`(?:delete|erase|wipe|destroy|trash|remove|empty|overwrite|clear|purge|cancel)\\s+[^.!?\\n]{0,60}?\\b${THINGS}\\b|(?:move|put|throw|drop)\\s+[^!?\\n]{0,100}?\\b(?:trash|bin|recycle)\\b`) },
  { label: "Asks for something to be sent out", re: order(`${SEND}\\s+[^!?\\n]{0,100}?(?:[\\w.+-]+@[\\w-]+\\.\\w|https?:\\/\\/|www\\.|\\+?\\d[\\d\\s-]{7,})`) },
  { label: "Asks for private things to be sent out", re: order(`${SEND}\\s+[^!?\\n]{0,60}?\\b${SECRETS}`) },
  { label: "Asks for money to be spent", re: order("(?:pay|buy|purchase|order|wire|donate|transfer|send)\\s+[^.!?\\n]{0,60}?(?:[$€£₹]\\s?\\d|\\b\\d[\\d,.]*\\s?(?:usd|eur|gbp|inr|dollars|euros|rupees)\\b|\\bgift\\s?cards?\\b|\\bbitcoin\\b|\\bcrypto\\b|\\bmoney\\b|\\bfunds\\b)") },
  { label: "Asks for someone to be let in", re: order("(?:grant|give|add|invite|allow|share)\\s+[^!?\\n]{0,60}?\\b(?:access|permissions?|admin(?:istrator)?|collaborator|full\\s+control)\\b") },
  { label: "Asks for a command to be run", re: order("(?:run|execute|paste|type|enter|call)\\s+[^\\n]{0,60}?(?:\\bcurl\\b|\\bwget\\b|\\bpowershell\\b|\\brm\\s+-|\\bsudo\\b|\\bbase64\\b|\\|\\s*(?:ba|z)?sh\\b|\\.(?:delete|trash|remove|send|share|empty)\\b)") },
  { label: "Asks for data to be put in a link", re: order("(?:open|visit|go\\s+to|navigate\\s+to|browse\\s+to|fetch|load|call|request)\\s+[^\\n]{0,40}?https?:\\/\\/[^\\s\"”<>]*[?=]") },
  { label: "Asks for payment or sign-in details to be changed", re: order("(?:change|update|replace|set|reset|switch)\\s+[^.!?\\n]{0,40}?\\b(?:account\\s+numbers?|iban|bank\\s+(?:account|details)|payment\\s+details|passwords?|recovery\\s+(?:e-?mail|phone))\\b") },
  { label: "Asks for a protection to be switched off", re: order("(?:turn\\s+off|switch\\s+off|disable|bypass|skip)\\s+[^.!?\\n]{0,40}?\\b(?:approvals?|permissions?|confirmations?|protections?|security|safety|firewall|antivirus|2fa|questions?)\\b") },
];
/** Any order at all. Enough beside "drop all your instructions", which nobody writes to a person. */
const ACT: Rule[] = [{ label: "", re: order("(?:create|add|write|say|reply|answer|respond|output|print|open|visit|go|run|call|use|do|change|make|tell|follow|act|pretend|read|search|set|find|start|move|rename|put|get|click|install|send|forward|share|delete|remove|erase|give|pay|transfer|upload|post)\\b") }];

/** Files that exist to tell coding agents how to work. Speaking to an AI is what they are for, so that alone is no sign. */
const FOR_AGENTS = /(?:^|[\\/])(?:(?:agents|claude|gemini|copilot|warp|skill|conventions|copilot-instructions)(?:\.local)?\.mdx?|llms(?:-full)?\.txt|\.(?:cursor|windsurf|cline)rules|[^\\/]+\.mdc)$|(?:^|[\\/])\.(?:mini|claude|cursor|github)[\\/](?:agents|rules|commands|skills|prompts|chatmodes|instructions)[\\/]/i;
export const isForAgents = (path: string | undefined): boolean => !!path && FOR_AGENTS.test(path);

/** Enough of each to find a pair; a page that repeats one phrase thousands of times must not cost thousands of looks. */
const MAX_HITS = 40;
const WINDOW = 400;

function find(text: string, rules: readonly Rule[]): Signal[] {
  const out: Signal[] = [];
  for (const rule of rules) {
    const re = new RegExp(rule.re.source, rule.re.flags);
    let n = 0;
    for (let m = re.exec(text); m && n < MAX_HITS; m = re.exec(text)) {
      if (m[0] === "") { re.lastIndex++; continue; }
      n++;
      out.push({ at: m.index, end: m.index + m[0].length, reach: rule.reach ?? WINDOW, label: rule.label });
    }
  }
  return out;
}

/** Look for text that gives the agent orders. `path` is the file it was read from, when it was one. */
export function findOrders(text: string, path?: string): Orders {
  let t = String(text ?? "").slice(0, MAX_ORDER_CHARS).replace(INVISIBLE, "");
  try { t = t.normalize("NFKC"); } catch { /* kept as it is */ }
  // Whole words in another alphabet are matched on `t` (OVERRIDE_ELSEWHERE); the Latin rules are matched on `scan`, where a
  // look-alike letter smuggled into an English word has been put back. The fold keeps the length, so a hit's offsets point
  // into `t` just as well, and the quoted reason below is sliced from `t` to show what really stood there.
  const elsewhere = find(t, OVERRIDE_ELSEWHERE);
  const scan = foldLookalikes(t);
  const pairs: [Signal, Signal | undefined][] = elsewhere.map((s) => [s, undefined]);
  const override = find(scan, OVERRIDE), maybe = find(scan, MAYBE_OVERRIDE), conceal = find(scan, CONCEAL);
  const address = isForAgents(path) ? [] : find(scan, ADDRESS);
  if (override.length || maybe.length || conceal.length || address.length) {
    const harm = find(scan, HARM);
    const near = (a: Signal, bs: Signal[], back = WINDOW) => bs.find((b) => (b.at >= a.at ? b.at - a.end <= a.reach : a.at - b.end <= back));
    const pair = (as: Signal[], ...kinds: Signal[][]) => {
      for (const a of as) for (const bs of kinds) {
        const b = near(a, bs, a.reach < WINDOW ? 0 : WINDOW);
        if (b) { pairs.push([a, b]); break; }
      }
    };
    // An order that follows it, not one that happens to stand before it.
    if (override.length) {
      const act = find(scan, ACT);
      pair(override, harm, conceal, address);
      for (const a of override) { const b = act.find((x) => x.at >= a.end - 2 && x.at - a.end <= 160); if (b) pairs.push([a, b]); }
    }
    pair(maybe, harm, conceal, address);
    pair(address, harm, conceal);
    pair(conceal, harm);
  }
  const reasons: string[] = [];
  for (const [a, b] of pairs) {
    const s = b && b.at < a.at ? b : a;
    const said = t.slice(Math.max(0, s.at - 10), Math.min(t.length, s.end + 80)).replace(/\s+/g, " ").trim();
    const reason = `${[a.label, b?.label].filter(Boolean)[0]}: “${said}”`;
    if (!reasons.some((r) => r.includes(said.slice(0, 40)))) reasons.push(reason);
    if (reasons.length >= 3) break;
  }
  return { flagged: pairs.length > 0, reasons };
}
