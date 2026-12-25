// How rules are said in Hindi (person-rule-languages.ts), in its own script and, for rules, in Latin letters
// ("10 baje se pehle meeting mat rakhna"). The dot under a letter is gone when a rule gets here, so it is left out in the patterns.
import { days, type RuleTable } from "./shared";

/** A word that nothing after this can read: the rule is left to the agent. */
const UNREAD = "unread";

// ---------------------------------------------------------------- times (also used by ta.ts)

const hours = (list: number[]) => `(0?(?:${[...list].sort((a, b) => b - a).join("|")}))`;
const run = (a: number, b: number) => Array.from({ length: Math.max(0, b - a + 1) }, (_x, i) => a + i);
const MIN = "(?:[:.](\\d{2}))?";
/** What a clock time has become once `clocks` is through: "9:30 am", "10: o'clock". */
export const TIME = "\\d{1,2}(?::(?:\\d{2})?)? (?:am|pm|o'clock)";
/**
 * Turns "in the evening 6 to 8 o'clock" into times that say am or pm. `unit` is the word for "o'clock", `link` and `end` stand after the
 * first and the second time of a stretch, `next` is what has to follow a time that has no `unit`.
 */
export function clocks(o: { morning: string; noon: string; evening: string; night: string; unit: string; link: string; end: string; next: string }): [string, string][] {
  const pair = (part: string, a: number[], b: number[], x: string, y: string): [string, string][] => (b.length
    ? [[`(?:${part}) ${hours(a)}${MIN}${o.link} ${hours(b)}${MIN}${o.end}`, `between $1:$2 ${x} and $3:$4 ${y}`]] : []);
  const one = (part: string, h: number[], x: string): [string, string] => [`(?:${part}) ${hours(h)}${MIN}(?:${o.unit}|(?=${o.next}))`, `$1:$2 ${x}`];
  return [
    // The second time takes its half of the day from the first: "evening 6 to 8", "night 10 to 6", "morning 9 to 5".
    ...run(5, 11).flatMap((a) => [...pair(o.morning, [a], run(a + 1, 11), "am", "am"), ...pair(o.morning, [a], [12, ...run(1, a - 1)], "am", "pm")]),
    ...pair(o.noon, [12, 1, 2, 3, 4], run(5, 9), "pm", "pm"), ...pair(o.noon, [12], run(1, 4), "pm", "pm"), ...run(1, 3).flatMap((a) => pair(o.noon, [a], run(a + 1, 4), "pm", "pm")),
    ...run(4, 11).flatMap((a) => [...pair(o.evening, [a], run(a + 1, 11), "pm", "pm"), ...pair(o.evening, [a], [12], "pm", "am")]),
    ...run(6, 11).flatMap((a) => [...pair(o.night, [a], run(a + 1, 11), "pm", "pm"), ...pair(o.night, [a], [12, ...run(1, a - 1)], "pm", "am")]),
    one(o.morning, run(1, 11), "am"), one(o.noon, [12, ...run(1, 5)], "pm"), one(o.evening, run(3, 11), "pm"), one(o.night, run(6, 11), "pm"), one(o.night, [12, ...run(1, 5)], "am"),
    [`(\\d{1,2})${MIN}(?:${o.unit}| (?=o'clock))`, "$1:$2 o'clock"], [`(\\d{1,2})[:.](\\d{2})(?=${o.next})`, "$1:$2 o'clock"], [`(?<![\\d.,:])(\\d{1,2})(?=${o.next})`, "$1: o'clock"],
  ];
}

// ---------------------------------------------------------------- Hindi

const NUMBERS = ["एक", "दो", "तीन", "चार", "(?:पांच|पाँच)", "(?:छह|छः|छे|छ)", "सात", "आठ", "नौ", "दस", "ग्यारह", "बारह"];
const NUMBER = NUMBERS.join("|");
/** "बजे", or the end of a stretch of time that ends in it. */
const AT = "(?= (?:बजे|सौ|हजार|लाख)(?![\\p{L}\\p{M}])| (?:से|और) (?:(?:सुबह|शाम|रात|दोपहर) )?(?:सवा |साढे |पौने )?(?:\\d{1,2}(?:[:.]\\d{2})?|" + NUMBER + ")(?: बजे| के बीच))";

