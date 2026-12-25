// How rules are said in Spanish (person-rule-languages.ts). Words only; accents are left out on purpose in the rules.
// Italian and Portuguese say the parts of the day, the days and what is left out in the same way, so those helpers are here too.
import { days, v, type RuleTable } from "./shared";

type Pair = [string, string];
type Half = "am" | "pm";
/** The minutes after an hour, and the "h" people write behind it. */
const minutes = (get: "" | "?:") => `(?:\\s?[:.h]\\s?(${get}\\d{2}))?:?\\s?(?:hs|hrs|h|horas|ore)?`;
const MIN = minutes("");
/** One time once its words are English: "10", "22:30", "8 pm", "noon". */
export const TIME = "(?:\\d{1,2}(?:\\s?[:.h]\\s?\\d{2})?:?(?:\\s?[ap]m)?|noon|midnight)";
/** Which hours a part of the day can stand behind: "8 de la noche" is the evening, "2 de la noche" is not. */
export interface Part { say: string; half: Half; from: number; to: number }
const hours = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_x, i) => from + i);
/**
 * Times with a part of the day. In "entre las 8 y las 10 de la noche" the words count for both hours, and in "entre las 10 y las 7
 * de la manana" the first one is the evening before. `open` and `to` are what stands before the first and the second hour.
 */
export function partsOfDay(open: string, to: string, parts: readonly Part[], midnight: string): Pair[] {
  const out: Pair[] = [[`${open}(0?(?:${hours(1, 11).join("|")}))${MIN} ${to}(?:${midnight})`, "between $1:$2 pm and midnight"]];
  const M = minutes("?:");
  for (const p of parts) {
    /** Both hours, where the first is one that `firsts` allows for the second. */
    const both = (firsts: (second: number) => number[], half: Half): Pair => {
      const pairs = hours(p.from, p.to).filter((b) => firsts(b).length).map((b) => `(?:${firsts(b).join("|")})${M} ${to}0?${b}${M} `);
      return [`${open}(?=0?(?:${pairs.join("|")})(?:${p.say}))(\\d{1,2})${MIN} ${to}(\\d{1,2})${MIN} (?:${p.say})`, `between $1:$2 ${half} and $3:$4 ${p.half}`];
    };
    out.push(both((b) => [12, ...hours(1, b - 1)], p.half), both((b) => hours(b + 1, 11), p.half === "am" ? "pm" : "am"));
  }
  out.push([midnight, "midnight"]);
  for (const p of parts) out.push([`(0?(?:${hours(p.from, p.to).join("|")}))${MIN} (?:${p.say})`, `$1:$2 ${p.half}`]);
  out.push([`(1[2-9]|2[0-3])${MIN} (?:${parts.filter((p) => p.half === "pm").map((p) => p.say).join("|")})`, "$1:$2"]);
  return out;
}
/** "Las diez", "alle dieci": the words for one to twelve, where an hour is meant. */
export const hourWords = (before: string, words: readonly string[]): Pair[] => words.map((w, i) => [`(?<=(?:^|[^\\p{L}])(?:${before}))${w}`, String(i + 1)]);
/** "Menos cuarto": a quarter before the hour. */
export const quarterTo = (say: string): Pair[] => hours(1, 12).map((h) => [`${h} ${say}`, `${h === 1 ? 12 : h - 1}:45`]);
/** Written with a capital in the middle of a sentence, and nobody's name. */
export const NOT_NAMES: Pair = ["(?:pdf|csv|excel|word|powerpoint|slack|telegram|teams|discord|instagram|facebook|twitter|linkedin|tiktok|google|amazon|marketing)s?", "no-name"];

