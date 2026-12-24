// How rules are said in German (person-rule-languages.ts). Words only; accents are left out on purpose in the rules.
import { days, type RuleTable } from "./shared";

type Pairs = [string, string][];
/** A word English does not know: it leaves the rule to the agent, where a guess at the meaning could be wrong. */
export const UNCLEAR = "unclear";
const MIN = "(?:[:.]\\d{2})?", CUR = "(?:€|\\$|£|₹|¥|(?:euros?|eur|usd|chf|gbp|franken|francs?|dollars?|dollar|pfund|livres?|rupien|roupies)(?!\\p{L}))";
export const AMOUNT = `(?:(?:€|\\$|£|₹|chf|eur|usd) ?\\d[\\d.,]*|\\d[\\d.,]* ?${CUR})`;
/**
 * Hours on a clock of 24, as they are said without "am" and "pm". English reads "after 6" as the evening and "between 1 and 3"
 * as the night, so what can be meant only one way gets its half of the day here, and what can be meant two ways goes to the agent.
 * It runs once "8 Uhr abends" has become "8 pm". The words are patterns of the language; the ones after `only` say "only".
 */
export function clocks(w: { hour: string; between: string; from: string; to: string; and: string; before: string; after: string; only: string }): Pairs {
  const u = `(?: ?(?:${w.hour}))?`, half = "(?! [ap]m)", join = `${u}(?: ?- ?| (?:${w.to}|${w.and}) )`, notOnly = `(?<!\\b(?:${w.only})\\b.*)`, yesOnly = `(?<=\\b(?:${w.only})\\b.*)`;
  const lead = `(?<![\\d:.])(?:(?:${w.between}|${w.from}) )?`, T = `(\\d{1,2}${MIN})`, hours = Array.from({ length: 12 }, (_x, i) => i + 1);
  /** The two hours of a stretch, the first earlier (or not) on a clock of 12; `a` and `b` are what stands behind them. */
  const pair = (earlier: boolean, a: string, b: string, from = 1, to = 12) => `(?:${hours.flatMap((n) => { const m = hours.filter((x) => x >= from && x <= to && (earlier ? x < n : x >= n)); return m.length ? [`(?:${m.join("|")})${MIN}${u}${a}${join.slice(u.length)}${n}${MIN}${u}${b}(?![\\d:.]*\\d)`] : []; }).join("|")})`;
  return [
    // "Ab 20 €" and "um 9 und 17 Uhr" are no stretch of the clock.
    [`(?:${w.between}|${w.from}|${w.to}|${w.before}|${w.after}) (?=(?:\\d[\\d.,]* ?(?:${w.and}|${w.to}|-) ?)?${AMOUNT})`, UNCLEAR], [`\\d[\\d.,]* ?(?:${w.to}|-) ?(?=${AMOUNT})`, UNCLEAR],
    [`(?<![\\d:.])(?<!(?:${w.between}) )${T}${u}(?: [ap]m)? (?:${w.and}) ${T}${u}`, UNCLEAR],
    // A stretch: "von 22 bis 7 Uhr", "9h-18h".
    [`${lead}0?([1-9])(${MIN})${join}(1[3-9]|2[0-4])(${MIN})${u}`, "between 0$1$2 and $3$4"],
    [`${lead}${pair(true, half, half, 1, 6)}`, UNCLEAR], [`${notOnly}${lead}${pair(false, half, half, 1, 11)}`, UNCLEAR], [`${lead}12${MIN}${join}(?:[7-9]|1[0-2])${MIN}${u}${half}`, UNCLEAR],
    [`${lead}(?=${pair(true, half, " pm")})${T}${join}${T}${u} pm`, "between $1 pm and $2 pm"], [`${lead}(?=${pair(false, half, " am", 1, 11)})${T}${join}${T}${u} am`, "between $1 pm and $2 am"], [`${lead}12${MIN}${join}\\d{1,2}${MIN}${u} am`, UNCLEAR],
    [`${lead}[1-9]\\d?${MIN}${u} pm${join.slice(u.length)}12${MIN}${u}${half}`, UNCLEAR], [`${lead}(?=${pair(true, " pm", half)})${T}${u} pm${join.slice(u.length)}${T}${u}`, "between $1 pm and $2 pm"], [`${lead}(?=${pair(false, " am", half)})${T}${u} am${join.slice(u.length)}${T}${u}`, "between $1 am and $2 pm"],
    [`(?<![\\d:.])(?:(?:${w.between}) ${T}${u}( [ap]m)? (?:${w.and}|${w.to}|-)|(?:(?:${w.from}) )?${T}${u}( [ap]m)?(?: (?:${w.to})| ?-)) ?${T}${u}( [ap]m)?`, "between $1$3$2$4 and $5$6"],
    // One edge.
    [`(?:${w.before}) [1-5]${MIN}${u}${half}(?![\\d:.]*\\d)`, UNCLEAR], [`${yesOnly}(?:${w.before}) [6-8]${MIN}${u}${half}(?![\\d:.]*\\d)`, UNCLEAR],
    [`${yesOnly}(?:${w.after}) [1-6]${MIN}${u}${half}(?![\\d:.]*\\d)`, UNCLEAR], [`${notOnly}(?:${w.after}) (?:1[01]${MIN}${u}|[1-9][:.]\\d{2}${u}|9 ?(?:${w.hour}))${half}(?![\\d:.]*\\d)`, UNCLEAR],
    [`(?:${w.before})(?= \\d)`, "before"], [`(?:${w.after})(?= \\d)`, "after"], [`${T} ?(?:${w.hour})`, "$1"],
  ];
}