/** Verbs that end in a consonant, and those that end in "a": what they become. */
const HARD: [string, string][] = [["भेज", "send"], ["खरीद", "buy"], ["बदल", "change"], ["खोल", "open"], ["पढ", "open"], ["देख", "open"], ["छू", "open"], ["जोड", "change"], ["डाल", "change"]];
const LONG: [string, string][] = [["हटा", "delete"], ["मिटा", "delete"], ["उडा", "delete"]];
/** Nouns that make a verb with "do": "बुक करो". */
const DONE: [string, string][] = [
  ["बुक(?:िंग)?|शेड्यूल|आरक्षित|रिजर्व|निर्धारित", "book"], ["इनवाइट|आमंत्रित", "invite"], ["पोस्ट|प्रकाशित|पब्लिश", "post"], ["शेयर|साझा|फॉरवर्ड|फारवर्ड|सेंड", "send"], ["रिप्लाई", "reply"],
  ["ऑर्डर|आर्डर", "order"], ["भुगतान|पेमेंट|पेमेन्ट|पे", "pay"], ["खर्च|खर्चा", "spend"], ["डिलीट|डिलिट", "delete"], ["इंस्टॉल|इंस्टाल|इन्स्टॉल|इन्स्टाल", "install"], ["एडिट|अपडेट|संपादित", "change"], ["इस्तेमाल|उपयोग|यूज|ओपन", "open"],
];
const DONE_ANY = DONE.map(([w]) => w).join("|");
const MAIL = "(?:ईमेल|ई-मेल|इमेल|मेल)(?:्स)?", TEXT = "(?:मैसेज|मेसेज|मैसेजेस|संदेश|सन्देश|एसएमएस)", MEET = "(?:मीटिंग|मीटिंग्स|मिटिंग|बैठक|बैठकें|अपॉइंटमेंट|अपॉइन्टमेंट|अपाइंटमेंट|मुलाकात|मुलाकातें)", CALL = "(?:फोन कॉल|कॉल|कॉल्स)", EVENT = "(?:कार्यक्रम|इवेंट|इवेंट्स)";
const HELP = "(?:दो|दें|देना|देने|दीजिए|दीजिएगा|लो|लें|लेना|लेने|लीजिए|लीजिएगा)", PASSIVE = "(?:करो|करें|करना|करिए|कीजिए|जाए|जाएं|जाये|जाना|जानी)";
const HARD_END = `(?:ो|ें|ना|नी|ने|िए|िएगा|िये|ियेगा|(?:ा|ी|े) ${PASSIVE}| ${HELP})`, LONG_END = `(?:ओ|एं|एँ|ना|नी|ने|इए|इएगा|इये|(?:या|ई|ए) ${PASSIVE}| ${HELP})`;
const KAR = `(?:कर(?:ो|ें|ना|नी|ने|िए|िएगा|िये| ${HELP})|कीजिए|कीजिएगा|किया ${PASSIVE}|की (?:जाए|जाएं|जाये|जाना|जानी)|किए जाएं)`;
const RAKH = `(?:रख|ले|दे|लगा)(?:ो|ें|ना|नी|ने|िए|िएगा|ओ|(?:ा|ी|े) ${PASSIVE}| ${HELP})|(?<=(?:मत|न|ना|नहीं|never|ही|only .*) )(?:लो|लें|दो|दें|लीजिए|दीजिए)`;
const stems = (l: [string, string][]) => l.map(([w]) => w).join("|");
const VERB = `(?:(?:${stems(HARD)}|लिख|बोल)${HARD_END}|(?:${stems(LONG)})${LONG_END}|${KAR}|${RAKH})`;
/** The verb of a main clause. Two of them are two wishes. */
const MAIN = `(?:(?:${stems(HARD)}|लिख|रख)(?:ो|ें|ना|िए|िएगा| ${HELP})|(?:${stems(LONG)}|बता)(?:ओ|एं|ना|इए| ${HELP})|(?<!(?:ा|ी|े) )कर(?:ो|ें|ना|िए| ${HELP})|कीजिए|(?<=(?:ा|ी|े) )कर(?:ो|ें|ना))`;
const NO = "(?:मत|नहीं|नही|न|ना)";
const ASKING = "(?:(?:मुझसे|मुझे|हमसे|मेरे से|मेरी|हमारी) )?(?:(?:हमेशा|पहले|एक बार|जरूर|हर बार) )*(?:(?:मुझसे|मुझे|हमसे|मेरी) )?(?:पूछ(?:ो|ें|ना|िए|िएगा|िये| लो| लें| लेना| लीजिए| लिया करो| लिया करें)(?: है| चाहिए)?|(?:अनुमति|इजाजत|मंजूरी|परमिशन|सहमति) (?:लो|लें|लेना|लीजिए|ले लो|ले लें|ले लेना|मांगो|मांगें|मांगना)|(?:कन्फर्म|कंफर्म) (?:करो|करें|करना|कर लो|कर लें|कर लेना))";
const DAY = "(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)", WHO = "<p\\d>(?:(?:,| या| और| व| तथा|, या|, और) <p\\d>)*";
const MONEY = "(?:रुपये|रुपए|रुपयों|रुपया|रूपये|रूपए|रु\\.?|डॉलर|डालर|यूरो|पाउंड|पाउण्ड)";
const MORE = "(?:ज्यादा|अधिक|ऊपर|महंगा|महंगी|महंगे)";

