// How rules and private matters are said in Italian (person-rule-languages.ts, private-words.ts). Words only; accents are left out on purpose in the rules.
import { CLOCK, days, v, type PrivateWords, type RuleTable } from "./shared";

export const rules: RuleTable = {
  code: "it", name: "Italian", manyNots: true, sign: /\b(?:mai|non|niente|nulla|nessun\w*|chiedi\w*|senza|solo|soltanto|solamente)\b/i,
  words: [
    ["(?:per favore|d'ora in poi|da ora in poi|da adesso in poi|in futuro|ricorda(?:ti)?(?: di| che)?)[,:]?", " "],
    ["non (?:mi chiedere|chiedermi)(?: piu| mai| niente)*|smetti di chieder(?:e|mi)", "never ask me again"],
    ["(?:chiedimi|chiedi(?:mi)? (?:conferma|il permesso)|avvisami|consultami)(?: (?:sempre|prima|conferma|il permesso))*,? (?:prima di|prima che tu|quando|se)(?! ?\\d)", "ask me before"],
    ["chiedi(?:mi)?(?: sempre)? prima di(?! ?\\d)", "ask me before"],
    ["prima di(?! ?\\d) (.+?),? (?:chiedimi|chiedi|avvisami)(?: (?:sempre|prima|conferma))*", "ask me before $1"],
    ["senza (?:(?:prima )?(?:chieder(?:e|mi|melo)|avvisarmi|consultarmi)(?: prima)?|(?:il mio |la mia )?(?:permesso|consenso|ok|autorizzazione|conferma|approvazione))", "without asking me"],
    ["chiedimi(?: prima)?$", "ask me first"],
    [`${CLOCK}(?: (?:di|del|della)) (?:mattina|mattino)`, "$1:$2 am"], [`${CLOCK}(?: (?:di|del|della)) (?:sera|pomeriggio)`, "$1:$2 pm"],
    ["(?:di|la|al|ogni) (?:mattina|mattino)", "in the morning"], ["(?:di|il|nel) pomeriggio", "in the afternoon"], ["(?:di|la|alla) sera", "in the evening"], ["(?:di|la) notte", "at night"], ["mezzogiorno", "noon"], ["mezzanotte", "midnight"],
    ["prima (?:delle|dell'|dello|di|del)(?: ore)?", "before"], ["fino alle(?= ?\\d)", "until"], ["dopo(?: le| l'| il)?(?: ore)?|oltre le|piu tardi delle", "after"], [`(?:tra|fra) (?:le )?(${CLOCK}(?: [ap]m)?) e (?:le )?(?=\\d)`, "between $1 and"], [`dalle (${CLOCK}(?: [ap]m)?) alle (?=\\d)`, "between $1 and"], ["(?:a partire )?dalle(?= ?\\d)", "from"],
    ["(?:nei |il |nel )?(?:fine ?settimana|week-?end)", "on weekends"], ["(?:nei )?giorni (?:feriali|lavorativi)|in settimana", "on weekdays"],
    ...days(["(?:di |la |le )?domenic(?:a|he)", "(?:di |il )?lunedi", "(?:di |il )?martedi", "(?:di |il )?mercoledi", "(?:di |il )?giovedi", "(?:di |il )?venerdi", "(?:di |il )?sabat[oi]"]),
    ["(?:per )?(?:piu di|oltre(?: i)?|superiori? a|sopra(?: i)?)(?= ?[\\d$€£₹])", "over"],
    ["^(?:niente|nessun(?:a|o)?)", "never"], ["mai(?: piu)?|non(?: devi| puoi)?", "never"], ["niente|nulla|qualcosa|qualsiasi cosa", "anything"], ["nessuno|qualcuno|chiunque", "anyone"], ["nessun[a']?|alcun[ao]?|qualsiasi", "any"],
    ["a meno che(?: non)?|tranne (?:se|quando)", "unless"], ["tranne|eccetto|salvo|a parte|all'infuori di", "except"], ["solo|soltanto|solamente", "only"], ["sempre", "always"], ["o|oppure", "or"], ["ed?|ne", "and"],
    [v("prenot|pianific|programm|organizz|fiss", "are|i|a|ate|arti|hi"), "book"], ["(?:riunion[ei]|appuntament[oi]|incontr[oi]|chiamat[ae]|telefonat[ae]|event[oi]|prenotazion[ei])", "meeting"],
    [v("invi|mand|pubblic|inoltr", "are|i|a|ate|hi|argli|arle"), "send"], ["rispond(?:ere|i|a)|condivid(?:ere|i|a)|posta(?:re)?|posti", "send"], ["contatta(?:re)?|contatti", "contact"], ["scriv(?:ere|i|a|ergli|erle)", "<write>"], ["(?:e-?mail|mail|messagg[io]o?|messaggi|sms|rispost[ae]|post)", "message"],
    [v("compr|pag|acquist|ordin", "are|i|a|ate|hi"), "buy"], ["spend(?:ere|i|a)", "spend"], ["acquist[io]|pagament[io]|ordin[ei]|spes[ae]|soldi|denaro", "money"], ["abbonar(?:ti|si)|abbonarti", "subscribe"],
    ["(?:cancell|elimin)(?:are|i|a|ate)|rimuov(?:ere|i|a)", "delete"], ["installa(?:re)?|installi", "install"], [v("modific|cambi|aggiorn", "are|i|a|ate|hi"), "change"], ["apr(?:ire|i|a)|us(?:are|i|a)|utilizz(?:are|i|a)|visit(?:are|i|a)|legg(?:ere|i|a)|(?:andare|vai) su", "open"],
    ["(?:tu|mini)", " "], ["(?:il|lo|la|i|gli|le|un|uno|una|l'|un'|ti|dei|delle|degli|del|della|di)", " "], ["mi[oae]i?|miei|nostr[oaie]", "my"], ["mi|ci|me", "me"],
    ["ad?|al|allo|alla|ai|agli|alle", "to"], ["con", "with"], ["in|su|nel|nella|nelle|nei|sul|sulla", "in"], ["per", "for"], ["cos[ae]", "thing"], ["nuov[oaie]", "new"], ["programm[ai]|applicazioni", "programs"],
  ],
};

const NONE = "(?!)";
export const private_: PrivateWords = {
  matters: { health: NONE, pay: NONE, law: NONE, job: NONE, home: NONE }, secret: NONE, plain: "", passOn: NONE, refused: NONE, lookedUp: NONE, mine: NONE,
  facts: { contact: NONE, money: NONE, code: NONE },
  apps: { schedule: NONE, spending: NONE, bills: NONE, sharedcosts: NONE, people: NONE, keepintouch: NONE, habits: NONE, belongings: NONE, trips: NONE, memory: NONE, chats: NONE, notes: NONE, files: NONE, tasks: NONE },
  places: { board: NONE, message: NONE, form: NONE }, search: NONE,
};
