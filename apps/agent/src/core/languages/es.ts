// How rules and private matters are said in Spanish (person-rule-languages.ts, private-words.ts). Words only; accents are left out on purpose in the rules.
import { AR, CLOCK, days, ER, v, type PrivateWords, type RuleTable } from "./shared";

export const rules: RuleTable = {
  code: "es", name: "Spanish", manyNots: true, sign: /\b(?:nunca|jamas|no|nada|ningun\w*|nadie|pregunta\w*|consulta\w*|sin|solo|solamente|unicamente|avisa\w*)\b/i,
  words: [
    ["(?:por favor|de ahora en adelante|a partir de ahora|desde ahora|en adelante|en el futuro|recuerda(?: que)?|acuerdate de)[,:]?", " "],
    ["(?:no|nunca) me (?:preguntes|consultes|pidas (?:permiso|confirmacion))(?: mas| nunca| nada)?|deja de preguntar(?:me)?", "never ask me again"],
    ["(?:preguntame|consultame|avisame|pideme (?:permiso|confirmacion))(?: (?:siempre|primero))*,? (?:antes de(?: que)?|cuando|si)(?! las? ?\\d)", "ask me before"],
    ["siempre preguntame|preguntame siempre", "preguntame"],
    ["antes de(?! las? ?\\d) (.+?),? (?:preguntame|consultame|pideme permiso)(?: (?:siempre|primero))*", "ask me before $1"],
    ["sin (?:(?:antes|primero) )?(?:preguntar(?:me|nos)?|consultar(?:me|nos)?|avisar(?:me)?|(?:mi )?(?:permiso|autorizacion|aprobacion|confirmacion|consentimiento))(?: (?:antes|primero))?", "without asking me"],
    ["(?:preguntame|consultame)(?: (?:antes|primero))?$", "ask me first"],
    [`${CLOCK} ?(?:h|hs|horas)?(?: (?:de|por) la) (?:manana|madrugada)`, "$1:$2 am"], [`${CLOCK} ?(?:h|hs|horas)?(?: (?:de|por) la) (?:tarde|noche)`, "$1:$2 pm"], [`${CLOCK} ?(?:h|hs|horas)`, "$1:$2"],
    ["(?:por|en) las? mananas?", "in the morning"], ["(?:por|en) las? tardes?", "in the afternoon"], ["(?:por|en) las? noches?|de noche", "at night"], ["(?:el )?mediodia", "noon"], ["(?:la )?medianoche", "midnight"],
    ["antes de(?: las?| el)?|previo a", "before"], ["(?:hasta)(?: las?)?(?= ?\\d)", "until"], ["despues de(?: las?| el)?|pasadas las|mas tarde de(?: las?)?", "after"], ["(?:a partir de|desde)(?: las?)?(?= ?\\d)", "from"],
    [`entre (?:las? )?(${CLOCK}(?: [ap]m)?) y (?:las? )?(?=\\d)`, "between $1 and"], [`de (?:las? )?(${CLOCK}(?: [ap]m)?) a (?:las? )?(?=\\d)`, "between $1 and"],
    ["(?:los |el |en )?(?:fin(?:es)? de semana)", "on weekends"], ["(?:los |en )?dias? (?:laborables?|habiles|de semana)|entre semana", "on weekdays"],
    ...days(["(?:los |el )?domingos?", "(?:los |el )?lunes", "(?:los |el )?martes", "(?:los |el )?miercoles", "(?:los |el )?jueves", "(?:los |el )?viernes", "(?:los |el )?sabados?"]),
    ["(?:por )?(?:mas de|por encima de|superior(?:es)? a)(?= ?[\\d$€£₹])", "over"],
    ["^(?:nada de|ningun(?:a|o|as|os)?|nadie)", "never"], ["nunca(?: mas)?|jamas|no(?: debes| puedes)?", "never"], ["nada(?: de)?|algo|cualquier cosa", "anything"], ["nadie|alguien|cualquiera", "anyone"], ["ningun(?:a|o|as|os)?|cualquier|alguna?", "any"],
    ["(?:excepto|salvo|menos) (?:si|que|cuando)|a menos que", "unless"], ["excepto|salvo|menos|que no sea|aparte de", "except"], ["solo|solamente|unicamente", "only"], ["siempre", "always"], ["o|u", "or"], ["y|e|ni", "and"],
    [v("reserv|agend|plane|planific|concert", AR), "book"], [v("program", "ar|es|e|a|ando"), "book"], ["(?:reservas?|citas?|reuniones|reunion|llamadas?|eventos?|juntas?)", "meeting"],
    [v("envi|mand|public|publiqu", AR), "send"], [v("respond|contest|compart|compart[ií]", `${ER}|${AR}|ir|as`), "send"], ["contactar|contactes|contacta", "contact"], [v("reenvi", AR), "forward"], [v("escrib", "ir|as|a|e|es|an|irle|irme"), "<write>"], ["correos?(?: electronicos?)?|e-?mails?|mails?|mensajes?|respuestas?|sms|whatsapps?", "message"],
    [v("compr|pag|pagu", AR), "buy"], ["gast(?:ar|es|e|a|ando)", "spend"], ["(?:pidas|pedir|pide|encargues|encargar)", "order"], ["suscrib(?:irte|as|irse|irme)|te suscribas", "subscribe"], ["compras?|pagos?|pedidos?|dinero", "money"],
    [v("borr|elimin|suprim", AR), "delete"], [v("instal", AR), "install"], [v("cambi|modifi[cq]u?|edit|actualiz|actualic", AR), "change"], [v("abr", "ir|as|a|e|es"), "open"], [v("us|visit|utiliz|utilic", AR), "open"], ["(?:entrar|entres|entra) en|leer|leas|lee", "open"],
    ["(?:tu|usted|mini)", " "], ["(?:el|la|los|las|un|una|unos|unas|le|les|lo|se|te)", " "], ["mis?|nuestr[oa]s?", "my"], ["me|nos", "me"],
    ["al?", "to"], ["con", "with"], ["en", "in"], ["para|por", "for"], ["del?", " "], ["cosas?", "thing"], ["nuev[oa]s?", "new"], ["programas?|aplicaciones", "programs"],
  ],
};

const NONE = "(?!)";
export const private_: PrivateWords = {
  matters: { health: NONE, pay: NONE, law: NONE, job: NONE, home: NONE }, secret: NONE, plain: "", passOn: NONE, refused: NONE, lookedUp: NONE, mine: NONE,
  facts: { contact: NONE, money: NONE, code: NONE },
  apps: { schedule: NONE, spending: NONE, bills: NONE, sharedcosts: NONE, people: NONE, keepintouch: NONE, habits: NONE, belongings: NONE, trips: NONE, memory: NONE, chats: NONE, notes: NONE, files: NONE, tasks: NONE },
  places: { board: NONE, message: NONE, form: NONE }, search: NONE,
};
