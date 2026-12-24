// How rules and private matters are said in Portuguese (person-rule-languages.ts, private-words.ts). Words only; accents are left out on purpose in the rules.
import { CLOCK, days, v, type PrivateWords, type RuleTable } from "./shared";

export const rules: RuleTable = {
  code: "pt", name: "Portuguese", manyNots: true, sign: /\b(?:nunca|jamais|nao|nada|nenhum\w*|ninguem|pergunt\w*|pe[cç]a|sem|so|somente|apenas|confirme)\b/i,
  words: [
    ["(?:por favor|de agora em diante|daqui em diante|a partir de agora|no futuro|lembre-se(?: de| que)?)[,:]?", " "],
    ["(?:nao|nunca) me (?:pergunte|perguntes|peca (?:permissao|confirmacao))(?: mais| nada| nunca)*|(?:pare|para) de (?:me )?perguntar", "never ask me again"],
    ["(?:pergunte|pergunta|me pergunte|me pergunta|pergunte-me|pergunta-me|me avise|me consulte|peca (?:minha )?(?:permissao|autorizacao|confirmacao)|confirme comigo)(?: (?:sempre|primeiro|para mim))*,? (?:antes de(?! ?\\d)|antes que voce|quando|se)", "ask me before"],
    ["sempre ask me before", "ask me before"],
    ["antes de(?! ?\\d) (.+?),? (?:me pergunte|pergunte-me|pergunte|pergunta-me|me consulte|peca permissao|confirme comigo)(?: (?:sempre|primeiro))*", "ask me before $1"],
    ["sem (?:(?:antes )?(?:me |nos )?(?:perguntar(?:-me)?|consultar(?:-me)?|avisar(?:-me)?)(?: (?:antes|primeiro))?|(?:a )?(?:minha )?(?:permissao|autorizacao|aprovacao|confirmacao)|meu (?:ok|aval))", "without asking me"],
    ["(?:me pergunte|pergunte-me|pergunte)(?: (?:antes|primeiro))?$", "ask me first"],
    [`${CLOCK} ?(?:h|hs|horas)?(?: da (?:manha|madrugada))`, "$1:$2 am"], [`${CLOCK} ?(?:h|hs|horas)?(?: da (?:tarde|noite))`, "$1:$2 pm"], [`${CLOCK} ?(?:h|hs|horas)`, "$1:$2"],
    ["(?:de|pela|a|as) manhas?", "in the morning"], ["(?:de|a|pela) tarde", "in the afternoon"], ["(?:de|a|pela) noite", "at night"], ["(?:o )?meio-?dia", "noon"], ["(?:a )?meia-?noite", "midnight"],
    ["antes d(?:as?|e|o)", "before"], ["ate(?: as)?(?= ?\\d)", "until"], ["depois d(?:as?|e|o)|apos(?: as?| o)?|passadas as|mais tarde que", "after"], ["a partir d(?:as?|e)(?= ?\\d)|desde as(?= ?\\d)", "from"],
    [`entre (?:as? )?(${CLOCK}(?: [ap]m)?) e (?:as? )?(?=\\d)`, "between $1 and"], [`d(?:as|e) (${CLOCK}(?: [ap]m)?) (?:as|a|ate as) (?=\\d)`, "between $1 and"],
    ["(?:n?os? |aos )?(?:fins?|finais|final) de semana|fins-de-semana", "on weekends"], ["(?:em |nos )?dias? (?:uteis|util|de semana)|durante a semana", "on weekdays"],
    ...days(["(?:aos |no |nos )?domingos?", "(?:as |na |nas )?segundas?(?:-feiras?)?", "(?:as |na |nas )?tercas?(?:-feiras?)?", "(?:as |na |nas )?quartas?(?:-feiras?)?", "(?:as |na |nas )?quintas?(?:-feiras?)?", "(?:as |na |nas )?sextas?(?:-feiras?)?", "(?:aos |no |nos )?sabados?"]),
    ["(?:por )?(?:mais de|acima de|superior(?:es)? a)(?= ?[\\d$€£₹R])", "over"],
    ["^(?:nada de|nenhuma?|ninguem)", "never"], ["nunca(?: mais)?|jamais|nao(?: deve| pode)?", "never"], ["nada|algo|qualquer coisa|alguma coisa", "anything"], ["ninguem|alguem|qualquer pessoa", "anyone"], ["nenhuma?|qualquer|alguma?", "any"],
    ["(?:exceto|salvo|menos) (?:se|quando)|a menos que|a nao ser que", "unless"], ["exceto|salvo|menos|fora|a nao ser", "except"], ["so|somente|apenas", "only"], ["sempre", "always"], ["ou", "or"], ["e|nem", "and"],
    [v("reserv|agend|marqu|marc|planej|program", "ar|es?|a|em|ando"), "book"], ["(?:reunioes|reuniao|compromissos?|consultas?|chamadas?|ligacoes|ligacao|eventos?|encontros?|reservas?)", "meeting"],
    [v("envi|mand|public|publiqu|post|compartilh|partilh|encaminh", "ar|es?|a|em|ando"), "send"], ["respond(?:er|as?|a)", "reply"], ["contat(?:ar|es?|e)", "contact"], ["escrev(?:er|as?|a)", "<write>"], ["(?:e-?mails?|mensagem|mensagens|sms|respostas?)", "message"],
    [v("compr|pagu|pag|encomend", "ar|es?|a|em"), "buy"], ["gast(?:ar|es?|e)", "spend"], ["compras?|pagamentos?|pedidos?|dinheiro", "money"], ["assin(?:ar|e)", "subscribe"],
    [v("apagu|apag|exclu|delet|elimin", "ar|es?|a|ir|as"), "delete"], ["remov(?:er|as?|a)", "delete"], ["instal(?:ar|es?|e)", "install"], [v("alter|mud|edit|modifiqu|modific|atualiz", "ar|es?|a"), "change"], ["abr(?:ir|as?|a)|us(?:ar|es?|e)|utiliz(?:ar|es?|e)|visit(?:ar|es?|e)|ler|leia|acess(?:ar|e)", "open"],
    ["(?:voce (?:pode|deve)|voce|tu|mini)", " "], ["(?:os|um|uma|uns|umas|lhe|lhes|se|te|do|da|dos|das|de)", " "], ["meus?|minhas?|noss[oa]s?", "my"], ["me|mim|nos", "me"],
    ["ao|aos|para(?: [oa]s?)?|pra|pro", "to"], ["com", "with"], ["em|no|na|nas", "in"], ["por|pelo|pela", "for"], ["o|a|as", " "], ["coisas?", "thing"], ["nov[oa]s?", "new"], ["programas?|aplicativos?", "programs"],
  ],
};

const NONE = "(?!)";
export const private_: PrivateWords = {
  matters: { health: NONE, pay: NONE, law: NONE, job: NONE, home: NONE }, secret: NONE, plain: "", passOn: NONE, refused: NONE, lookedUp: NONE, mine: NONE,
  facts: { contact: NONE, money: NONE, code: NONE },
  apps: { schedule: NONE, spending: NONE, bills: NONE, sharedcosts: NONE, people: NONE, keepintouch: NONE, habits: NONE, belongings: NONE, trips: NONE, memory: NONE, chats: NONE, notes: NONE, files: NONE, tasks: NONE },
  places: { board: NONE, message: NONE, form: NONE }, search: NONE,
};
