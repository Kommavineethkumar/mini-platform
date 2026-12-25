// How rules are said in Italian (person-rule-languages.ts). Words only; accents are left out on purpose in the rules.
import { NOT_NAMES, TIME, hourWords, quarterTo, partsOfDay } from "./es";
import { days, v, type RuleTable } from "./shared";

type Pair = [string, string];
const D = "(?:di |il |la |le |al |nei |tutti i |tutte le |ogni )?";
const DAY = "(?:lunedi|martedi|mercoledi|giovedi|venerdi|sabat[oi]|domenic(?:a|he))'?";
/** Endings of a verb. "Lo" and "mi" are not among them: "cancellarlo" is about one thing, "mandarmi" about the person. */
const ARE = "are|ar(?:gli|le)|i|a(?:gli|le)?|ate|hi|hiate|iate";
const ERE = "[ei]re|[ei]r(?:gli|le)|i(?:gli|le)?|a|ete|iate|ite";
const DOES = "prenot|pianific|programm|organizz|fiss|convoc|invi|mand|spedi|pubblic|inoltr|rispond|condivid|contatt|scriv|compr|pag|acquist|ordin|spend|cancell|elimin|rimuov|instal|modific|cambi|aggiorn|aggiung|cre|apr|us|utilizz|visit|legg|mett|prend|accett|invit|effettu|fa|bonific|trasfer";
const MEET = "(?:riunion[ei]|appuntament[oi]|incontr[oi]|chiamat[ae]|telefonat[ae]|videochiamat[ae]|event[oi]|prenotazion[ei]|meeting|call)";
const ASK = "(?:chied(?:imi|i|ermi|ere|a|mi)|mi chied[ai]|avvis(?:ami|armi)|mi avvisi|consult(?:ami|armi)|mi consulti|conferma con me)(?: (?:(?:la |una )?conferma|il permesso|(?:l')?autorizzazione|l'ok))?";
const EARLIER = "(?:(?:sempre|prima|voglio che|devi|(?:voglio|vorrei) che tu|tu) )*";
const OVER = "(?= ?(?:[$€£₹]|us\\$|\\d))(?! ?\\d+ (?:cos[ae]|acquist[io]|pagament[io]|ordin[ei]|prenotazion[ei]|appuntament[oi]|riunion[ei]|chiamat[ae]|event[oi]|e?-?mail|messaggi|rispost[ae]|post))";
const NOON = "(?:le )?mezzanotte|(?:le )?12(?:[.:]00)? di (?:notte|sera)|le 24";