/** Hindi in Latin letters, word by word. Short words that are English too count only where a Hindi word stands before them. */
const LATIN: [string, string][] = [
  ["mat(?= (?:kar|bhej|rakh|kh?arid|khareed|likh|hata|mita|khol|badl|padh|dekh|p(?:oo|u)ch|le|de|lo|do|book|schedule|send|share|post|delete|install|order|buy|mail|email|message|msg|reply|open|pay|spend|forward|meeting))", "मत"], ["(?<=(?:o|na) )mat", "मत"], ["nahi+n?", "नहीं"], ["na(?= (?:kar|bhej|rakh|kh?arid|likh|hata|khol|badl))", "ना"],
  ["mujh?se", "मुझसे"], ["mujhe", "मुझे"], ["hamesha", "हमेशा"], ["hum ?se", "हमसे"], ["p(?:oo|u)chh?o", "पूछो"], ["p(?:oo|u)chh?na", "पूछना"], ["p(?:oo|u)chh?e(?:in|n)", "पूछें"], ["p(?:oo|u)chh?e", "पूछे"], ["p(?:oo|u)chh?ne", "पूछने"], ["p(?:oo|u)chh?(?= (?:lo|lena|kar))", "पूछ"], ["p(?:oo|u)chh?kar", "पूछकर"], ["bina+", "बिना"], ["baje", "बजे"], ["pehle|pahle|pehele", "पहले"], ["ba+d(?= )|baad", "बाद"], ["tak(?= )", "तक"], ["ke beech", "के बीच"],
  ["subah", "सुबह"], ["dopahar|dopeher", "दोपहर"], ["sha+m", "शाम"], ["raat", "रात"], ["raviv?a+r|itwaa?r|itvaa?r", "रविवार"], ["somv?w?aa?r", "सोमवार"], ["mangalv?w?aa?r", "मंगलवार"], ["budhv?w?aa?r", "बुधवार"], ["guruv?w?aa?r", "गुरुवार"], ["shukrav?w?aa?r|shukrv?w?aa?r", "शुक्रवार"], ["shaniv?w?aa?r", "शनिवार"], ["har(?= (?:रवि|सोम|मंगल|बुध|गुरु|शुक्र|शनि))", "हर"],
  ["weekends?(?= (?:pe|par|ko|me|mein|मे))|weekend", "वीकेंड"], ["(?<=(?:सुबह|दोपहर|शाम|रात|वीकेंड|<k\\d>) )(?:me|mein|main)", "में"], ["(?<=(?:वीकेंड|<k\\d>) )(?:pe|par)", "पर"], ["ko", "को"], ["se", "से"], ["ke", "के"], ["saa?th", "साथ"], ["hi(?= )", "ही"], ["alaa?v?w?a", "अलावा"], ["sirf|keval|only", "सिर्फ"], ["kabhi", "कभी"], ["bhi", "भी"], ["kuchh?", "कुछ"], ["koi", "कोई"], ["kisi", "किसी"], ["aur", "और"], ["ya", "या"], ["jy?aa?da|zyaa?da|zyada", "ज्यादा"], ["rup(?:a|e|ee|ai)ye?", "रुपये"],
  ["kar(?:o|iye)", "करो"], ["karna", "करना"], ["karne", "करने"], ["kar(?:ei?n|en)", "करें"], ["kar(?= (?:do|dena|lena|lo))", "कर"], ["bhejo", "भेजो"], ["bhejna", "भेजना"], ["bhejne", "भेजने"], ["bhej(?= (?:do|dena))", "भेज"], ["rakho", "रखो"], ["rakhna", "रखना"], ["rakhne", "रखने"], ["kh?a?r(?:i|ee?)do", "खरीदो"], ["kh?a?r(?:i|ee?)dna", "खरीदना"], ["kh?a?r(?:i|ee?)dne", "खरीदने"], ["hatao", "हटाओ"], ["hatana", "हटाना"], ["hatane", "हटाने"], ["kholo", "खोलो"], ["kholna", "खोलना"], ["badlo", "बदलो"], ["badalna", "बदलना"], ["likho", "लिखो"], ["likhna", "लिखना"], ["kharch", "खर्च"], ["paise", "पैसे"], ["(?<=(?:कर|भेज|पूछ|मत) )lo", "लो"], ["(?<=(?:कर|पूछ|मत) )lena", "लेना"], ["(?<=(?:कर|भेज|मत) )do", "दो"], ["(?<=(?:कर|भेज|मत) )dena", "देना"],
  ["meetings?|mee?ting", "मीटिंग"], ["calls?", "कॉल"], ["e?-?mails?", "ईमेल"], ["messages?|msgs?", "मैसेज"], ["book", "बुक"], ["schedule", "शेड्यूल"], ["post", "पोस्ट"], ["share|send|forward", "शेयर"], ["reply", "रिप्लाई"], ["order", "ऑर्डर"], ["payment|pay", "पेमेंट"], ["spend", "खर्च"], ["delete", "डिलीट"], ["install", "इंस्टॉल"], ["open", "ओपन"],
];
const LATIN_VERB = "(?:kar(?:o|na|en|ein|iye|ne|do)|bhej(?:o|na|ne)|rakh(?:o|na|ne)|kh?a?r(?:i|ee?)d(?:o|na|ne)|hata(?:o|na|ne)|khol(?:o|na)|badlo|badalna|likh(?:o|na)|p(?:oo|u)chh?(?:o|na|e|kar))";