const W = "(?:zustimmung|erlaubnis|ok|okay|ja|einverstandnis|freigabe|bestatigung|einwilligung|genehmigung)";
const ADV = "(?: (?:immer|bitte|erst|zuerst|vorher|stets|jedes mal|doch|mal|grundsatzlich))*";
const NUMBERS = ["eins?", "zwei", "drei", "vier", "funf", "sechs", "sieben", "acht", "neun", "zehn", "elf", "zwolf"];
export const DAY = "(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)";
/** The English words the lines below lead to: what stands beside "and" or after "write" and is none of these is a thing nobody here knows. */
export const KNOWN = `(?:to|with|on|in|at|for|before|after|between|over|anything|anyone|everyone|message|meetings?|the|my|me|without|only|never|always|app|thing|programs|new|and|or|ask|unless|except|avoid|email|reply|send|post|share|forward|contact|book|buy|pay|order|spend|subscribe|money|delete|install|change|open|<\\w|\\d|${DAY})`;
/** Whom or what a message is not a person's name for; in German these have a capital too. */
const OTHERS = "(?:[\\p{L}-]*(?:ung|ungen|heiten?|keiten?|schaft|schaften|tion|tionen|innen|tage?n?|amt|amtern?|behorden?|nummern?|karten?|geld|gelder|anhang|anhange|anhangen|anlagen?|links?|videos?|kunden?|gruppen?|kanal|kanale|kanalen|verteilern?|listen?|adressen?|konto|konten|anten|enten|ologen|atoren|partnern?|firmen|leuten?|zeiten?|buro|buros|daten|zahlen|fotos?|kolleg\\p{L}*|freund\\p{L}*|chefs?|konferenz|konferenzen|reisen?|essens?|fahrt|fahrten|telefon|unternehmen|personen|menschen|berichte?n?|protokolle?n?|bilder|bildern|texte?n?|codes?)|verwandten?|bekannten?|nachbarn?|vorgesetzten?|schulern?|lehrern?|eltern|kindern?|geschwistern?|arzte?n?|anwalte?n?|vermietern?|mietern?|kandidaten|bewerbern?|investoren|sponsoren|journalisten|touristen|fans|followern?|gaste?n?|teilnehmern?|mitgliedern?|nutzern?|usern?|anbietern?|handlern?|dienstleistern?|beratern?|vertrieb|personal|support|marketing|hr|vorstand|betriebsrat|polizei|spam|newslettern?|smileys?|emojis?|externen?|internen?|dritten?|absendern?|empfangern?|preisen?|angebote?n?|rabatte?n?|gutscheine?n?|urlaub|ferien|weihnachten|ostern|pfingsten|silvester|neujahr|heiligabend|abenden|vormittagen|nachmittagen|morgen|passwortern?|prioritat|umstieg|gehaltern?|konzepte?n?|entwurfe?n?|reviews?|schulen|recruitern?|headhuntern?|maklern?|manner|frauen|zoom|teams|gedichte?n?|witze?n?|fehlern?|privat)";

