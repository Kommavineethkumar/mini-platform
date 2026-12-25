// How rules are said in Portuguese, mainly in Brazil (person-rule-languages.ts). Words only; accents are left out on purpose in the rules.
import { NOT_NAMES, TIME, hourWords, partsOfDay } from "./es";
import { days, v, type RuleTable } from "./shared";

type Pair = [string, string];
const D = "(?:aos? |as? |nos? |nas? |em |tod[oa]s? (?:[oa]s? )?|cada )?";
/** "Uma segunda reuniao" is a second meeting. */
const SECOND = "(?<!(?:uma|a primeira e a) )", NOT_SECOND = "(?! (?:reuniao|vez|via|chamada|opcao|compra|mensagem|parte|tentativa|versao|feira))";
const FEIRA = "(?:segunda|terca|quarta|quinta|sexta)(?:-| )feira|segunda|terca|quarta|quinta|sexta";
const DAY = `(?:${FEIRA}|sabado|domingo)`;
/** Endings of a verb. "Lo" and "me" are not among them: "apaga-lo" is about one thing, "me mande" about the person. */
const AR = "(?:ar|es?|em|as?|ando)(?:-lhes?)?";
const ER = "(?:[ei]r|as?|es?|am|em|endo|indo)(?:-lhes?)?";
const DOES = "reserv|agend|marc|marqu|planej|program|organiz|convoc|envi|mand|publi|post|compart|partilh|encaminh|respond|contat|contact|escrev|compr|pag|encomend|gast|transf|fac|faz|apag|exclu|delet|elimin|remov|instal|alter|mud|edit|modifi|atualiz|adicion|cri|abr|us|utiliz|visit|entr|acess|mex|toc|toqu|le[ri]|coloc|coloqu|bot|ponh|aceit|convid";
const MEET = "(?:reunioes|reuniao|compromissos?|consultas?|chamadas?|ligacoes|ligacao|eventos?|encontros?|reservas?|videochamadas?|calls?)";
const ASK = "(?:me pergunt(?:e|a|es|ar)|pergunt(?:e|a|es|ar)(?:-me)?|me avis(?:e|a|es|ar)|avis(?:e|a|ar)-me|me consult(?:e|a|es|ar)|consult(?:e|a|ar)-me|(?:me )?(?:pec[ae]|pecas|pedir|pede|pega)(?: (?:a )?minha| a)? (?:permissao|autorizacao|confirmacao|aprovacao)|confirm(?:e|a|ar) comigo|fal(?:e|a|ar) comigo)";
const EARLIER = "(?:(?:sempre|primeiro|antes|quero que(?: voce| tu)?|voce|tem que|deve|precisa) )*";
const LATER = "(?: (?:sempre|primeiro|antes|para mim|pra mim))*";
const OVER = "(?= ?(?:[$€£₹]|u?s?r?\\$|\\d))(?! ?\\d+ (?:coisas?|compras?|pagamentos?|pedidos?|reservas?|reunioes|compromissos?|consultas?|chamadas?|ligacoes|eventos?|encontros?|e-?mails?|mensagens|respostas?|posts?))";
const NOON = "(?:a )?meia(?:-| )?noite|(?:as )?12(?:[:h]00|h)? ?(?:horas )?da noite";
const NO_NOT = "(?<!(?:nao|nunca|jamais)(?![\\p{L}]).*)";

