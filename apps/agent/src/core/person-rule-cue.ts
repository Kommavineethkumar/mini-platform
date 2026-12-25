// Whether a message sounds like a rule for good ("From now on, never book before 10"). It only decides whether the chat offers
// to keep it; nothing is kept without the person's press. Small, so that the chat does not load the reader for it.

/** The rule in such a message, without the words that only say it is one. */
export const ruleIn = (message: string): string => {
  const t = message.replace(/\s+/g, " ").trim().replace(/^(?:(?:please|mini|from now on|in future|going forward|remember(?: to| that you should|:)?)\s*,?\s+)+/i, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** The same in the other languages rules are read in (person-rule-languages.ts): how such a message begins, or what stands in it. */
const ELSEWHERE = [
  /^(?:bitte,?\s+)?(?:ab (?:jetzt|sofort)\b|in zukunft\b|künftig\b|(?:buche?|sende?|schicke?|schreibe?|lösche?|kaufe?|plane?)\s+(?:\S+\s+){0,3}(?:nie|niemals)\b|(?:nie|niemals)\b|keine?n?\s+(?:termine?|meetings?|e-?mails?|nachrichten|anrufe)\b|frage?\s+mich\s+(?:immer\s+|erst\s+)?,?\s*bevor\b)/i,
  /^(?:por favor,?\s+)?(?:nunca\b|jam[aá]s\b|(?:de|a partir de) ahora\b|preg[uú]ntame\s+(?:siempre\s+)?antes de\b|ninguna?\s+(?:reuni[oó]n|cita)\b|n[aã]o\s+\S+\s+nunca\b|de agora em diante\b|(?:me\s+)?pergunte(?:-me)?\s+(?:sempre\s+)?antes de\b|nenhuma?\s+reuni[aã]o\b)/i,
  /^(?:à partir de maintenant|désormais|dorénavant|(?:ne\s|n')\S+\s+jamais\b|jamais\b|(?:pas|aucune?) (?:de )?(?:réunion|rendez-vous|e-?mail|message)|demande-moi\s+(?:toujours\s+)?avant\b)/i,
  /^(?:d'ora in poi|da ora in poi|non\s+\S+\s+mai\b|mai\b|chiedimi\s+(?:sempre\s+)?prima di\b|niente\s+(?:riunioni|appuntamenti|e-?mail)\b)/i,
  /^(?:अब से|आगे से)|कभी.*(?:मत|न |नहीं)|पहले.*(?:मुझसे|मुझे) पूछ/, /^(?:இனிமேல்|இனி )|ஒருபோதும்|முன்(?:பு)? என்னிடம் கே/,
  /^(?:今後|これから)|(?:絶対に|決して|二度と).*ない|前に(?:は)?(?:必ず)?(?:私に)?(?:確認|聞い)/, /^(?:从现在(?:起|开始)|以后|今后|從現在起|以後)|(?:永远|绝对|千万)不要|(?:之前|以前)[,，]?(?:要|必须)?先?问我|先问我再/,
];
const TODAY = /(?<!\p{L})(?:heute|morgen früh|jetzt gleich|hoy|ahora mismo|aujourd'hui|demain|oggi|domani|hoje|amanhã|आज|कल|इस|இன்று|நாளை)(?!\p{L})|今日|明日|今日中|今天|明天|这次|今回/iu;

/** A whole short message that says how things should always go, and nothing that ties it to now or to this chat. */
export function soundsLikeRule(message: string): boolean {
  const t = message.replace(/\s+/g, " ").trim();
  if (!t || t.length > 160 || /[?\n]/.test(message.trim()) || /`|https?:/.test(t)) return false;
  if (ELSEWHERE.some((re) => re.test(t)) && !TODAY.test(t)) return true;
  // Fewer questions is not something a rule can give.
  if (/^(?:please\s+)?never\s?mind\b/i.test(t) || /\b(?:don'?t|do not|never|stop) (?:ever )?ask(?:ing)? me\b|^always (?:allow|approve|accept)\b/i.test(t)) return false;
  if (/\b(?:this|that|these|today|tonight|tomorrow|now|yet|the above|here|it)\b/i.test(t.replace(/\bfrom now on\b/gi, ""))) return false;
  return /^(?:please,?\s+|mini,?\s+|remember(?: to| that you should|:)?\s+)?(?:from now on\b|in future\b|going forward\b|never\b|always\b|(?:don'?t|do not) ever\b|no (?:meetings|calls|e-?mails|messages)\b|(?:always )?ask me (?:first )?before\b)/i.test(t);
}