export const rules: RuleTable = {
  code: "it", name: "Italian", manyNots: true, sign: /\b(?:mai|non|niente|nulla|nessun\w*|chied\w*|senza|solo|soltanto|solamente|unicamente|avvis\w*|consult\w*|evita\w*|vietato|basta|smetti)\b/i,
  words: [
    ["(?:per favore|per piacere|d'ora in poi|da ora in poi|da adesso in poi|d'ora in avanti|in poi|in avanti|in futuro|ricorda(?:ti)?(?: di| che)?|non (?:ti )?dimenticar(?:e|ti)(?: di| che)?|(?:non|mai) smett(?:ere|erla|a|ete) (?:mai )?di|assicurati di|mi raccomando)[,:]?", " "],
    // Fewer questions, before anything reads "ask me".
    ["(?:non|mai|evita di|smetti di|smettila di|basta)(?: (?:mi|devi|serve|occorre|importa|e necessario|c'e bisogno|che|tu|di|voglio|piu|mai|continuare a))* (?:chieder(?:e|mi|melo)|chied(?:a|i|ermi)|domandarmi|avvisarmi|consultarmi)(?!(?: (?:piu|mai|niente|nulla|sempre|il permesso|(?:la )?conferma))* (?:a(?! me(?!\\p{L}))|ad|al|alla|ai|agli|alle) )(?: (?:piu|mai|niente|nulla|sempre|il permesso|(?:la )?conferma))*", "never ask me again"],
    ["prima di (?:aver(?:mi|melo) chiesto|chieder(?:e|mi|melo)|avvisarmi|consultarmi|chiedere (?:il )?permesso)$", "without asking me"],
    ["senza (?:(?:prima |che tu mi )?(?:chieder(?:e|mi|melo|lo)|chieda|dir(?:melo|mi niente)|avvisar(?:e|mi)|avvertir(?:e|mi)|consultar(?:e|mi))(?: (?:il |il mio )?(?:permesso|consenso|ok)| (?:la |la mia )?conferma)?(?! (?:a(?! me(?!\\p{L}))|ad|al|alla|con) )(?: a me)?(?: prima)?|(?:(?:avere )?il mio |(?:avere )?la mia |il |la |una |mia |mio )?(?:permesso|consenso|ok|autorizzazione|conferma|approvazione|via libera))(?: prima)?", "without asking me"],
    [`${EARLIER}${ASK}(?: (?:sempre|prima|a me))*,? prima (?:di|che tu) (?!\\d|mezz)(?=(?:ti |le |gli )?(?:${DOES}|qualsiasi|ogni|un))`, "ask me before "],
    [`${EARLIER}${ASK}(?: (?:sempre|prima|a me))*,? (?:quando|se) (?:vuoi|devi|stai per)`, "ask me before"],
    [`prima (?:di|che tu) (?!\\d|mezz)(.+?),? ${EARLIER}${ASK}(?: (?:sempre|prima|a me))*$`, "ask me before $1"],
    [`(?<=\\S )(?:ma |e )?${EARLIER}${ASK}(?: (?:sempre|prima|a me))*$`, ", ask me first"],
    ["(?:solo|soltanto|solamente) (.+) (?:con|dopo) (?:il mio |la mia )(?:permesso|consenso|ok|autorizzazione|conferma|approvazione)$", "never $1 without asking me"],
    // Times.
    ["(\\d{1,2})h(\\d{2})", "$1:$2"],
    ["(\\d{1,2}(?:[:.]\\d{2})?) ?([ap])\\. ?m\\.?", "$1 $2m"], ["(\\d{1,2}(?:[:.]\\d{2})?) in punto", "$1"],
    ...hourWords("(?:alle|delle|dalle|le) ", ["una", "due", "tre", "quattro", "cinque", "sei", "sette", "otto", "nove", "dieci", "undici", "dodici"]), ["(prima dell|dopo l|dall|all|e l)'una", "$1e 1"],
    ["(\\d{1,2}) e mezz[ao]", "$1:30"], ["(\\d{1,2}) e (?:un )?quarto", "$1:15"], ["(\\d{1,2}) e (?=(?:20|30|40|45|50)(?!\\d| e?-?mail| euro))(\\d{2})", "$1:$2"], ...quarterTo("meno un quarto"),
    ["(?:prima|dopo) (?:delle |di |le )?\\d+ (?=(?:cos[ae]|acquist|pagament|ordin|prenotazion|appuntament|riunion|chiamat|event|mail|e-?mail|messagg|rispost|post))", "counted "],
    ["(?:ore|h) (?=\\d)", " "],
    ...partsOfDay("(?:tra|fra|dalle|dalla) (?:le )?", "(?:e|alle|all'|a|fino alle|fino a) ?(?:le )?", [
      { say: "(?:di|del|della) (?:mattina|mattino)|am", half: "am", from: 1, to: 11 }, { say: "(?:di|del|della) pomeriggio|pm", half: "pm", from: 1, to: 7 }, { say: "(?:di|della) sera", half: "pm", from: 4, to: 11 }, { say: "di notte", half: "pm", from: 9, to: 11 }, { say: "di notte", half: "am", from: 1, to: 5 },
    ], NOON),
    ["(?:il )?mezzogiorno", "noon"],
    ["(?:di|la|al|ogni|in) (?:mattina|mattino|mattinata)", "in the morning"], ["(?:di|il|nel|al) pomeriggio", "in the afternoon"], ["(?:di|la|alla|in) (?:sera|serata)", "in the evening"], ["(?:di|la|durante la) notte", "at night"],
    [`(${DAY}) (?=(?:mattina|pomeriggio|sera|notte))`, "$1 di "], ["di mattina", "in the morning"], ["di pomeriggio", "in the afternoon"], ["di sera", "in the evening"], ["di notte", "at night"],
    [`prima (?:delle|dell'|dell|di|del)(?= ?(?:${TIME}))`, "before"], [`(?:tra|fra|dalle|dall'|da) (?:le )?(${TIME}) (?:e|alle|all'|a|fino alle) ?(?:le )?(?=${TIME})`, "between $1 and"], ["fino alle(?= ?\\d)", "until"],
    [`(?:dopo(?: le| l'| la| il)?|oltre le|piu tardi (?:delle|di))(?= ?(?:${TIME}))`, "after"], ["(?:a partire )?dalle(?= ?\\d)(?: ?(\\d{1,2}(?::\\d{2})?) in poi)?", "from $1"],
    // Days. "A Domenica" is somebody.
    [`(?:da|dal|dalla|tra|fra) (${DAY}) (?:a|al|alla|e|fino a) (?=${DAY})`, "$1 to"], ["(?:da(?:l)? )?lun\\.? ?(?:a|al|-) ?ven\\.?", "monday to friday"], ["(?:a|con|per) domenica", "to somebody"],
    ["(?:nei |il |nel |i |durante il |tutti i |ogni |di )?(?:fine ?settimana|week-?end)", "on weekends"], ["(?:nei |i )?giorni (?:feriali|lavorativi)|(?:in|durante la) settimana", "on weekdays"],
    ...days([`${D}domenic(?:a|he)`, `${D}lunedi'?`, `${D}martedi'?`, `${D}mercoledi'?`, `${D}giovedi'?`, `${D}venerdi'?`, `${D}sabat[oi]`]),
    // Amounts.
    ["(\\d{1,3}) mila", "$1000"], ...([["cento", "100"], ["mille", "1000"], ["cinquanta", "50"], ["venti", "20"], ["duecento", "200"], ["cinquecento", "500"]] as Pair[]).map(([w, n]): Pair => [`${w}(?= (?:euro|dollari|sterline))`, n]),
    [`(?:(?:che )?cost(?:a|ano|i|ino) |(?:per|di|del) (?:un )?(?:valore|importo) (?:di )?|per |di )?(?:piu di|oltre(?: i| gli)?|superiori? a(?:i|gli)?|sopra(?: i| gli)?)${OVER}`, "over"], [`(?:che )?super(?:a|ano|i|ino)(?: i| gli)?${OVER}`, "over"],
    // Exceptions, before "non". "Al di fuori di" is only an exception behind "nobody".
    ["a meno che(?: non)?|(?:tranne|eccetto|salvo)(?: che)? (?:se|quando|nei casi in cui)|salvo che(?= )(?! a | con )", "unless"], ["(nessuno), (?=(?:tranne|eccetto|salvo|a parte|se non|fuorche)(?!\\p{L}))", "$1 "], ["(nessuno|niente|nulla|chiunque)(?: altro)? (?:se non|al di fuori di|all'infuori di|a parte|oltre a?|fuorche|che non sia(?:no)?)", "$1 tranne"], ["(?:tranne|eccetto|salvo|fuorche)(?: che)?|che non sia(?:no)?", "except"],
    ["(?<=(?:^|[^\\p{L}])(?:non|mai)(?!\\p{L}).* (?:ad?|al|alla|con) (?!nessuno).*)(?:solo|soltanto|solamente|unicamente)(?= (?:ad?|al|alla|con) )", "notonly"], ["(?<=(?:^|[^\\p{L}])(?:non|mai|never)(?!\\p{L}).*,.*)(?:non|mai|neanche|nemmeno)(?!\\p{L})", "and-not"], ["non (?:(?:gli|le|ti|si) )?(?:\\S+ )?(?:solo|soltanto|solamente|unicamente)", "notonly"], [`non (?:(?:me |te |se )?l[oaie]|ne) (?=${DOES})`, "never that-one "],
    ["(non) (\\S+) piu'?(?! (?:di|del|dei|tardi|presto)(?![\\p{L}]))", "$1 $2"], [`(?:non(?: voglio| fare)?|niente|mai|basta|nessun[a']?)(?: piu'?)? ?(?=(?:altre |altri )?${MEET})`, "never "], ["(?:niente|basta|mai)(?: piu'?)? (?=(?:e-?mail|mail|messaggi|acquisti|pagamenti|spese|ordini|prenotare))", "never "],
    ["^(?:niente|nessun(?:a|o)?)", "never"], [`(?<!(?:non|mai)(?![\\p{L}]).*)senza (?=${MEET})`, "never "],
    ["non (?:voglio che(?: tu)?|devi|puoi|dovresti|si deve|bisogna|provare a)|mai(?: piu'?)?|non|in nessun caso|per nessun motivo|evita(?: di)?|smetti di|(?:e )?vietato", "never"], ["niente|nulla|qualcosa|qualsiasi cosa|qualunque cosa|alcunche", "anything"], ["nessuno|qualcuno|chiunque", "anyone"], ["nessun[a']?|alcun[ao]?|qualsiasi|qualunque|qualche", "any"],
    ["ne'? ((?:(?! ne'? ).)+) ne'?", "$1 and"], ["solo|soltanto|solamente|unicamente", "only"], ["sempre", "always"], ["o|oppure", "or"], ["ed?(?!-)|ne'?", "and"],
    // What it does.
    ["(?:il |i |un |dei )?(?:nuov[oi] )?(?:programmi|applicazioni|estensioni|app)|(?<=instal\\p{L}+ (?:\\p{L}+'? )?)programma", "programs"], ["(?:il |la |nel |sul |in |mio |mia )*(?:calendario|agenda)", "in calendar"],
    [`(?:mett|fiss|prend|organizz|convoc|fa|fare|faccia)(?:${ARE}|${ERE}|[ae]rmi)? (?=(?:(?:una?|un'|altr[ei]|nuov[ei]|le|i|gli|any|mi[eo]i?) ?)*${MEET}(?<!chiamat[ae]|telefonat[ae]|call))`, "book "], [`(?:mett|aggiung|inser)(?:${ERE}|ermi|isci|isca) (?=(?:any(?:thing)? )?in calendar)`, "book "],
    [`(?:fa|fare|faccia|effettu(?:${ARE})) (?=(?:(?:una?|un'|altr[ei]|any) ?)*(?:acquisti|acquisto|pagament[oi]|ordin[ei]|bonific[oi]|spese))`, " "],
    [v("prenot|pianific|programm|organizz|fiss", `${ARE}|armi`), "book"], [MEET, "meeting"], [v("invit", ARE), "invite"], [v("accett", ARE), "accept"],
    [`${v("invi|mand", ARE)} (?=(?:any(?:thing)? )*(?:soldi|denaro))`, "pay "], [v("invi|mand|pubblic", ARE), "send"], [v("inoltr", ARE), "forward"], [v("rispond", ERE), "reply"], [v("condivid", ERE), "share"], ["spedi(?:re|sci|sca|rgli|rle)|posta(?:re)?|posti", "send"], [v("contatt", ARE), "contact"], [v("scriv", ERE), "<write>"], ["(?:e-?mail|mail|messaggi[oa]?|messaggini?|sms|rispost[ae]|whats?app|post)", "message"],
    [v("compr|pag|acquist", ARE), "buy"], [v("ordin", ARE), "order"], [v("spend", ERE), "spend"], ["trasferi(?:re|sci|sca)", "pay"], ["(?:un )?bonific[oi]|bonificare|pagament[oi]", "purchase"], ["acquisto", "purchase"], ["ordin[ei]", "order"], ["spes[ae]", "spend"], ["soldi|denaro", "money"], ["abbonar(?:ti|si)|abbonarti|ti abboni|abbonati", "subscribe"],
    [v("cancell|elimin", ARE), "delete"], [v("rimuov", ERE), "delete"], [v("instal|install", ARE), "install"], [v("modific|cambi|aggiorn", ARE), "change"], [v("aggiung", ERE), "add"], ["cre(?:are|i|a)", "create"],
    ["apr(?:ire|i|a)|us(?:are|i|a)|utilizz(?:are|i|a)|visit(?:are|i|a)|legg(?:ere|i|a)|(?:andare|vai|vada) su|(?:entrare|entri|entra) in|(?:accedere|acceda|accedi) a", "open"], ["tocc(?:are|hi|a)", "touch"], ["che (?:inizi(?:no|ano|a)?|cominci(?:no|ano|a)?) (?=before|after|between|from)", "starting "],
    // Small words. "Di Sam" stays "of Sam", which is not whom something goes to.
    ["(?:tu|mini|puoi|devi)", " "], ["(?:il|lo|la|i|gli|le|un|uno|una|l'|un'|ti)", " "], ["(?:del|della|dello|dei|degli|delle|di|d'|dell')", "of"], ["mie|miei|nostr[oaie]|mi[oa](?= \\p{L})(?! (?:after|before|between|from|on|in|at|or|and|only|without|over|except|never|sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?!\\p{L}))", "my"], ["mi|ci|me", "me"],
    ["ad?|al|allo|alla|ai|agli|alle|all'", "to"], ["con", "with"], ["in|su|nel|nella|nelle|nei|sul|sulla", "in"], ["per", "for"], ["cos[ae]", "thing"], ["nuov[oaie]", "new"], ["clienti|cliente", "customers"], NOT_NAMES,
    ["(?:to|with)(?: (?:in|my|and|or))*$", "to whom"],
  ],
};