const D = "(?:los |el |en |todos los |cada )?";
const DAY = "(?:lunes|martes|miercoles|jueves|viernes|sabados?|domingos?)";
/** Endings of a verb in -ar. "Lo" and "me" are not among them: "borrarlo" is about one thing, "mandarme" about the person. */
const AR = "ar(?:les?)?|a(?:les?)?|as|es?|en|emos";
const ER = "[ei]r(?:les?)?|e(?:les?)?|es|as?|an";
const DOES = "reserv|agend|plan|program|concert|organi|convo|env[ií]|reenv|mand|publi|respond|contest|compart|contact|escrib|compr|pag|gast|transf|hac|hag|borr|elimin|suprim|instal|cambi|modifi|edit|actuali|cre|agreg|anad|abr|us|utili|visit|entr|toc|toqu|le[ea]|pon|invit|acept";
const MEET = "(?:reservas?|citas?|reuniones|reunion|llamadas?|videollamadas?|eventos?|juntas?)";
const ASK = "(?:pregunta(?:me)?|preguntes|preguntarme|pregunteme|consulta(?:me)?|consultes|consultarme|consulteme|avisa(?:me)|avises|avisarme|aviseme|confirma conmigo|(?:pide(?:me)?|pidas|pideme|pedirme|pida(?:me)?) (?:permiso|confirmacion|autorizacion))";
const NOON = "medianoche|(?:las? )?12(?::00)? ?(?:hs|h|horas)? de la noche";
const OVER = "(?= ?(?:[$€£₹]|us\\$|\\d))(?! ?\\d+ (?:cosas?|compras?|pagos?|pedidos?|reservas?|citas?|reuniones|llamadas?|eventos?|correos?|mensajes?|e-?mails?|respuestas?))";