export const rules: RuleTable = {
  code: "de", name: "German", sign: /\b(?:nie|niemals|nicht|nichts|kein\w*|frag\w*|(?:nach|ruck)frag\w*|ohne|nur|ausschlie(?:ss|ß)lich|erst|fr(?:u|ue)hestens|h(?:o|oe)chstens|maximal|niemand\w*|weder|vermeid\w*|genehmig\w*|erlaub\w*|finger|bleib\w*|halte?|hole?)\b/i,
  words: [
    // Umlauts written out.
    ["(l|h|m|k)oe(sch|chst|cht|nn|r)(\\p{L}*)", "$1o$2$3"], ["(ver)?oeff(\\p{L}*)", "$1off$2"], ["(ver)?aender(\\p{L}*)", "$1ander$2"], ["ueber(\\p{L}*)", "uber$1"], ["fuer", "fur"], ["frueh(\\p{L}*)", "fruh$1"], ["spaet(\\p{L}*)", "spat$1"], ["fuenf(\\p{L}*)", "funf$1"], ["zwoelf", "zwolf"], ["rueck(\\p{L}*)", "ruck$1"], ["bestaetig(\\p{L}*)", "bestatig$1"], ["kaeufe?n?", "kaufe"], ["(auf|zu)?traege?n?", "$1trage"],
    ["(?:bitte|regel:|ab (?:jetzt|sofort)|von (?:jetzt|nun) an|in zukunft|kunftig|zukunftig|grundsatzlich|generell|denk(?:e)? (?:daran|dran)|merk(?:e)? dir|(?:achte|pass) (?:darauf|auf)|stell(?:e)? sicher|sorge? dafur)(?:,? dass (?:du|ihr|sie))?[,:]?", " "],
    ["ich (?:will|mochte) nicht,? dass (?:du|ihr|sie|mini)", "never"], ["ich (?:will|mochte),? dass (?:du|ihr|sie|mini)|ich (?:will|mochte)(?= .*(?:termin|meeting|besprechung))", " "],
    ["^(\\p{L}+en) sie", "$1"], ["(?:lass(?:e)? )?(?:die |deine )?finger weg (?:von|aus)|lass(?:e)? die finger (?:von|aus)", "never open"], ["(?:bleib|halte?)(?:e|en)?(?: dich| euch)? (?:fern|weg|raus) (?:von|aus)", "never open"], ["(?:bleib|halte?)(?:e|en)?(?: dich| euch)? (?:von|aus) (<k\\d+>) (?:fern|weg|raus)", "never open $1"],
    // Without a question, and fewer questions.
    [`(?:ohne (?:(?:mich|uns) )?(?:(?:vorher|erst|zuerst|vorherige[rn]?|ausdruckliche|vorab) )*(?:zu fragen|nachzufragen|fragen|nachfragen?|ruckfragen?(?: bei mir)?|rucksprache(?: mit (?:mir|uns))?|(?:mein\\p{L}* )?(?:vorherige |ausdruckliche )?${W}(?: von mir)?|dass ich (?:es |das |dem )?(?:erlaube?|erlaubt habe|genehmige?|genehmigt habe|zustimme?|zugestimmt habe|bestatige?|bestatigt habe|ja sage?|ok(?:ay)? sage?))|ungefragt)`, "without asking me"],
    [`(?:nur|erst) (?:(?:mit|nach) (?:vorherige[rn]? |ausdruckliche[rn]? )?(?:mein\\p{L}* )?(?:vorherige[rn]? |ausdruckliche[rn]? )?(?:${W}(?: von mir)?|rucksprache(?: mit (?:mir|uns))?|ruckfrage(?: bei mir)?|(?:ruck|nach)fragen)|,?wenn ich (?:es |das |dem )?(?:erlaube|erlaubt habe|genehmige|genehmigt habe|zustimme|zugestimmt habe|bestatige|bestatigt habe|ja sage|ok(?:ay)? sage))`, "never without asking me"],
    ["(?:du )?(?:frag|frage|fragen|fragst) (?:mich|uns|sie) (?:nicht|nie|niemals)(?: mehr| wieder)?|(?<=(?:^|mich |uns |bitte |musst |brauchst |sollst ))(?:nicht|nie|niemals)(?: mehr)?(?: zu)? (?:nach|zuruck)?(?:zu)?fragen|hor(?:e)?(?: endlich| bitte| jetzt)? auf,? (?:mich |uns )?(?:standig |immer )?zu fragen|(?:stell(?:e|st)? (?:mir |uns )?)?keine(?:rlei)? (?:ruck|nach)?fragen(?: mehr)?(?: stellen)?$", "never ask me again"],
    ["(?:genehmig|erlaub|bestatig)(?:e|en)?(?: immer| automatisch| einfach)* alle\\p{L}*(?: \\p{L}+){0,2}$", "never ask me again"],
    ["^(?!.*(?<!\\p{L})(?:nie|niemals|nicht|nichts|niemand\\p{L}*|kein\\p{L}*|nur|never|only)(?!\\p{L})).*without asking me.*$", "never ask me again"],
    // Ask me.
    [`(?:vergiss|vergesst) nicht,? (?:mich|uns)${ADV} zu (?=fragen,? (?:bevor|ehe|vor) )`, " "],
    ["(?:du )?(?:musst|sollst|solltest)(?: (?:mich|uns))?" + ADV + " (?:nach)?fragen,? (?:bevor|ehe) (?:du|ihr|sie)", "ask me before"],
    [`(?:(?:immer|stets|erst|zuerst|vorher) )*(?:frag|frage|fragt|fragen)(?: (?:mich|uns))?${ADV}(?: nach)?${ADV},? (?:bevor|ehe)(?: (?:du|ihr|sie|mini|wir))?`, "ask me before"],
    [`(?:frag|frage|fragt|fragen) (?:mich|uns)${ADV},? (?:(?:wenn|falls)(?: (?:du|ihr|sie|mini))?|bei(?: (?:jede[mr]|allen))?)`, "ask me before"],
    [`(?:(?:immer|stets|erst|zuerst|vorher) )*(?:frag|frage|fragt|fragen)(?: (?:mich|uns))?${ADV}(?: nach)?${ADV},? vor(?: (?:dem|der|den|jede[mnr]|einem|einer|allen))?(?! ?\\d)`, "ask me before"],
    [`(?:hol|hole|holen|brauchst|einhol\\p{L}*)(?: dir)?${ADV} mein\\p{L}* ${W}(?: ein)?,? (?:(?:bevor|ehe) (?:du|ihr|sie)|vor(?: (?:dem|der|den|jede[mnr]|einem|einer|allen))?(?! ?\\d))`, "ask me before"],
    [`(?:bevor|ehe) (?:du|ihr|sie) ([^,]+?),? (?:frag|frage|fragt|fragen)(?: (?:mich|uns))?${ADV}(?: nach)?${ADV}$`, "ask me before $1"],
    [`(?:vor|bei) (?:dem |der |den |jede[mnr] |einem |einer |allen )?(?! ?\\d)([^,]+?),?${ADV} (?:nach)?(?:frag|frage|fragt|fragen)(?: (?:mich|uns))?${ADV}(?: nach)?$`, "ask me before $1"],
    [`(?:immer )?(?:erst|zuerst|vorher)(?: (?:mich|uns))? fragen,? (?:und )?(?:dann|danach)|(?:frag|frage)(?: (?:mich|uns))? (?:erst|zuerst|vorher),? (?:und )?(?:dann|danach)(?: erst)?`, "ask me before"],
    ["(?:frag|frage) (?:mich|uns)(?: (?:immer|bitte))?(?: (?:erst|zuerst|vorher))$", "ask me first"],
    // The clock.
    ...["halb", "viertel vor|dreiviertel", "viertel nach"].flatMap((w, k): Pairs => NUMBERS.map((n, i) => [`(?:${w}) (?:${n}|${i + 1})`, `${k === 2 ? i + 1 : i || 12}:${[30, 45, 15][k]}`])),
    ...NUMBERS.map((n, i): [string, string] => [`(?<=(?:vor|nach|ab|bis|um|zwischen|von|und) (?:um )?)(?:${n})(?= uhr| und| bis|$)|(?:${n})(?= uhr)`, String(i + 1)]),
    ["(?:hundert|einhundert)(?= euro)", "100"], ["funfzig(?= euro)", "50"], ["zwanzig(?= euro)", "20"], ["(?:tausend|eintausend)(?= euro)", "1000"], ["(\\d{1,3}) (\\d{3})(?=(?: \\d{3})* ?(?:€|euro))", "$1$2"],
    ["(\\d{1,2}) ?uhr (\\d{2})(?!\\d)", "$1:$2 uhr"], ["(?:0|null) uhr", "00:00"], ["mitternachts?|12 uhr nachts", "midnight"], ["12(?: uhr)? mittags?|(?<!(?:\\d|uhr) )mittag", "noon"], ["zwischen noon und (?=1[3-9])", "between noon and"],
    [`(?:nach|ab) (?:[1-5]${MIN})(?: ?uhr)? (?:nachts|in der nacht)`, UNCLEAR],
    [`(1[3-9]|2[0-4])(${MIN})(?: ?uhr)? (?:morgens|fruh|vormittags|mittags|nachmittags|abends|nachts|am (?:nachmittag|abend))`, "$1$2 uhr"],
    [`(\\d{1,2}${MIN})(?: ?uhr)? (?:morgens|in der fruh|fruh|vormittags|am (?:morgen|vormittag))|([1-5]${MIN})(?: ?uhr)? (?:nachts|in der nacht)`, "$1$2 am"],
    [`(\\d{1,2}${MIN})(?: ?uhr)? (?:abends|nachmittags|am (?:abend|nachmittag))|(1[01]${MIN})(?: ?uhr)? (?:nachts|in der nacht)|([12]${MIN})(?: ?uhr)? mittags`, "$1$2$3 pm"],
    [`(?:abends|am abend) (nach|ab|spater als) ([1-9]|1[01])(${MIN})(?: ?uhr)?(?! ?[\\d:.]|.* [ap]m| (?:bis|und) \\d)`, "$1 $2$3 pm"], [`(?:morgens|vormittags|am (?:morgen|vormittag)) (vor|bis) ([1-9]|1[01])(${MIN})(?: ?uhr)?(?! ?[\\d:.]| (?:bis|und) \\d)`, "$1 $2$3 am"],
    ["(?:nach|ab) (?:midnight|\\d+ (?=nachricht|e-?mail|mail|sms|termin|meeting|anruf|besprechung|kauf|bestellung|posts?\\b))", UNCLEAR], ["\\d+ (?=nachricht|e-?mail|mail|sms|anruf)", UNCLEAR], ["(?:vor|nach|ab|bis|seit) (?:dem|zum|den) (?=\\d)", UNCLEAR],
    ["(?:nie|niemals|nichts|nicht|kein(?:e|en|em|er)?)(?= )(.*?) ausserhalb (?:von |der zeit (?:von |zwischen )?|zwischen )?(?=\\d)", "nur$1 von "], ["(?:fruhestens|erst)(?: ab| nach| um)?(?= \\d)", "nur ab"],
    ...clocks({ hour: "uhr|h", between: "zwischen", from: "von|ab", to: "bis(?: um)?", and: "und", before: "vor|fruher als|bis(?: um)?", after: "nach|spater als|ab", only: "nur|erst" }),
    ["vor(?= noon)", "before"], ["nach(?= noon)", "after"], ["vor", "before"],
    // Days.
    [`(sonn|mon|diens|donners|frei|sams)tag ?(morgen|vormittag|nachmittag|abend|nacht)s?|mittwoch ?(morgen|vormittag|nachmittag|abend|nacht)s?`, "$1tag $2$3s"], ["(?<!\\p{L})tag ((?:morgen|vormittag|nachmittag|abend|nacht)s)", "mittwoch $1"],
    ["(?:am|jeden|an jedem) (?:morgen|vormittag)|morgens|vormittags", "in the morning"], ["(?:am|jeden|an jedem) nachmittag|nachmittags", "in the afternoon"], ["(?:am|jeden|an jedem) abend|abends", "in the evening"], ["in der nacht|jede nacht|nachts", "at night"],
    ["(?:(?:am|an(?: den)?|an jedem|jedes) )?wochenenden?|wochenends|(?:am )?(?:sa|sams?tags?) ?(?:/|und|&|-) ?(?:so|sonntags?)", "on weekends"], ["(?:an (?:den )?)?(?:werktagen?|wochentagen?|arbeitstagen?)|werktags|wochentags|unter der woche|(?:von )?mo ?(?:-|bis) ?fr", "on weekdays"],
    ...["so", "mo", "di", "mi", "do", "fr", "sa"].map((d, i): [string, string] => [`(?:(?<=am )|(?<=jeden )|(?<=(?:mo|di|mi|do|fr|sa|so|day)(?: und | oder |, ?|/| bis | ?- ?)))${d}\\.?|${d}(?=(?: und | oder |, ?|/| bis | ?- ?)(?:mo|di|mi|do|fr|sa|so)(?!\\p{L}))`, ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"][i]]),
    ...days(["sonntag", "montag", "dienstag", "mittwoch", "donnerstag", "freitag", "(?:samstag|sonnabend)"]).map(([d, to]): [string, string] => [`(?:(?:jeden|an jedem|an den|am) )?${d}(?:s|en|e)?`, to]),
    [`(?<=${DAY} )bis (?=${DAY})`, "to"], [`von (?=${DAY})`, "from"],
    // What it costs.
    [`(?:hochstens|maximal|max\\.?|nicht mehr als|nie mehr als)(?= ${AMOUNT})`, "nie uber"],
    ["(?:,? (?:das|die|der|den|was) )?(?:fur )?(?:mehr als|uber|teurer als)(?= ?[\\d$€£₹]) ?([\\d$€£₹][\\d.,]*(?: ?(?:€|euros?|eur|chf|franken|dollar|pfund))?)(?: (?:ist|sind|kostet|kosten))?", "over $1"],
    // Never, only, except.
    ["(?:nicht|nie) (?:nur|einmal|erst|alle\\p{L}*)", UNCLEAR], ["(?:musst|brauchst|braucht|musst ihr) (?=.*(?:nicht|kein))", UNCLEAR], ["weder(.*) noch(?= )", "never$1 or"], ["(?:und|oder) (?:auch )?(?:nicht|nie)(?= (?:before|after) \\d)", "or"], ["vermeid(?:e|en)?", "avoid"],
    ["niemand(?:em|en)? ander(?:e|em|en|s|es)? (?:als|ausser)|niemand(?:em|en)?,? (?:ausser|bis auf|mit ausnahme von)", "never anyone except"], ["(?:alle|allen|jedem|jeden) (?:ausser|bis auf)", "anyone except"],
    ["(?:nie|niemals)(?: wieder| mehr)?|auf keinen fall|kein(?:e|en|em|er|es|erlei)?|nicht(?: mehr)?", "never"], ["nichts(?: mehr)?", "never anything"], ["niemand(?:em|en)?", "never anyone"], ["(?<=never.*)mehr(?! als)", " "],
    ["es sei denn|ausser wenn|ausser ich|ausser im notfall", "unless"], ["ausser|ausgenommen|bis auf|mit ausnahme von", "except"], ["nur|ausschliesslich", "only"], ["immer|stets", "always"], ["oder", "or"], ["und", "and"],
    // "Freitags nur nach 10" says nothing of the other days, "only on Fridays after 10" does.
    [`(?<=(?:${DAY}|weekends|weekdays|morning|afternoon|evening|night|\\d|noon).*)only`, `only ${UNCLEAR}`],
    // Steps.
    ["(?:gib|gibst|geben)( .*?)(?: geld)? aus(?=$|,| without)", "spend$1"], ["geld (?:ausgeben|ausgibst)|ausgeben|ausgibst|ausgaben", "spend"],
    ["(?:lad|lade|ladst|laden) (?!never|only)(.+?) (never(?: mehr)?) (.*)ein$", "book with $1 $2 $3"], ["(?:lad|lade|ladst|laden)( .*)? ein$", "book$1"], ["(?:trag|trage|tragst|setz|setze|leg|lege|nimm|sag|sage|mach|mache)( .*(?:termin|meeting|besprechung|einladung|treffen).*) (?:ein|an|zu|aus)$", "book$1"],
    ["(?:mach|mache|machen|machst|leg|lege|legen|legst|setz|setze|setzen|setzt)(?= .*(?:termin|meeting|besprechung|treffen))|(?<=(?:termin|meeting|besprechung|treffen).*)(?:mach|leg|setz)(?:en|st|t)", " "],
    ["(?:trag|trage|tragst)( .* <k\\d+>.*) ein$", "<write>$1"], ["(?<=<k\\d+>.* )eintrag(?:en|st)", "<write>"],
    ["(?:greif|greife)( .*) auf (<k\\d+>) zu$", "open$1 $2"], ["auf (<k\\d+>)(.*) (?:zugreifen|zugreifst)", "$1$2 open"], ["geh(?:e|st|en)?(?= .*(?:auf|zu|in|on) (?:die (?:seite|website) )?<k)", "open"], ["(?:leit|leite|leitest|leiten)( .*) weiter$", "forward$1"], ["abos? (?:abschliess(?:en|t)|abzuschliessen)", "subscribe"], ["aus(?= <k)", "in"], ["(?:schliess|schliesse|schliessen)( .*) abos? ab(?=$|,| without)", "subscribe$1"],
    ["(?<=(?:^|never )(?:ein|kein|das|dem|mein)? ?)(?:ein|das|dem|mein|ins|im) buch(?:s|es)?", UNCLEAR], ["(?:buch|reservier|vereinbar|organisier|terminier|akzeptier)(?:e|en|st|t|est|ung|ungen)?|gebucht|vereinbart|plan(?:e|en|st|t|ung|ungen)|einplanen|einplanst|einzuplanen|zu buchen|ansetzen|ansetzt|einladen|einladst|einladungen?|eingeladen", "book"],
    ["termin(?:e|en|s)?|meetings?|besprechung(?:en)?|verabredung(?:en)?|treffen|anrufe?|telefonate?n?|calls?", "meeting"], ["(?:beginn|start|anfang)(?:e|en|t|st)?(?=$| )|beginnen durfen", "start"],
    ["(?:send|schick|verschick|versend|versch?ick|zuschick)(?:e|en|st|t|est|et)?|gesendet|geschickt|verschickt|versendet", "send"], ["(?:veroffentlich|post)(?:e|en|st|t|est)|gepostet|veroffentlicht", "post"], ["teil(?:e|en|st)|teil(?= never)|geteilt", "share"], ["(?:antwort|beantwort)(?:e|en|est)", "reply"], ["(?:schreib|anschreib)(?:e|en|st|t)?", "<write>"], ["maile?n?|mailst", "email"], ["(?:weiterleit|zuleit)(?:e|en|est)|weitergeleitet", "forward"], ["kontaktier(?:e|en|st)", "contact"],
    ["nachricht(?:en)?|e-?mails?|mails|sms|beitrage?n?|posts", "message"],
    ["(?:kauf|einkauf)(?:e|en|st|t)?(?: ein)?|gekauft|eingekauft", "buy"], ["(?:bezahl|zahl|uberweis)(?:e|en|st|t|ung|ungen)?|uberwiesen", "pay"], ["bestell(?:e|en|st|t|ung|ungen)?", "order"], ["abonnier(?:e|en|st)", "subscribe"], ["geld", "money"],
    ["(?:losch|entfern)(?:e|en|st|t|est|ung|ungen)?|zu loschen|geloscht", "delete"], ["installier(?:e|en|st|t)?|zu installieren", "install"],
    ["(?:ander|bearbeit|aktualisier|verander)(?:e|en|st|t|n|est|ung|ungen)?|zu andern|geandert", "change"], ["(?:offn|benutz|nutz|verwend|besuch)(?:e|en|st|t|est|et)?|lies|lesen|liest", "open"], ["geh(?:e|st|en)? (?:auf|zu|in)", "open"],
    // Small words.
    ["irgend(?:etwas|was)|etwas|was", "anything"], ["(?:irgend)?jemand(?:em|en)?", "anyone"], ["allen", "all"], ["(?:frau|herrn?|dr\\.?)(?= \\p{L})", " "],
    ["du (?:darfst|sollst|solltest|kannst|wirst)|(?:darfst|sollst|solltest|kannst|wirst) du|(?:es )?(?:darf|durfen|soll|sollen|wird|werden)|du|mini", " "],
    // "Write to the neighbours": with an article it is no name. "Delete that": nobody here knows what.
    ["(?:an|mit|von) (?:der|die|das|den|dem|ein|einen|einem|einer) (?=\\p{L})", `to ${UNCLEAR} `], ["(?:der|die|das|den|dem|dies|diese[mnrs]?)(?= (?:never|only|anything|without)|,|$)", UNCLEAR],
    ["(?:der|die|das|den|dem|des|ein|eine|einen|einem|einer)", " "], ["mein(?:e|en|em|er)?", "my"], ["mich|mir|uns", "me"], ["jemals|uberhaupt|einfach|irgendwelche[nr]?|irgendeine?[nmr]?", " "],
    ["(?<=(?:message|post|posts) )mit", UNCLEAR], ["an", "to"], ["mit", "with"], ["von", "of"], ["am|auf", "on"], ["im|in|ins|bei", "in"], ["fur", "for"], ["um|zu|zum|zur", " "], ["app", "app"], ["kalender", "calendar"], ["neue[nrs]?", "new"], ["dinge?n?|sachen?", "thing"], ["programme?n?|software|apps", "programs"],
    // "Schick Sam nie etwas": who gets it stands before what.
    [`send ((?!${KNOWN})\\p{L}+(?: (?!${KNOWN})\\p{L}+)?) never ((?:(?!unclear)[\\w:.]+ ){0,5}?)(?:anything|message)`, "send never anything $2 to $1"],
    // German gives every noun a capital, so a thing after "write" or "and" must not pass for a name.
    [OTHERS, UNCLEAR], ["([\\p{L}>]+),", "$1 ,"], [`(<write>|email|send) (never|only) (?!${KNOWN})(?=\\p{L})`, `$1 $2 ${UNCLEAR} `], [`(?<=(?:^|\\s)${KNOWN} ?)(and|or|,) (?!${KNOWN})(?=\\p{L})`, `$1 ${UNCLEAR} `],
  ],
};

// What a person calls what an app holds; "the" and "my" count only right in front of one of these ("dem Team" does not).
export const APPS = {
  schedule: "kalender\\p{L}*|terminen?|terminplan\\p{L}*|wochenplan\\p{L}*|tagesplan|agenda|meetings|was ich \\p{L}* ?vorhabe|was (?:bei mir )?ansteht", spending: "ausgaben|ausgegeben|belege?|quittung\\p{L}*|spesen", bills: "rechnung\\p{L}*|abos?|abonnements?|zahlungen", sharedcosts: "kosten|ausgaben|wer wem was schuldet", people: "kontakte|kontaktdaten|kontaktliste|adressbuch", keepintouch: "kontakte|kontaktdaten|geburtstag\\p{L}*|geschenkideen",
  habits: "gewohnheit\\p{L}*", belongings: "besitz|sachen|garantien?", trips: "reisen?|reiseplan\\p{L}*|reisedaten|urlaubsplan\\p{L}*|buchungen|packliste", memory: "was du (?:\\p{L}+ )*(?:weisst|gemerkt hast)", chats: "chats?|unterhaltung\\p{L}*", notes: "notiz\\p{L}*", files: "datei\\p{L}*|dokument\\p{L}*|pdf|tabelle", tasks: "aufgaben?",
};

