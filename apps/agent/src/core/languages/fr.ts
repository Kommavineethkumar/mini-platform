// How rules and private matters are said in French (person-rule-languages.ts, private-words.ts). Words only; accents are left out on purpose in the rules.
import { CLOCK, days, v, type PrivateWords, type RuleTable } from "./shared";

export const rules: RuleTable = {
  code: "fr", name: "French", manyNots: true, sign: /(?:\b(?:jamais|ne|pas|aucune?|rien|personne|demande\w*|sans|seulement|uniquement)\b|\bn')/i,
  words: [
    ["(?:s'il te plait|stp|a partir de maintenant|desormais|dorenavant|a l'avenir|rappelle-toi(?: de)?|souviens-toi(?: de)?)[,:]?", " "],
    ["(?:ne |n')?(?:me |m')demandes? (?:plus|pas|jamais)(?: rien)?|(?:ne |n')?demande(?:-moi)? (?:plus|pas|jamais)(?: rien)?|arrete de (?:me |m')demander", "never ask me again"],
    ["(?:demande[sz]?|consulte|previens)(?:-| )moi(?: (?:toujours|d'abord|confirmation|la permission|mon accord|l'autorisation))*,? (?:avant (?:de |d'|que tu |tout(?:e)? )|quand tu |si tu )", "ask me before "],
    ["avant (?:de |d')(.+?),? (?:demande|consulte)(?:-| )moi(?: (?:toujours|d'abord))*", "ask me before $1"],
    ["sans (?:(?:d'abord )?(?:me |m'|nous )(?:le )?(?:demander|consulter|prevenir|avertir)(?: (?:avant|d'abord))?|(?:demander|mon (?:accord|autorisation|feu vert|ok)|ma permission|permission))", "without asking me"],
    ["(?:demande|consulte)(?:-| )moi(?: (?:avant|d'abord))$", "ask me first"],
    [`${CLOCK} ?(?:h|heures?)?(?: du matin)`, "$1:$2 am"], [`${CLOCK} ?(?:h|heures?)?(?: (?:de l'apres-midi|du soir))`, "$1:$2 pm"], ["(\\d{1,2}) heures? (\\d{2})", "$1:$2"], [`${CLOCK} ?(?:h|heures?)?(?=[^\\d\\p{L}€$£]|$)(?<=h|heures?|\\d[h:.]\\d\\d)`, "$1:$2"],
    ["le matin|en matinee|les matins", "in the morning"], ["l'apres-midi", "in the afternoon"], ["le soir|en soiree", "in the evening"], ["la nuit", "at night"], ["midi", "noon"], ["minuit", "midnight"],
    ["avant", "before"], ["jusqu'a(?= ?\\d)", "until"], ["(?:apres|passe|au-dela de|plus tard que)", "after"], ["(?:a partir de|des)(?= ?\\d)", "from"], ["entre", "between"], [`de (${CLOCK}(?: [ap]m)?) a (?=\\d)`, "between $1 and"],
    ["(?:le |les |en )?(?:week-?ends?|fins? de semaine)", "on weekends"], ["(?:les |en )?jours? (?:ouvrables?|ouvres?|de semaine)|en semaine", "on weekdays"],
    ...days(["(?:le |les )?dimanches?", "(?:le |les )?lundis?", "(?:le |les )?mardis?", "(?:le |les )?mercredis?", "(?:le |les )?jeudis?", "(?:le |les )?vendredis?", "(?:le |les )?samedis?"]),
    ["(?:pour )?(?:plus de|au-dessus de|superieure?s? a)(?= ?[\\d$€£₹])", "over"],
    ["^(?:aucune?s?|personne)", "never"], ["rien|quelque chose|quoi que ce soit", "anything"], ["personne|quelqu'un|n'importe qui", "anyone"], ["aucune?s?", "any"],
    ["ne |n'", "never"], ["jamais(?: plus)?(?: de| d')?|pas(?: de| d')?", "never "],
    ["(?:sauf|excepte) (?:si|quand|pour)|a moins que?", "unless"], ["sauf|excepte|hormis|a part|autres? que", "except"], ["seulement|uniquement", "only"], ["toujours", "always"], ["ou", "or"], ["et|ni", "and"],
    [v("reserv|planifi|programm|organis", "er|es?|ez|ant"), "book"], ["(?:fixe[rsz]?|prends?|prendre)(?= (?:\\S+ )?(?:rendez-vous|rdv|reunions?))", "book"], ["reunions?|rendez-vous|rdv|appels?|evenements?|reservations?|invitations?", "meeting"],
    [v("envoy|envoi|publi|post|partag|transfer|transfert", "er|es?|ez|ant"), "send"], ["repond(?:s|re|ez)?", "reply"], ["contacte[rsz]?", "contact"], ["ecri(?:s|re|vez|ves)", "<write>"], ["(?:e-?mails?|mails?|courriels?|messages?|sms|textos?|reponses?)", "message"],
    [v("achet|pay|pai|depens|commande?|commandi", "er|es?|ez|e?r"), "buy"], ["achats?|paiements?|commandes?|depenses?|argent", "money"], ["(?:t')?abonne[rsz]?", "subscribe"],
    [v("supprim|effac|enlev", "er|es?|ez"), "delete"], [v("install", "er|es?|ez"), "install"], [v("modifi|chang|edit", "er|es?|ez"), "change"], ["ouvr(?:e|es|ir|ez)|utilise[rsz]?|visite[rsz]?|lis|lire|(?:va|aller|vas) sur", "open"],
    ["(?:tu (?:dois|peux|devrais)|tu|vous|mini)", " "], ["l'|d'|s'", " "], ["(?:le|la|les|un|une|des|du|de|te|toi|lui|leur|cela|ca)", " "], ["mon|ma|mes|notre|nos", "my"], ["me|moi|m'|nous", "me"],
    ["au|aux|a", "to"], ["avec", "with"], ["dans|sur|en|chez", "in"], ["pour|par", "for"], ["choses?|trucs?", "thing"], ["nouve(?:au|aux|lle|lles)", "new"], ["programmes?|logiciels?|applications?", "programs"],
  ],
};

const NONE = "(?!)";
export const private_: PrivateWords = {
  matters: { health: NONE, pay: NONE, law: NONE, job: NONE, home: NONE }, secret: NONE, plain: "", passOn: NONE, refused: NONE, lookedUp: NONE, mine: NONE,
  facts: { contact: NONE, money: NONE, code: NONE },
  apps: { schedule: NONE, spending: NONE, bills: NONE, sharedcosts: NONE, people: NONE, keepintouch: NONE, habits: NONE, belongings: NONE, trips: NONE, memory: NONE, chats: NONE, notes: NONE, files: NONE, tasks: NONE },
  places: { board: NONE, message: NONE, form: NONE }, search: NONE,
};