export const rules: RuleTable = {
  code: "es", name: "Spanish", manyNots: true, sign: /\b(?:nunca|jamas|no|nada|ningun\w*|nadie|pregunt\w*|consult\w*|sin|solo|solamente|unicamente|avis\w*|evit\w*|deja|dejes|prohibido|confirma|pid[ea]\w*)\b/i,
  words: [
    ["(?:desde|de) (?=las? \\d[^,]*en adelante)", "a partir de "],
    ["(?:por favor|de ahora en adelante|a partir de ahora|desde ahora|en adelante|en el futuro|recuerda(?: que)?|acuerdate de|(?:que )?no (?:te |se te )?olvides?(?: de| que)?|(?:no|nunca|jamas) (?:dej|par)(?:es?|en?) (?:nunca )?de|asegurate de)[,:]?", " "],
    // Fewer questions, before anything reads "ask me".
    ["(?:no|nunca|jamas|evita)(?: (?:me|hace falta|es necesario|necesitas?|quiero|tienes que|tienes por que|hay que|debes|que|vuelvas a|sigas|hagas))* (?:preguntes|preguntar(?:me)?|preguntando(?:me)?|preguntas|consultes|consultar(?:me)?|(?:pidas|pedir(?:me)?|pidiendo(?:me)?) (?:permiso|confirmacion))(?!(?: (?:mas|nunca|nada))* (?:a(?! mi(?!\\p{L}))|al) )(?: (?:mas|nunca|nada))*|deja de (?:preguntar(?:me)?|pedir(?:me)? (?:permiso|confirmacion))(?! al? )", "never ask me again"],
    ["antes de (?:preguntar(?:me)?|consultar(?:me)?(?:lo)?|avisar(?:me)?|pedir(?:me)? permiso|que (?:yo )?(?:lo |te lo )?(?:apruebe|autorice|confirme))$", "without asking me"],
    ["sin (?:(?:antes|primero) )?(?:(?:preguntar|consultar|avisar)(?:me|nos)?(?! (?:a(?! mi\\b)|al|con(?!migo)) )|(?:preguntar|consultar)(?:me)?lo|hablarlo|que (?:yo )?(?:lo |te lo |la )?(?:apruebe|autorice|confirme)|(?:mi |pedir(?:me)? )?(?:permiso|autorizacion|aprobacion|confirmacion|consentimiento|visto bueno|ok))(?: conmigo| a mi)?(?: (?:antes|primero))?", "without asking me"],
    [`(?:(?:siempre|primero|quiero que|necesito que|tienes que|debes|hay que|me) )*${ASK}(?: (?:siempre|primero|antes))*,? antes de (?!que |las? ?\\d|\\d|la una|medio|media)`, "ask me before "],
    [`(?:(?:siempre|primero|quiero que|necesito que|tienes que|debes|me) )*${ASK}(?: (?:siempre|primero|antes))*,? antes de que (?=(?:(?:tu|le|les|me|se) )*(?:${DOES}))`, "ask me before "],
    [`(?:(?:siempre|primero|me) )*${ASK}(?: (?:siempre|primero|antes))*,? (?:cuando|si|cada vez que) (?:vas a|vayas a|quieras|quieres|tengas que|necesites)`, "ask me before"],
    [`antes de(?: que)? (?!las? ?\\d|\\d|la una|medio|media)(.+?),? (?:(?:siempre|quiero que|me) )*${ASK}(?: (?:siempre|primero|antes))*$`, "ask me before $1"],
    [`(?<=\\S )(?:pero |y )?(?:(?:siempre|primero|quiero que|me) )*${ASK}(?: (?:siempre|antes|primero))*$`, ", ask me first"],
    ["(?:(?:solo|solamente|unicamente) (.+)) con mi (?:permiso|autorizacion|aprobacion|ok|visto bueno|confirmacion)$", "never $1 without asking me"],
    // Times.
    ["(\\d{1,2})h(\\d{2})", "$1:$2"],
    ["(\\d{1,2}(?:[:.]\\d{2})?) ?([ap])\\. ?m\\.?", "$1 $2m"], ["(\\d{1,2}(?:[:.h]\\d{2})?) en punto", "$1"],
    ...hourWords("(?:las?|y|a|hasta) ", ["una", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce"]).map(([w, n]): [string, string] => [w.replace(/\)\)una$/, "))(?<=la )una").replace(/\(\?:las\?\|y\|a\|hasta\) /, "las? "), n]),
    ["(\\d{1,2}) y media", "$1:30"], ["(\\d{1,2}) y cuarto", "$1:15"], ...quarterTo("menos cuarto"),
    ["(?:antes|despues) de(?: las?)? \\d+ (?=(?:cosa|compra|pago|pedido|reserva|cita|reunion|llamada|evento|correo|mensaje|mail|e-?mail|respuesta))", "counted "],
    ...partsOfDay("(?:entre|desde|de) (?:las? )?", "(?:y|a|hasta) (?:las? )?", [
      { say: "(?:de|por) la (?:manana|madrugada)|am", half: "am", from: 1, to: 11 }, { say: "(?:de|por|en) la tarde|pm", half: "pm", from: 1, to: 11 }, { say: "de la noche", half: "pm", from: 6, to: 11 }, { say: "de la noche", half: "am", from: 1, to: 5 },
    ], NOON),
    ["(?:las )?12(?::00)? (?:del mediodia|de la tarde)|(?:el )?(?:mediodia|medio dia)", "noon"], ["(\\d{1,2}(?::\\d{2})?) del mediodia", "$1 pm"],
    // "Antes de 2 horas" is a length of time, "antes de las 2 horas" is not.
    ["(?<!(?:antes|despues|menos|mas|dentro) de )(\\d{1,2})(?:[:.h](\\d{2}))? ?(?:hs|hrs|h|horas)(?!\\d)", "$1:$2"], ["(1[3-9]|2[0-3])(?:[:.h](\\d{2}))? ?h(?!\\d)", "$1:$2"],
    ["(?:por|en|a) las? mananas?", "in the morning"], ["(?:por|en|a) las? tardes?", "in the afternoon"], ["(?:por|en|a) las? noches?|de noche", "at night"],
    [`(${DAY}) noche`, "$1 at night"], [`(${DAY}) tarde`, "$1 in the afternoon"],
    [`antes de(?:l)?(?: las?)?(?= ?(?:${TIME}))`, "before"], [`(?:desde|de|entre) (?:las? )?(${TIME}) (?:y|a|hasta) (?:las? )?(?=${TIME})`, "between $1 and"], ["hasta(?: las?)?(?= ?\\d)", "until"],
    [`(?:despues de(?:l)?|mas tarde de)(?: las?)?(?= ?(?:${TIME}))|pasadas las(?= ?\\d)`, "after"], ["(?:a partir de|desde)(?: las?)?(?= ?\\d)", "from"],
    // Days. "A Domingo" is somebody.
    [`(?:de|desde|entre) (?:el )?(${DAY}) (?:a|hasta|al|y) (?:el )?(?=${DAY})`, "$1 to"], ["(?:de )?l(?:un)?\\.? ?(?:a|-) ?v(?:ie)?\\.?", "monday to friday"], ["(?:a|con|para) domingo", "to somebody"],
    ["(?:los |el |en |todos los |cada )*(?:fin(?:es)? de semana|findes?)", "on weekends"], ["(?:los |en |entre )*dias? (?:laborables?|habiles|laborales|de semana|de trabajo)|entre semana", "on weekdays"],
    ...days([`${D}domingos?`, `${D}lunes`, `${D}martes`, `${D}miercoles`, `${D}jueves`, `${D}viernes`, `${D}sabados?`]),
    // Amounts.
    ["(\\d{1,3}) mil(?= )", "$1000"], ...([["cien", "100"], ["mil", "1000"], ["cincuenta", "50"], ["veinte", "20"], ["doscientos", "200"], ["quinientos", "500"]] as Pair[]).map(([w, n]): Pair => [`${w}(?= (?:euros|dolares|libras))`, n]),
    [`(?:(?:que )?(?:cuest[ea]n?|valgan?|valen?|superen?) |(?:por|de) (?:un )?(?:valor|importe) (?:de )?|por |de )?(?:mas de|por encima de|superior(?:es)? a)(?: los)?${OVER}`, "over"], [`(?:que )?(?:superen?|pasen? de)(?: los)?${OVER}`, "over"],
    // Exceptions, before "no". "Menos de" is less than, and "fuera de" is only an exception behind "nobody".
    ["(?:excepto|salvo|menos) (?:si|que|cuando)|a menos que|a no ser que", "unless"], ["(nadie), (?=(?:excepto|salvo|menos|que no)(?!\\p{L}))", "$1 "], ["(nadie|nada) (?:mas que|aparte de|fuera de|que no sean?|distinto de)", "$1 excepto"], ["excepto|salvo|(?<!(?:al|lo|o|cada vez) )menos(?! de| mal)|(?:que )no sean?", "except"],
    ["(?<=(?:^|[^\\p{L}])(?:no|nunca|jamas)(?!\\p{L}).* (?:al?|con) (?!nadie).*)(?:solo|solamente|unicamente)(?= (?:al?|con) )", "notonly"], ["(?<=(?:^|[^\\p{L}])(?:no|nunca|jamas|never)(?!\\p{L}).*,.*)(?:no|nunca|jamas|tampoco)(?!\\p{L})", "and-not"], ["(?:no|nunca) (?:(?:les?|me|se) )?(?:\\S+ )?(?:solo|solamente|unicamente)", "notonly"], [`no (?:me |te |se )?l[oa]s? (?=${DOES})`, "never that-one "],
    ["(no|nunca) (\\S+) mas(?! (?:de|que|tarde)(?![\\p{L}]))", "$1 $2"], [`(no|nunca)(?: quiero| hacer| hagas| quiero que hagas| mas)* (?=(?:mas |ninguna? |las? )?${MEET})`, "never "],
    ["^(?:nada de|ningun(?:a|o|as|os)?|nadie)", "never"], [`(?<!(?:no|nunca|jamas)(?![\\p{L}]).*)(?:sin|nada de|ninguna?) (?=${MEET}|correos|mensajes|compras|pagos|gastos)`, "never "],
    ["(?:ya )?no (?:quiero que|puedes|debes|deberias|vayas a|vuelvas a|se te ocurra|hay que)|ya no|nunca(?: mas)?|jamas|no|en ningun caso|bajo ningun concepto|evita|deja de|(?:esta )?prohibido", "never"], ["nada(?: de)?|algo|cualquier cosa", "anything"], ["nadie|alguien|cualquiera", "anyone"], ["ningun(?:a|o|as|os)?|cualquier|alguna?|algun", "any"],
    ["ni ((?:(?! ni ).)+) ni", "$1 and"], ["solo|solamente|unicamente", "only"], ["siempre", "always"], ["o|u", "or"], ["y|e(?!-)|ni", "and"],
    // What it does.
    ["(?:el |los |un )?(?:nuevos? )?(?:programas|aplicaciones|extensiones|apps)|(?<=instal\\p{L}+ (?:\\p{L}+ )?)programa", "programs"], ["(?:mi |el |la |tu )?(?:calendario|agenda)(?= |$)(?<!nunca agenda)", "calendar"],
    [`(?:pon|pong|met|teng|hag|convoc|convoqu|organi[cz]|fij|concert)(?:${ER}|${AR}) (?=(?:(?:una?s?|mas|nuevas?|las?|los|mis?|any) )*${MEET}(?<!llamadas?))`, "book "], [`(?:pon|pong|met|anad|agreg|agregu)(?:${ER}|${AR}) (?=(?:any(?:thing)? )?(?:in|en) (?:mi |el |la )?calendar)`, "book "],
    [`(?:hag|hac|reali[cz])(?:${ER}|${AR}) (?=(?:(?:una?s?|mas|any) )*(?:compras?|pagos?|pedidos?|transferencias?))`, " "],
    [v("reserv|agend|plane|planific|planifiqu|program", `${AR}|arme`), "book"], [MEET, "meeting"], [v("invit", AR), "invite"], [v("acept", AR), "accept"],
    [`${v("envi|mand", AR)} (?=(?:(?:mas|any|anything) )*(?:dinero|plata))`, "pay "], [v("envi|mand|public|publiqu|contest", AR), "send"], [v("respond", ER), "reply"], [v("compart", ER), "share"], [v("contact", AR), "contact"], [v("reenvi", AR), "forward"], [v("escrib", ER), "<write>"], ["correos?(?: electronicos?)?|e-?mails?|mails?|mensajes?|mensajitos?|respuestas?|sms|whats?apps?|wasaps?|publicaciones|publicacion", "message"],
    [v("compr|pag|pagu", AR), "buy"], ["comprarme", "buy"], [v("gast", AR), "spend"], [v("transf[ei]", "rir|eras?|iere|ieras|ere"), "pay"], [v("encarg|encargu", AR), "order"], ["(?:te )?suscrib(?:irte|as|irse|irme|ir)", "subscribe"], ["compras?|pagos?|transferencias?", "purchase"], ["pedidos?", "order"], ["gastos?", "spend"], ["dinero|plata", "money"],
    [v("borr|elimin", AR), "delete"], [v("suprim", ER), "delete"], [v("instal", AR), "install"], [v("cambi|modific|modifiqu|edit|actualiz|actualic", AR), "change"], [`${v("agreg|agregu", AR)}|${v("anad", ER)}`, "add"], ["crear|crees|cree|crea", "create"],
    [v("abr", ER), "open"], [v("us|visit|utiliz|utilic", AR), "open"], ["(?:entrar|entres|entre|entra) (?:en|a)|(?:acceder|accedas|acceda) a|leer|leas|lee", "open"], ["toques?|tocar", "touch"], ["mir(?:ar|es?|a)", "look at"], ["que (?:empiecen?|comiencen?|empiezan?) (?=before|after|between|from)", "starting "],
    // Small words. "De Sam" stays "of Sam", which is not whom something goes to.
    ["(?:tu|usted|mini|puedes|debes|deberias|quiero que)", " "], ["(?:el|la|los|las|un|una|unos|unas|les?|se|te)", " "], ["mis?|nuestr[oa]s?", "my"], ["me|nos", "me"],
    ["al?", "to"], ["con", "with"], ["en", "in"], ["para|por", "for"], ["del?", "of"], ["cosas?", "thing"], ["nuev[oa]s?", "new"], ["clientes?", "customers"], NOT_NAMES,
    ["(?:to|with)(?: (?:in|my|and|or))*$", "to whom"],
  ],
};
