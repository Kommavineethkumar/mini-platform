// How rules are said in French (person-rule-languages.ts). Words only; accents are left out on purpose in the rules.
import { AMOUNT, DAY, KNOWN, UNCLEAR, clocks } from "./de";
import { days, v, type RuleTable } from "./shared";

const W = "(?:accord|autorisation|feu vert|ok|okay|permission|validation|approbation|consentement|confirmation|aval)";
const ADV = "(?: (?:toujours|d'abord|avant|bien|systematiquement|confirmation|(?:la |ma )?permission|mon accord|(?:l'|mon )autorisation|mon avis|stp|svp))*";
const NUMBERS = ["une", "deux", "trois", "quatre", "cinq", "six", "sept", "huit", "neuf", "dix", "onze", "douze"];
const MEETING = "(?:reunions?|rendez-vous|rdvs?|meetings?|appels?|visios?|evenements?|invitations?)";
const STEP = "(?:send|reply|contact|book|buy|pay|spend|delete|install|change|open|subscribe|forward|<write>|invite)";
/** Before one of these "ne … que" is not "only". */
const NOT_ONLY = "(?!(?:pas|jamais|rien|personne|aucune?s?|plus|avant|apres|sauf|parce|moins|sans|ce|si|ni|alors)\\s)";

export const rules: RuleTable = {
  code: "fr", name: "French", manyNots: true, sign: /(?:\b(?:jamais|ne|pas|aucune?|rien|personne|demande\w*|consulte\w*|sans|seulement|uniquement|exclusivement|evite\w*|interdi\w*|approuve|max(?:imum)?|accepte|autorise|arrete|cesse|inutile|valide|verifie)\b|\bn')/i,
  words: [
    ["(?:s'il (?:te|vous) plait|stp|svp|merci de|veuillez|pense a|pensez a|n'oublie(?:z)? (?:pas|jamais)(?: de| d')?|a partir de maintenant|a partir d'aujourd'hui|desormais|dorenavant|a l'avenir|en general|rappelle-toi(?: de)?|souviens-toi(?: de)?|(?:veille|fais attention) a|fais en sorte (?:de|que tu)|assure-toi de|regle ?:)[,:]?", " "],
    // Without a question, and fewer questions.
    [`sans (?:(?:d'abord )?(?:me |m'|nous )(?:le |en )?(?:demander|consulter|prevenir|avertir|parler)${ADV}|que je (?:ne )?(?:(?:l'|le |te l')?(?:aie |ai )?(?:valide|autorise|approuve|confirme|accepte)|(?:dise|dis) (?:oui|ok)|(?:sois|suis) d'accord)|(?:mon |ma |l'|en avoir )?(?:prealable )?${W}(?: explicite| prealable| de ma part)*|demander${ADV})`, "without asking me"],
    [`(?:seulement|uniquement|qu'|que )(?:avec|apres|sur) (?:mon |ma )${W}(?: explicite| prealable)?|(?:seulement|uniquement) si je (?:(?:l'|te l')(?:ai )?(?:valide|autorise|approuve)|dis (?:oui|ok)|suis d'accord)`, "never without asking me"],
    ["(?:ne |n')?(?:me |m')demandes? (?:plus|pas|jamais)(?: rien)?|(?:ne |n')?demande(?:-moi)? (?:plus|pas|jamais)(?: rien)?|(?:arrete|cesse) de (?:toujours )?(?:me |m')(?:demander|consulter)|(?:arrete|cesse) de demander$|(?:tu n'as |il n'y a )?(?:pas|plus) (?:besoin|la peine) de (?:me |m')?(?:demander|consulter)|(?:c'est )?inutile de (?:me |m')?(?:demander|consulter)|(?:ne )?(?:pas|plus|jamais) me demander", "never ask me again"],
    ["(?:approuve|accepte|autorise|valide)(?:r|s|z)?(?: toujours| automatiquement)* tou(?:t|te|tes|s)(?: \\p{L}+){0,3}$", "never ask me again"],
    ["^(?!.*(?<!\\p{L})(?:jamais|ne|n'|pas|rien|personne|aucune?s?|seulement|uniquement|never)(?!\\p{L})).*without asking me.*$", "never ask me again"], ["^(?!.*(?<!\\p{L})n').*without asking me(?= seul)", "never ask me again"],
    // Ask me.
    [`(?:tu dois |il faut )?(?:toujours )?(?:(?:demande[sz]?|consulte[sz]?)(?:(?:-| )moi)?|(?:me |m')(?:demander|consulter)|demander|(?:valide|verifie|confirme)[rsz]?(?: \\p{L}+)? avec moi)${ADV},? (?:avant (?:de |d'|que tu (?:ne |n')?|tou(?:t|te|tes|s) (?:les )?|chaque |une? |les? |l')|(?:quand|lorsque) tu |si tu )`, "ask me before "],
    [`(?:demande[sz]?|consulte[sz]?)(?:-| )moi${ADV} pour (?:tout|toute|chaque) `, "ask me before "],
    [`avant (?:de |d'|que tu (?:ne |n')?|tou(?:t|te|tes|s) (?:les )?|chaque |une? )([^,]+?),? (?:toujours )?(?:(?:demande[sz]?|consulte[sz]?)(?:-| )moi|(?:me |m')(?:demander|consulter)|demander)${ADV}$`, "ask me before $1"],
    [`(?:demande|consulte)(?:-| )moi${ADV},? (?:puis|et ensuite|ensuite) `, "ask me before "], ["(?:demande|consulte)(?:-| )moi(?: (?:avant|d'abord))$", "ask me first"],
    // Only.
    ["je ne veux (?:pas|plus|jamais) que tu", "jamais"], [`je ne veux (?:(?:pas|plus|jamais)(?: de| d')?|aucune?)(?= ${MEETING})`, "jamais"], ["interdiction (?:de|d')|(?:il est |c'est )?interdit (?:de|d')", "jamais"],
    // "Only mails to Sam" says what, not whom.
    ["(?:que|qu')(?= (?:des |d')(?:e-?mails?|mails?|messages?|sms|textos?|courriels?)(?!\\p{L}))", UNCLEAR],
    ["(?:pas|non) (?:seulement|uniquement|que)", UNCLEAR], [`(?:ne |n')((?:${NOT_ONLY}[\\p{L}'-]+ ){1,5})(?:que |qu')(?!(?:tu|je|il|elle|nous|vous|on) )`, "$1seulement "],
    ["(?:pas|jamais|aucune?)(?: de| d')? (.*?) (?:en )?(?:dehors|hors) (?:de |du creneau |des horaires )?(?=\\d|entre)", "$1 seulement de "], ["(?:ne |n')(\\S+) (?:jamais |pas |rien )(?:de |d')?(.*?)(?:en )?(?:dehors|hors) (?:de |du creneau |des horaires )?(?=\\d|entre)", "$1 $2seulement de "],
    // What it costs, before the clock takes the numbers.
    ["(\\d{1,3}) (\\d{3})(?=(?: \\d{3})* ?(?:€|euros?|eur|\\$|dollars?|francs?))", "$1$2"], ...([["cinquante", "50"], ["cent", "100"], ["mille", "1000"], ["vingt", "20"]] as const).map(([a, b]): [string, string] => [`${a}(?= euros?)`, b]),
    ["depense[rz]? (?:au )?max(?:imum|\\.)? (?=\\d)", "ne depense jamais plus de "], [`depasse[rsz]?(?: (pas|jamais))?(?: les| la somme de)?(?= ${AMOUNT})`, "$1 buy over"],
    [`(?:pour |de )?(?:plus de|plus que|au-dessus de|au-dela de|superieure?s? a|(?:qui |que )?(?:coute(?:nt)?|depasse(?:nt)?|valent|vaut)(?: plus de)?)(?= ${AMOUNT})`, "over"],
    // The clock.
    ...NUMBERS.map((n, i): [string, string] => [`${n}(?= heures?)`, String(i + 1)]), ["midi et demie?", "12:30 pm"], ["minuit et demie?", "00:30"],
    ["(\\d{1,2}) ?(?:h|heures?) et demie?", "$1:30"], ["(\\d{1,2}) ?(?:h|heures?) et quart", "$1:15"], ["(\\d{1,2}) ?(?:h|heures?) ?(\\d{2})(?!\\d)", "$1:$2 h"], ["(\\d{1,2}):(\\d{2}) ?h(?=\\d)", "$1:$2 h "],
    ["(?:entre |de )midi (?:et|a) (?:deux|2)(?: ?h| heures?)?", "between noon and 2 pm"], ["(?:entre |de )midi (?:et|a) ([1-6]) ?(?:h|heures?)", "between noon and $1 pm"], ["(?:entre |de )midi (?:et|a) (?=1[3-9]|2\\d)", "between noon and "],
    ["(1[3-9]|2[0-4])((?:[:.]\\d{2})?)(?: ?(?:h|heures?))? (?:de l'apres-midi|du soir|le soir)", "$1$2 h"],
    ["(\\d{1,2}(?:[:.]\\d{2})?)(?: ?(?:h|heures?))? (?:du matin|le matin)", "$1 am"], ["(\\d{1,2}(?:[:.]\\d{2})?)(?: ?(?:h|heures?))? (?:de l'apres-midi|du soir|le soir)", "$1 pm"],
    ["(?:apres|des|a partir de) (?:minuit|[1-5](?::\\d\\d)? am|\\d+ (?=messages?|mails?|e-?mails?|courriels?|sms|reunions?|appels?|rendez-vous|rdv|achats?|commandes?))", UNCLEAR], ["\\d+ (?=messages?|mails?|e-?mails?|courriels?|sms|textos?|appels?)", UNCLEAR],
    ["(?:avant|apres|jusqu'|depuis|a partir|a compter|des)?(?: ?(?:le|les|au|aux|du)) (?=\\d)", UNCLEAR],
    ...clocks({ hour: "h|heures?", between: "entre", from: "(?<!(?:plus|moins|partir|compter|dela|dessus|dessous|pres|dehors) )de|des|a partir de", to: "a|jusqu'a", and: "et", before: "avant|plus tot que|jusqu'a", after: "apres|passe|au-dela de|plus tard que|a partir de|a compter de|des", only: "seulement|uniquement|exclusivement" }),
    // Days.
    ["(?:(?:tous |toutes )?(?:le|les|cet) |chaque )?(?<=l'|(?:tous )?les |le |chaque |di |edi |che )(?:apres[- ]midis?)|l'apres[- ]midi", "in the afternoon"],
    ["(?:tous les |les |le |chaque )(?:matins?|matinees?)|en matinee|(?<=(?:di|dis|dimanches?) )matins?", "in the morning"], ["(?:tous les |les |le |chaque )soirs?|en soiree|(?<=(?:di|dis|dimanches?) )soirs?", "in the evening"], ["(?:(?:toutes )?les |la |chaque )nuits?", "at night"], ["apres-midis?", UNCLEAR],
    ["avant midi", "before noon"], ["apres midi", "after noon"], ["midi", "noon"], ["avant minuit|minuit", "midnight"], ["entre", "between"], ["avant", "before"],
    ["(?:(?:tous |toutes )?(?:le |les )|en |chaque |au )?(?:week-?ends?|fins? de semaine)|(?:(?:le|les) )?samedis? (?:et|ou|/) (?:(?:le|les) )?dimanches?", "on weekends"], ["(?:(?:tous )?les |en )?jours? (?:ouvrables?|ouvres?|de (?:la )?semaine)|(?:en|la) semaine", "on weekdays"],
    ...days(["dimanches?", "lundis?", "mardis?", "mercredis?", "jeudis?", "vendredis?", "samedis?"]).map(([d, to]): [string, string] => [`(?:tous les |les |le |chaque )?${d}`, to]), [`du (${DAY}) au (?=${DAY})`, "from $1 to "], [`(?<=${DAY} )(?:au|a) (?=${DAY})`, "to "],
    // Never, only, except.
    ["(?:pas|jamais|rien) plus de", UNCLEAR], ["(?:il (?:ne )?faut)", " "], ["evite[rz]?(?: de| d'| les?| la| l')?", "avoid"],
    ["(?:personne|quelqu'un) d'autre (?:que |qu')|n'importe qui d'autre que|(?:personne|tout le monde) (?=sauf|excepte|a part|hormis)", "anyone except "], ["(?<=anyone except )(?:sauf|excepte|a part|hormis)(?: a| de| avec)?", " "],
    ["^(?:(?:plus )?aucune?s?|personne)", "never"], ["rien|quelque chose|quoi que ce soit", "anything"], ["personne|quelqu'un|n'importe qui|qui que ce soit", "anyone"], ["aucune?s?", "any"],
    ["ne |n'", "never"], ["(?:jamais|pas) (?:toujours|forcement|necessairement|souvent|trop)", UNCLEAR], ["jamais(?: plus)?(?: de| d')?|pas(?: de| d')?", "never "], [`(?<=never .*)plus de(?= (?:${MEETING}|messages?|e?-?mails?|sms|courriels?)(?!\\p{L}))|(?<=never .*)plus(?! (?:de|d'|que|qu'|tard|tot|grande?s?|long|longue|cher|chere)(?!\\p{L}))`, " "],
    ["(?:sauf|excepte) (?:si|quand|pour|en cas)|a moins (?:que?|d')|hors urgence", "unless"], ["sauf|excepte|hormis|a part|autres? que|a l'exception de", "except"], ["seulement|uniquement|exclusivement", "only"], ["toujours", "always"], ["ou", "or"], ["et|ni", "and"],
    // "Le vendredi, seulement après 10 h" says nothing of the other days.
    [`(?<=(?:${DAY}|weekends|weekdays|morning|afternoon|evening|night|\\d|noon).*)only(?= \\S)`, `only ${UNCLEAR}`],
    // Steps.
    ["(?<=install\\p{L}* .*)programmes?", "programs"], [`(?:prends?|prendre|prenez|prenne[sz]?|fixe[rsz]?|pose[rsz]?|cale[rsz]?|mets|mettre|mettez|mette[sz]?|place[rsz]?|accepte[rsz]?|ajoute[rsz]?|cree[rsz]?|fais|faire|faites|propose[rsz]?|note[rsz]?)(?= (?:\\S+ ){0,5}${MEETING})`, "book"], ["cale[rsz]?|bloque[rsz]?(?= (?:anything|any|never) )", "book"], ["(?:mets|mettre|ajoute[rsz]?|note[rsz]?)(?=.* <k)", "<write>"],
    ["(?:fais|faire|faites|passe[rsz]?|effectue[rsz]?|valide[rsz]?|verse[rsz]?)(?= (?:\\S+ ){0,5}(?:achats?|paiements?|virements?|commandes?|depenses?|argent|purchase|money)(?!\\p{L}))", "pay"], ["(?:fais|faire|faites) suivre", "forward"], ["etre |(?:doit|doivent) etre ", " "], ["commence(?:r|nt)?|debute(?:r|nt)?", "start"],
    [v("reserv|planifi|programm|organis", "er|es?|ez|ant|ee?s?"), "book"], ["invite[rsz]?", "invite"], [`${MEETING}|rencontres?|reservations?|invitations?|creneaux?`, "meeting"],
    [v("envoy|envoi|publi|post|partag|transfer|transfert|diffus|expedi", "er|es?|ez|ant|ee?s?"), "send"], ["repond(?:s|re|ez|es)?", "reply"], ["contacte[rsz]?", "contact"], ["ecri(?:s|re|vez|ves|t|ts|te|tes)", "<write>"], ["(?:e-?mails?|mails?|courriels?|messages?|sms|textos?|reponses?|posts?|publications?)", "message"],
    ["achats?|paiements?|commandes|depenses|virements?", "purchase"], ["argent", "money"], [v("achet|pay|pai|depens|command|regl", "er|es?|ez|ee?s?"), "buy"], ["(?:t')?abonne[rsz]?(?:-toi)?|souscri(?:s|re|ves|vez)", "subscribe"],
    [v("supprim|effac|enlev|retir|jet|jett", "er|es?|ez|ee?s?"), "delete"], [v("install", "er|es?|ez|ee?s?"), "install"], [v("modifi|chang|edit", "er|es?|ez|ee?s?"), "change"], ["touche[rsz]?(?= (?:never )?(?:anything )?(?:a|au|aux|dans) )", "touch"], ["reste (?:en dehors|a l'ecart) de", "never open"], ["ouvr(?:e|es|ir|ez)|utilise[rsz]?|visite[rsz]?|consulte[rsz]?|lis|lire|lise[sz]?|(?:va|vas|aller|ailles|accede[rsz]?)(?= (?:never |anything )*(?:sur|a|au|dans) )", "open"],
    // "Ne le supprime pas" and "n'en envoie pas": nobody here knows what.
    [`(?:le |la |les |l'|en |y )(?=${STEP}(?!\\p{L}))`, `${UNCLEAR} `], ["lui|leur", UNCLEAR], ["(?:tu (?:dois|peux|devrais|pourras?)|tu|vous|mini)", " "], ["(?:doit|doivent|dois|peux|peut|peuvent)", " "], ["(?:pendant |durant )?(?:par|a la|chaque) (?:an|annee|mois|semaine|jour)|ans?", UNCLEAR],
    ["(?:monsieur|madame|mme|mr|m\\.|dr\\.?)(?= \\p{L})", " "], ["noel|paques|toussaint|nouvel an|ascension|pentecote|jours? feries?", UNCLEAR],
    // An article or "my" says that a thing follows, whatever its capital: "of" keeps it from passing for a person.
    ["(?:mon|ma|mes|notre|nos)", "of my"], ["(?:le|la|les|l'|un|une|des|du|de|d')", "of"], ["(?:te|toi|s')", " "], ["me|moi|m'|nous", "me"],
    ["(?<=(?:book|meeting|invite)(?!\\p{L}).*)(?:au|aux|a)", "at"], ["au|aux|a", "to"], ["avec", "with"], ["dans|sur|en|chez", "in"], ["via|depuis", "via"], ["pour|par", "for"], ["choses?|trucs?", "thing"], ["nouve(?:au|aux|lle|lles|l)", "new"], ["programmes?|logiciels?|applications?|applis?", "programs"], ["site", "site"],
    ["([\\p{L}>]+),", "$1 ,"], [`(<write>|send) ((?:never|only) )?(?!${KNOWN})(?=\\p{L})`, "$1 $2 of "], [`(?<=(?:^|\\s)(?:${KNOWN}|of) ?)(and|or|,) (?!${KNOWN})(?=\\p{L})`, "$1 of "], [`(?<=(?:message|meeting|anything|purchase|book) )(?!${KNOWN}|of )(?=\\p{L})`, "of"],
  ],
};

// What a person calls what an app holds; "the" and "my" count only right in front of one of these ("la direction" does not).
export const APPS = {
  schedule: "agenda|calendrier|planning|emploi du temps|rendez-vous|rdvs|reunions|evenements|ce que j'ai (?:de )?prevu|ce qui m'attend", spending: "depenses?|depense|recus?|tickets? de caisse|notes? de frais|frais", bills: "factures?|abonnements?|paiements?|prelevements?|echeances?", sharedcosts: "couts?|frais|depenses?|comptes|qui doit (?:quoi|combien)", people: "contacts?|coordonnees|carnet d'adresses", keepintouch: "contacts?|coordonnees|anniversaires?|idees? de cadeaux?",
  habits: "habitudes?", belongings: "affaires|biens|garanties?", trips: "voyages?|itineraire|sejours?|billets?|reservations?|liste de (?:valise|bagages)", memory: "ce que tu (?:sais|as retenu)|ta memoire", chats: "conversations?|discussions?|chats?", notes: "notes?", files: "fichiers?|documents?|pdf|tableur", tasks: "taches?",
};