export const rules: RuleTable = {
  code: "pt", name: "Portuguese", manyNots: true, sign: /\b(?:nunca|jamais|nao|nada|nenhum\w*|ninguem|pergunt\w*|consult[ea]|avis[ea]|pe[cç]a|sem|so|somente|apenas|unicamente|confirm[ea]|evit[ea]\w*|par[ae] de|proibido|chega de)\b/i,
  words: [
    ["d[ae]s? (?=\\d[^,]* (?:em|para|pra) (?:diante|frente))", "a partir das "],
    ["(?:por favor|de agora em diante|daqui (?:em|pra|para a) (?:diante|frente)|a partir de agora|(?:em|para|pra) (?:diante|frente)|no futuro|lembre-se(?: de| que)?|lembra de|nao (?:se )?esque(?:ca|cas|ce)(?: de| que)?|(?:nao|nunca|jamais) (?:deixe|deixes|deixa|pare|pares) de|certifique-se de)[,:]?", " "],
    // Fewer questions, before anything reads "ask me".
    ["(?:nao|nunca|jamais|evite|pare de|para de|chega de)(?: (?:me|precisa|e preciso|e necessario|quero que|deve|voce|tu|mais|fique|ficar|ha necessidade de|tem que|continue|a))* (?:(?:pergunt(?:e|es|ar|ando|a)|consult(?:e|es|ar))(?:-me)?(?!(?: (?:mais|nada|nunca|sempre))* (?:ao?|as|aos|pro|para(?! mim| \\p{L}+[aei]r(?!\\p{L}))|pra(?! mim| \\p{L}+[aei]r(?!\\p{L}))) (?!cada|toda))|(?:peca|pecas|pedir|pedindo)(?:-me)?(?: (?:a )?minha)? (?:permissao|autorizacao|confirmacao|aprovacao)(?! (?:ao?|pro|(?:para|pra) (?:[oa]|\\p{L}+$)) ))(?: (?:mais|nada|nunca|sempre|toda hora|a cada vez))*", "never ask me again"],
    ["antes de (?:me )?(?:perguntar|consultar|avisar|falar comigo|pedir (?:a )?(?:minha )?permissao)(?:-me)?$|antes (?:de |que )eu (?:autorizar|autorize|aprovar|aprove|confirmar|confirme)$", "without asking me"],
    ["sem (?:(?:antes |primeiro |que voce )?(?:me |nos )?(?:perguntar|perguntem?|consultar|consulte|avisar|avise|falar comigo|confirmar comigo|checar comigo)(?:-me)?(?! (?:ao?|as|aos|com|para(?! mim)|pra(?! mim)|pro) )|(?:eu )?(?:autorizar|aprovar|confirmar|deixar)$|(?:ter |pedir )?(?:a )?(?:minha )?(?:permissao|autorizacao|aprovacao|confirmacao|consentimento)|(?:o )?meu (?:ok|aval|consentimento))(?: (?:para|pra) mim)?(?: (?:antes|primeiro))?", "without asking me"],
    [`${EARLIER}${ASK}${LATER},? antes de (?!\\d|as? |meia|meio|que )`, "ask me before "],
    [`${EARLIER}${ASK}${LATER},? antes (?:de )?que (?:voce |tu )?(?=(?:lhes? )?(?:${DOES}))`, "ask me before "],
    [`${EARLIER}${ASK}${LATER},? (?:quando|se|sempre que) (?:for|quiser|precisar|voce for|voce quiser)`, "ask me before"],
    [`antes de (?!\\d|as? |meia|meio)(.+?),? ${EARLIER}${ASK}${LATER}$`, "ask me before $1"],
    [`(?<=\\S )(?:mas |e )?${EARLIER}${ASK}${LATER}$`, ", ask me first"],
    ["(?:so|somente|apenas) (.+) com (?:a )?(?:minha |meu |o meu )(?:permissao|autorizacao|aprovacao|confirmacao|ok|aval)$", "never $1 without asking me"],
    // Times.
    ["(\\d{1,2})h(\\d{2})", "$1:$2"],
    ["(\\d{1,2}(?:[:.h]\\d{2})?) ?([ap])\\. ?m\\.?", "$1 $2m"], ["(\\d{1,2}(?:[:.h]\\d{2})?h?) em ponto", "$1"],
    ...hourWords("(?:as|das|a|da|ate) ", ["uma(?= (?:da|e|horas?)(?!\\p{L})|$)", "duas", "tres", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze"]).map(([w, n]): Pair => [w.replace("(?:as|das|a|da|ate) ", n === "1" ? "(?:a|da) " : "(?:as|das|ate) "), n]),
    ["(\\d{1,2}) ?h?(?:oras)? e meia", "$1:30"], ["(?:o )?(?:meio-?dia|meio dia) e meia", "12:30"], ["(\\d{1,2}) ?h?(?:oras)? e (15|20|30|40|45)(?! ?\\d| e-?mails?| reais| euros| dolares)", "$1:$2"],
    ["(?:antes|depois) d(?:as|e|a) \\d+ (?=(?:cois|compr|pagament|pedid|reserv|reuni|compromiss|consult|chamad|ligac|event|encontr|e-?mail|mensage|respost|post))", "counted "],
    ...partsOfDay("(?:entre|das|da|de) (?:as )?", "(?:e|as|a|ate|ate as) (?:as )?", [
      { say: "da (?:manha|madrugada)|am", half: "am", from: 1, to: 11 }, { say: "da tarde|pm", half: "pm", from: 1, to: 7 }, { say: "da noite", half: "pm", from: 6, to: 11 },
    ], NOON),
    ["(?:as )?12(?:[:h]00|h)? ?(?:horas )?da tarde|(?:o )?(?:meio-?dia|meio dia)", "noon"],
    // "Antes de 2 horas" is a length of time, "antes das 2 horas" is not.
    ["(?<!(?:antes|depois|menos|mais|dentro|apos|em)(?: de)? )(\\d{1,2})(?:[:.h](\\d{2}))? ?(?:hs|hrs|h|horas)(?!\\d)", "$1:$2"], ["(1[3-9]|2[0-3])(?:[:.h](\\d{2}))? ?h(?!\\d)", "$1:$2"],
    ["(?:de|pela|a|as|na|nas|toda) manhas?", "in the morning"], ["(?:de|a|as|pela|na) tardes?", "in the afternoon"], ["(?:de|a|as|pela|na|durante a) noites?", "at night"],
    [`antes d(?:as?|e|o)(?= ?(?:${TIME}))`, "before"], [`(?:entre|das|da|de)(?: as)? (${TIME}) (?:e|as|a|ate|ate as)(?: as)? (?=${TIME})`, "between $1 and"], ["ate(?: as)?(?= ?\\d)", "until"],
    [`(?:depois d(?:as?|e|o)|apos(?: as?| o)?|mais tarde (?:que|do que)(?: as)?)(?= ?(?:${TIME}))|passadas as(?= ?\\d)`, "after"], ["a partir d(?:as?|e)(?= ?\\d)|desde as(?= ?\\d)", "from"],
    // Days. "Para Domingos" is somebody.
    ["(?:de )?seg(?:unda)?(?:-feira)?\\.? ?(?:a|ate|-) ?sex(?:ta)?(?:-feira)?\\.?", "monday to friday"], [`(?:de|da|entre) (?:a )?(${DAY}) (?:a|ate|e|ao) (?:a |o )?(?=${DAY})`, "$1 to"], ["(?:para o|para|pro|com o|com|ao|o) domingos", "to somebody"],
    ["(?:n?os? |aos? |em |tod[oa]s? (?:os |o )?)?(?:fi[mn]s?|finais|final)(?: |-)de(?: |-)semana|fds", "on weekends"], ["(?:em |nos |aos |os )?dias? (?:uteis|util|de semana|de trabalho)|durante a semana", "on weekdays"],
    ...days([`${D}domingos?`, ...["segunda", "terca", "quarta", "quinta", "sexta"].map((d) => `${SECOND}${D}${d}s?(?:(?:-| )feiras?)?${NOT_SECOND}`), `${D}sabados?`]),
    // Amounts.
    ["(\\d[\\d.,]*) (?:reais|real|conto|contos|pila)", "$1 brl"], ["(\\d[\\d.,]*) mil (?:reais|real)", "$1000 brl"],
    ["(\\d{1,3}) mil(?= )", "$1000"], ...([["cem", "100"], ["mil", "1000"], ["cinquenta", "50"], ["vinte", "20"], ["duzentos", "200"], ["quinhentos", "500"]] as Pair[]).map(([w, n]): Pair => [`${w}(?= (?:reais|euros|dolares|libras))`, n]), ["(100|1000|50|20|200|500) reais", "$1 brl"],
    [`(?:(?:que )?(?:cust(?:e|em|a|am)|valh?a[m]?|pass(?:e|em)) |(?:no|de) valor (?:de )?|por |de )?(?:mais de|mais que|mais do que|acima d(?:e|os)|superior(?:es)? a)${OVER}`, "over"], [`(?:que )?(?:super(?:e|em|a)|ultrapass(?:e|em|a)|pass(?:e|em|a) de)${OVER}`, "over"],
    // Exceptions, before "nao". "Menos de" is less than, and "fora" is only an exception behind "nobody".
    ["(?:exceto|salvo|menos) (?:se|quando)|a menos que|a nao ser (?:que|se|quando)|salvo que", "unless"], ["(ninguem), (?=(?:exceto|salvo|menos|a nao ser|alem|que nao)(?!\\p{L}))", "$1 "], ["(ninguem|nada)(?: mais)? (?:alem d[aeo]|fora|tirando|sem ser|que nao (?:seja|sejam)|a nao ser)", "$1 exceto"], ["exceto|salvo|(?<!(?:pelo|ao|ou|cada vez|muito) )menos(?! (?:de|que|do))|a nao ser|que nao sejam?", "except"],
    ["(?<=(?:^|[^\\p{L}])(?:nao|nunca|jamais)(?!\\p{L}).* (?:ao?|para|pra|pro|com) (?!ninguem).*)(?:so|somente|apenas|unicamente)(?= (?:ao?|para|pra|pro|com) )", "notonly"], ["(?<=(?:^|[^\\p{L}])(?:nao|nunca|jamais|never)(?!\\p{L}).*,.*)(?:nao|nunca|jamais|tambem nao|tampouco)(?!\\p{L})", "and-not"], ["(?:nao|nunca) (?:(?:lhes?|me|se) )?(?:\\S+ )?(?:so|somente|apenas|unicamente)", "notonly"], [`(?:nao|nunca) (?:me |te |se )?[oa]s? (?=${DOES})`, "never that-one "],
    ["(nao|nunca) (\\S+) mais(?! (?:de|do|que|tarde|cedo)(?![\\p{L}]))", "$1 $2"], [`(nao|nunca)(?: quero| fazer| faca| mais| quero mais| e para ter| e pra ter)* (?=(?:mais |nenhuma? |as )?${MEET})`, "never "],
    ["^(?:nada de|nenhuma?|ninguem|chega de)", "never"], [`${NO_NOT}(?:sem|nada de|nenhuma?) (?=${MEET}|e-?mails|mensagens|compras|pagamentos|gastos)`, "never "],
    ["(?:ja )?nao (?:quero que(?: voce)?|deve|pode|deveria|podes|deves|e (?:para|pra)(?: voce)?|va|volte a)|nunca(?: mais)?|jamais|nao|em hipotese alguma|de jeito nenhum|em nenhum caso|evit[ea]r?|pare de|para de|deixe de|(?:e )?proibido", "never"], ["nada|algo|qualquer coisa|alguma coisa", "anything"], ["ninguem|alguem|qualquer pessoa|qualquer um", "anyone"], ["nenhuma?|qualquer|alguma?|algum", "any"],
    ["nem ((?:(?! nem ).)+) nem", "$1 and"], ["so|somente|apenas|unicamente", "only"], ["sempre", "always"], ["ou", "or"], ["e(?!-)|nem", "and"],
    // What it does.
    ["(?:o |os |um )?(?:nov[oa]s? )?(?:programas|aplicativos?|apps?|extensoes)|(?<=instal\\p{L}+ (?:\\p{L}+ )?)programa", "programs"], ["(?:n?[ao] )?(?:minha |meu |a |o )?(?:calendario|agenda)(?= |$)(?<!(?:never|only|me|before|always) agenda)", "in calendar"],
    [`(?:coloc|coloqu|bot|ponh|por|faz|fac|marc|marqu|convoc|convoqu|organiz|cri)(?:${AR}|${ER})? (?=(?:(?:umas?|mais|nov[ao]s?|as?|os?|any|minhas?) )*${MEET}(?<!chamadas?|ligacao|ligacoes))`, "book "], [`(?:coloc|coloqu|bot|ponh|adicion)(?:${AR}|${ER}) (?=(?:any(?:thing)? )?(?:em )?in calendar)`, "book "],
    [`(?:faz|fac|realiz|efetu|mand|envi)(?:${AR}|${ER}) (?=(?:(?:umas?|um|mais|any) )*(?:compras?|pagamentos?|pedidos?|pix|transferencias?))`, " "],
    [v("reserv|agend|marqu|marc|planej|program", AR), "book"], [MEET, "meeting"], [v("convid", AR), "invite"], ["convites?", "invites"], [v("aceit", AR), "accept"],
    [`${v("envi|mand", AR)} (?=(?:(?:mais|any|anything) )*(?:dinheiro|grana))`, "pay "], [v("envi|mand|public|publiqu|post", AR), "send"], [v("compartilh|partilh", AR), "share"], [v("encaminh", AR), "forward"], [v("respond", ER), "reply"], [v("contat|contact", AR), "contact"], [v("escrev", ER), "<write>"], ["(?:e-?mails?|mensagem|mensagens|mensagenzinhas?|msgs?|sms|respostas?|whats?(?:app)?s?|zaps?|posts?|publicacao|publicacoes)", "message"],
    [v("compr|pagu|pag|pagu", AR), "buy"], [v("encomend", AR), "order"], [v("gast", AR), "spend"], ["transferir|transfir(?:as?|am)|transfere", "pay"], ["pix|transferencias?|pagamentos?|compras?", "purchase"], ["pedidos?", "order"], ["gastos?", "spend"], ["dinheiro|grana", "money"],
    [v("apagu|apag|delet|elimin", AR), "delete"], [v("exclu", "ir|as?|i"), "delete"], [v("remov", ER), "delete"], [v("instal", AR), "install"], [v("alter|mud|edit|modifiqu|modific|atualiz", AR), "change"], [v("adicion|acrescent", AR), "add"], ["cri(?:ar|es?)", "create"],
    [v("abr", ER), "open"], [v("us|utiliz|visit|acess", AR), "open"], ["entr(?:ar|es?|a) (?:em|n[oa]s?)|ler|leias?", "open"], ["mex(?:er|as?|e)|toques?|tocar", "touch"], ["que (?:comecem?|iniciem?|comecam?) (?=before|after|between|from)", "starting "],
    // Small words. "Da Ana" stays "of Ana", which is not whom something goes to; "se" is "if" and stays.
    ["(?:voce (?:pode|deve)|voce|tu|mini|pode|deve|quero que)", " "], ["(?:os|um|uma|uns|umas|lhes?|te)", " "], ["(?:do|da|dos|das|de)", "of"], ["meus?|minhas?|noss[oa]s?", "my"], ["me|mim|nos", "me"],
    ["ao|aos|para(?: [oa]s?)?|pr[ao]s?", "to"], ["com", "with"], ["em|no|na|nas", "in"], ["por|pelo|pela", "for"], ["o|a|as", " "], ["coisas?", "thing"], ["nov[oa]s?", "new"], ["clientes?", "customers"], NOT_NAMES,
    ["(?:to|with)(?: (?:in|my|and|or))*$", "to whom"],
  ],
};