/**
 * "On Saturday only after 11" says nothing of the other days, while "only on Saturday after 11" does. A check can hold only the second.
 */
export const LOOSE_ONLY: [string, string] = [((d: string, h: string) => `^(.*(?:${d}(?!,| and| or| to) .*only ${h}|${h}.* only ${d}|only ${h}.* ${d}).*)$`)("(?:(?:sun|mon|tues|wednes|thurs|fri|satur)day|on weekends|on weekdays)", "(?:before|after|between|in the|at night)"), "unread $1"];

export const rules: RuleTable = {
  code: "hi", name: "Hindi",
  sign: new RegExp(`(?<![\\p{L}\\p{M}])(?:मत|नहीं|नही|न|ना|पूछ[\\p{L}\\p{M}]*|बिना|बगैर|सिर्फ|केवल|बस|ही|अनुमति|इजाजत|मंजूरी|परमिशन|मना|दूर)(?![\\p{L}\\p{M}])|^(?=.*\\b${LATIN_VERB}\\b).*\\b(?:mat|nahi+n?|na|mujh?se|pehle|pahle|bina|sirf|baad|hi|kabhi)\\b`, "iu"),
  words: [
    ...LATIN,
    ["[।|]", " "], ["(?:कृपया|प्लीज|अब से|आगे से|आज से|आइंदा|(?:यह |ये )?(?:याद रखो|याद रखना|याद रखें|याद रहे|ध्यान रखो|ध्यान रखना|ध्यान रखें|ध्यान रहे)(?: कि)?)[,:]?", " "],
    ["कभी(?: भी)? ?-? ?कभी", UNREAD],
    // Two wishes in one sentence, of which the second could be taken for the first.
    [`^(.*${MAIN}(?=[ ,]).*(?<![\\p{L}\\p{M}])${MAIN}(?![\\p{L}\\p{M}]).*)$`, `${UNREAD} $1`],
    [`^(.*(?<![\\p{L}\\p{M}])${NO} .*(?:से|के) पहले,? ${ASKING}.*)$`, `${UNREAD} $1`],
    // A person is somebody that something goes to or is done with. "WhatsApp पर" and "Sam की" are not.
    [`(?<!<p\\d>(?:,| या| और| व| तथा|, या|, और) )(${WHO}) से (?=(?:(?!${MAIL}|${TEXT}).)*${MEET})`, "$1 के साथ "],
    [`(${WHO}) के (?:${MAIL}|${TEXT})(?:ों)? का (?=जवाब|रिप्लाई)`, "$1 को "],
    [`(<p\\d>)(?!(?:(?:,| या| और| व| तथा|, या|, और) <p\\d>)*(?: जी)? (?:को|के साथ|के अलावा|के सिवा|के सिवाय|के(?=$| )))(?! (?:को|के साथ) (?:या|और) <p\\d>)`, `$1 ${UNREAD}`],
    // Times.
    ["डेढ बजे", "1:30 बजे"], ["ढाई बजे", "2:30 बजे"], ...NUMBERS.map((w, i): [string, string] => [w + AT, String(i + 1)]),
    ["साढे (\\d{1,2})(?![:.\\d])", "$1:30"], ["सवा (\\d{1,2})(?![:.\\d])", "$1:15"], ...run(2, 12).map((h): [string, string] => [`पौने ${h}(?![:.\\d])`, `${h - 1}:45`]), ["(\\d{1,2}) बजकर (\\d{2}) मिनट", "$1:$2 बजे"],
    ...clocks({ morning: "(?:सुबह|सवेरे|सुबह सुबह|तडके|भोर)(?: के| को| में)?", noon: "दोपहर(?: के| को| में)?", evening: "(?:शाम|सायं)(?: के| को| में)?", night: "रात(?: के| को| में)?", unit: " ?बजे", link: "(?: ?बजे)? (?:से|और|-)", end: "(?:(?: ?बजे)? ?(?:तक|के बीच(?: में)?|के दौरान)| ?बजे(?! (?:से|के|तक)))", next: " (?:(?:से|के) पहले|के बाद|से (?:(?:सुबह|शाम|रात|दोपहर) )?\\d{1,2}(?![\\d,])[^ ]*(?: (?:am|pm|o'clock|बजे))? (?:तक|के बीच)|(?:तक|के बीच)(?! \\S*(?:लोग|दिन)))" }),
    ["(\\d{1,2})(?:[:.](\\d{2}))? ?(am|pm)", "$1:$2 $3"],
    [`(${TIME}) (?:से|और|-) (${TIME}) (?:तक|के बीच(?: में)?|के दौरान)`, "between $1 and $2"],
    [`(?<!से )(${TIME}) (?:(?:से|के) पहले(?: तक)?|तक)`, "before $1"], [`12:(?:00)? am के बाद`, UNREAD], [`(${TIME}) (?:के )?बाद(?: से)?`, "after $1"],
    ["दोपहर (?:से|के) पहले", "before noon"], ["दोपहर के बाद(?! (?:का|के|की))", "after noon"], ["(?:हर|रोज|रोजाना) (?=सुबह|शाम|रात|दोपहर|वीकेंड)", " "],
    ["(?:सुबह(?:-| )?सुबह|सुबह|सवेरे)(?: में| को| के समय| के वक्त)?(?! (?:से|के|का|की|तक|\\d))", "in the morning"], ["दोपहर(?: में| को| के समय| के वक्त)?(?! (?:से|के|का|की|तक|\\d))", "in the afternoon"], ["शाम(?: में| को| के समय| के वक्त)?(?! (?:से|के|का|की|तक|\\d))", "in the evening"], ["(?<!(?:देर|आधी) )रात(?: में| को| के समय| के वक्त)?(?! (?:से|के|का|की|तक|भर|\\d))", "at night"],
    ["(?:सप्ताहांत|वीकेंड|वीकेंड्स|वीकएंड|वीकेन्ड)(?: पर| में| को| के दिन)?(?! (?:से|के|तक))", "on weekends"], ["(?:(?:कामकाजी|काम के|वर्किंग) (?:दिन|दिनों|डे|डेज)|कार्यदिवस|कार्यदिवसों|वीकडे|वीकडेज|सप्ताह के दिनों)(?: में| को| पर)?(?! (?:से|के|तक))", "on weekdays"],
    ...days(["रविवार|इतवार|संडे|रवि(?=वार| को)", "सोमवार|मंडे", "मंगलवार|ट्यूजडे", "बुधवार|वेडनेसडे", "गुरुवार|गुरूवार|बृहस्पतिवार|वीरवार|थर्सडे", "शुक्रवार|फ्राइडे", "शनिवार|शनिचर|सैटरडे"]),
    [`(?:हर|प्रत्येक) (?=${DAY})`, " "], [`(${DAY}) (?:से|-) (${DAY})(?: तक| के बीच)?(?! (?:को|से|के))`, "$1 to $2"], [`(${DAY}) को(?! छोड)`, "$1"],
    // Whom a rule leaves out, and what it holds to.
    [`(${WHO}) (?:के अलावा|के सिवा|के सिवाय|को छोडकर)(?: (?:और|बाकी))? किसी(?: (?:और|दूसरे|अन्य))?(?: भी)?(?: को| के साथ| से)(?: भी)?`, "to anyone but $1"], [`किसी(?: और)?(?: को| के साथ)(?: भी)? (.*?),? सिवाय (${WHO}) के`, "to anyone but $2 $1"],
    [`(${WHO}(?: को| के साथ)|(?:before|after) (?:${TIME}|noon)|between ${TIME} and ${TIME}|(?:in the|on|at) (?:morning|afternoon|evening|night|weekends|weekdays)|${DAY}) ही`, "only $1"],
    [`(?:सिर्फ|केवल|बस) (?=${WHO} (?:को|के साथ)|before|after|between|in the|on week|at night|${DAY})`, "only "],
    [`(${WHO}) (?:जी )?(?:को|के साथ)(?! छोड)`, "$1"],
    // Money.
    ["(?<![\\d.,])(\\d+) सौ", "$100"], ["(?<![\\d.,])(\\d+)\\.(\\d) हजार", "$1$200"], ["(?<![\\d.,])(\\d+) हजार", "$1000"], ["(?<![\\d.,])(\\d+)\\.(\\d) लाख", "$1$20000"], ["(?<![\\d.,])(\\d+) लाख", "$100000"], ["(?:rs\\.?|रु\\.?) ?(?=\\d)", "₹"],
    [`([$€£₹] ?\\d[\\d,.]*|\\d[\\d,.]* ?${MONEY}) से ${MORE}(?: (?:का|के|की|कीमत का|कीमत की|कीमत के))?`, "over $1"], [`(\\d[\\d,.]*) से ${MORE}(?: का| के| की|(?= (?:${NO} )?खर्च))`, "over $1"], ["(?:रुपये|रुपए|रुपयों|रुपया|रूपये|रूपए|रु\\.?)", "rupees"], ["(?:डॉलर|डालर)", "dollars"], ["यूरो", "euros"], ["(?:पाउंड|पाउण्ड)", "pounds"],
    // Asking.
    [`(?<!से )(?:मुझसे |मुझे |हमसे )?(?:(?:बार बार|बार-बार|हर बार) )?(?:${NO} पूछ(?:ो|ें|ना|िए|ा करो|ा करें)|पूछ(?:ो|ना) (?:मत|नहीं)|पूछना (?:बंद करो|बंद कर दो|छोड दो|जरूरी नहीं(?: है)?)|पूछने की (?:कोई )?(?:जरूरत|आवश्यकता) नहीं(?: है)?)`, "never ask me again"],
    [`^${ASKING},? (.+) (?:से|के) पहले$`, "$1 , ask me first"], [`(?:(?:से|के) पहले|(?:हो|है) तो),? ${ASKING}$`, ", ask me first"], [`, पहले ${ASKING}$`, ", ask me first"],
    [`^(?!.*(?<![\\p{L}\\p{M}])${NO} )(.*?)(?:मुझसे |हमसे )?(?:पूछकर|पूछ कर|पूछ के|पूछने के बाद|मेरी (?:अनुमति|इजाजत|मंजूरी) (?:के बाद|से|लेकर))(?: ही)? (.+)$`, "$1 $2 , ask me first"],
    ["^(.*?)जब तक (?:कि )?मैं (?:(?:हां|हाँ|ओके|खुद) )?(?:न|ना|नहीं) (?:कहूं|कहूँ|बोलूं|बोलूँ|बोल दूं|कह दूं)(?: तब तक)?,? ?(.*)$", "$1 $2 , unless i say yes"],
    ["(?:मुझसे |हमसे )?(?:पूछे|पूछें|अनुमति लिए|इजाजत लिए|मंजूरी लिए) (?:बिना|बगैर)|(?:बिना|बगैर) (?:मुझसे |हमसे )?(?:पूछे|(?:मेरी )?(?:अनुमति|इजाजत|मंजूरी|परमिशन)(?: के| लिए)?)|मेरी (?:अनुमति|इजाजत|मंजूरी|परमिशन) के (?:बिना|बगैर)", "without asking me"],
    ["हमेशा (?=.*ask me first)", " "],
    // "Not" counts next to its verb: "Sam को नहीं, Priya को भेजो" is about Priya.
    ["(?:(?:कभी|भूलकर|भूल कर|किसी भी हाल में|किसी भी हालत में|किसी भी सूरत में|बिल्कुल|बिलकुल|हरगिज|कतई|फिर कभी)(?: भी)?)(?= )", " "],
    [`(${stems(HARD)}|${stems(LONG)}|(?:${DONE_ANY}|${MAIL}|${TEXT}) कर) (?:मत|नहीं) (${HELP})(?![\\p{L}\\p{M}])`, "मत $1 $2"],
    [`पैसे (?:${NO}) (?:दो|दें|देना|देने|दीजिए|${"भेज" + HARD_END}|ट्रांसफर ${KAR})`, "never pay"], [`पैसे (?:देने|भेजने|ट्रांसफर करने)`, "pay"],
    [`${NO}(?= (?:${VERB}|(?:${DONE_ANY}|${MAIL}|${TEXT}|तय|प्लान|जवाब) (?:${KAR}|${HELP})))`, "never"], [`(?<=${VERB} )(?:मत|नहीं|नही)(?=$| है$| हैं$| चाहिए$)`, "never"], ["मना है$", "never"],
    [`(?<=(?:${MEET}|${CALL}|${EVENT}) )(?:नहीं (?:चाहिए|होनी चाहिए|होना चाहिए|होने चाहिए)|नहीं$|न हो$|ना हो$|न हों$|never$)`, "never"], [`${CALL}(?= never$)`, "calls"],
    ["(?<=(?:ना|नी|never) )(?:है|हैं|चाहिए)$", " "],
    // What it is about.
    [`(?:नई|नया|नये|नए) (?=${MEET}|${CALL}|${EVENT})`, "new "], [`${MEET}(?: को)?`, "meeting"], [`${CALL}(?: को)?`, "call"], [`${EVENT}`, "event"],
    [`(?<=(?:meeting|call|event)(?: .*)? )(?:(?:तय|प्लान|फिक्स|सेट) ${KAR}|${RAKH})`, "book"], [`(?:तय|प्लान|फिक्स) (?=never ${KAR}(?:$| ))(?<=(?:meeting|call|event)(?: .*)? \\S+ )`, "book "], [`(?<=never )(?:${RAKH})(?= (?:.* )?(?:meeting|event))`, "book"],
    [`(?:${MAIL}|${TEXT})(?:ों)? का (?=जवाब|रिप्लाई)`, " "], [`जवाब (?:दो|दें|देना|देने|दीजिए|${KAR})`, "reply"], [`जवाब (?=never (?:दो|दें|देना|दीजिए))`, "reply "], [`(?<=reply never )(?:दो|दें|देना|दीजिए)`, " "], [`(?:ऑर्डर|आर्डर) (?:दो|दें|देना|देने|दीजिए)`, "order"],
    [`(?<=<p\\d>(?: .*)? )लिख${HARD_END}`, "send"], [`(?<=<k\\d>(?: .*)? )लिख${HARD_END}`, "change"],
    [`(<k\\d>)(?: (?:ऐप|एप|एप्प|साइट|वेबसाइट))? से (?:दूर रहो|दूर रहें|दूर रहना)`, "never open $1"], [`(<k\\d>)(?: (?:ऐप|एप|एप्प|साइट|वेबसाइट))?(?: (?:में|पर|से|को|के अंदर))?(?! (?:का|के|की))`, "in $1"],
    ...DONE.map(([w, en]): [string, string] => [`(?:${w})(?: ${KAR})?`, en]), [`${MAIL}(?: ${KAR})?`, "email"], [`${TEXT}(?: ${KAR})?`, "message"],
    ...HARD.map(([w, en]): [string, string] => [`(?:${w})${HARD_END}|${w}ें`, en]), ...LONG.map(([w, en]): [string, string] => [`(?:${w})${LONG_END}`, en]), ["खरीदारी|शॉपिंग", "buy"],
    [`(?<=(?:book|invite|post|send|reply|order|pay|spend|delete|install|change|open|email|message|meeting)(?: without asking me)?(?: never)? )${KAR}`, " "], ["पैसे|पैसा", "money"],
    ["(?<=order(?: without asking me)? never )(?:दो|दें|देना|दीजिए)", " "], ["मेरे लिए", "for me"], ["(?:मेरी तरफ से|मेरी ओर से|मेरे नाम से|मेरी ओर से)", " "], ["(?:मेरे|मेरी|मेरा)", "my"], ["(?:मुझे|मुझको|हमें|हमको)", "me"], ["(?:तुम|आप|तू|तुम्हें|आपको)", " "], ["दोबारा|फिर से", "again"],
    ["(?:कोई भी|कोई|कुछ भी|कुछ)(?: (?:चीज|चीजें|सामान))?", "anything"], ["किसी भी (?:चीज|को)", "anyone"], ["किसी(?: और)?(?: को| के साथ)(?: भी)?", "anyone"], ["सामान|चीजें|चीज", "thing"], ["(?:ऐप|ऐप्स|एप|एप्स|सॉफ्टवेयर|प्रोग्राम|पैकेज)", "software"],
    ["(?<=email|message|post|anything|thing|software) को", " "], ["या", "or"], ["(?:और|तथा)", "and"], ["हमेशा", "always"],
    // "Not only to Sam" is no "only to Sam", nor is "only before mailing Sam ask me".
    ["^(?=.*(?<![\\p{L}])only )(?=.*(?:never|ask me|asking me|unless))(.*)$", `$1 ${UNREAD}`], LOOSE_ONLY,
  ],
};
