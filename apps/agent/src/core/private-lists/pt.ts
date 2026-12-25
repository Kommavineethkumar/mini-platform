// How private matters are said in Portuguese (private-words.ts). Lower case, no accents.
import type { PrivateWords } from "../languages/shared";
import { LEFT_OUT, LOOKED_UP } from "./es";

export const private_: PrivateWords = {
  matters: {
    health: "dentistas?|odontolog\\p{L}*|ortodon\\p{L}*|medic[oa]s?|(?:consulta|exame|atestado|laudo|licenca|pericia|prontuario)s? medic[oa]s?|cirurgias?|cirurgi(?:ao|a)|psicolog[oa]s?|psicoterap\\p{L}*|psiquiatr\\p{L}*|terapeutas?|fisioterap\\p{L}*|ginecolog\\p{L}*|dermatolog\\p{L}*|oncolog\\p{L}*|cardiolog\\p{L}*|urolog\\p{L}*|pediatras?|oftalmolog\\p{L}*|exames? de sangue|ultrassom|ultrassonografia|ressonancia magnetica|mamografia|biopsias?|colonoscopia|quimioterapia|quimio|radioterapia|gravidez|gravida|pre-?natal|aborto|antidepressivos?|remedio controlado|receita medica|depressao|tumor(?:es)?|diagnosticos?|licenca maternidade|afastamento pelo inss|fertilizacao in vitro",
    pay: "salarios?|salarial|salariais|holerites?|contracheques?|hipotecas?|emprestimos?|financiamento (?:imobiliario|estudantil|d[ao] (?:casa|carro|apartamento|ape|imovel))|(?:minhas?|a) dividas?(?! tecnica)|dividas? (?:do cartao|no cartao|com o banco|no banco)|endividad[oa]s?|cheque especial|nome sujo|serasa|divida ativa",
    law: "advogad[oa]s?|divorcio|divorciad[oa]s?|guarda (?:compartilhada|d[ao]s? (?:filh|crianc)\\p{L}*)|pensao alimenticia|audiencia (?:judicial|trabalhista|de conciliacao|no forum)|processo (?:judicial|trabalhista)|heranca|testamento|medida protetiva|pedido de visto",
    job: "entrevistas? (?:de emprego|de trabalho|(?:na|no|em)(?! (?:radio|tv|podcast|video|ingles|profundidade|campo)(?!\\p{L})))|(?:proposta|oferta|vaga)s? de emprego|minha demissao|pedido de demissao|cartas? de demissao|demissao|demitid[oa]s?|aviso previo|rescisao trabalhista|acerto trabalhista|seguro-? ?desemprego|desempregad[oa]",
    home: "enterro|velorio|sepultamento|funeraria|missa de setimo dia|terapia de casal|fim do (?:casamento|namoro)",
  },
  loose: "medic[oa]s?|laudos? medicos?|prontuarios? medicos?|diagnosticos?|heranca",
  secret: "senhas?(?: (?:d[aeo] )?(?:wi-?fi|e-?mail))?(?!\\s+(?:d[aeo] )?(?:wi-?fi|e-?mail))|codigo (?:d[eao] )?(?:acesso|porta|portao|portaria|alarme)|pin",
  plain: "o a os as um uma uns umas e ou de do da dos das em no na nos nas ao aos com sem por para pra pelo pela meu minha meus minhas seu sua seus suas que se nao reuniao reunioes compromisso consulta chamada ligacao evento eventos encontro plano planos planejamento revisao semanal semanais diario diaria mensal equipe equipa time projeto atualizacao notas nota relatorio tarefa tarefas lancamento design rascunho demo trabalho oficina preparacao preparar documento documentos lista listas ideias ideia novo nova novos novas velho velha primeira primeiro ultima ultimo proxima proximo hoje amanha ontem semana mes ano dia manha tarde noite segunda terca quarta quinta sexta feira sabado domingo janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro almoco cafe jantar lanche pausa lembrete foco tempo ocupado livre particular pessoal privado conta contas fatura faturas pagamento pagamentos compra compras mercado supermercado comida transporte outros outro diversos casa escritorio aluguel viagem viagens ferias voo trem hotel hora horas sessao alinhamento acompanhamento retrospectiva inicio",
  passOn: "(?:publi[cq]|compartilh|partilh|envi|mand|encaminh|escrev|copi|adicion|acrescent|inclu|anex|preench|mostr|inform|post|repass)\\p{L}*|(?:col|cont|mov|pass)(?:e|a|ar)|di(?:ga|gas|z|zer)|fal(?:e|a|ar)|avis(?:e|a|ar)|coloqu\\p{L}*|coloc\\p{L}*|ponh\\p{L}*|bot[ae]r?|pon?e",
  refused: LEFT_OUT,
  lookedUp: `${LOOKED_UP}|(?:(?:olh|vej|confir|consult|verific|chec|busc)\\p{L}*|ve|leia|ler) (?:\\p{L}+ ){1,5}(?:e|depois|para|pra)|se .*`,
  mine: "meus?|minhas?|[oa]s?|noss\\p{L}*|tod[oa]s?|ess[ea]s?|est[ea]s?",
  facts: {
    contact: "telefones?|(?:o|seu|meu) (?:celular|telemovel|zap|whatsapp) d[aeo]|numeros?(?! d[eao] (?:versao|clientes|usuarios|pedidos?|tarefas|reunioes|vendas|pessoas|erros|fatura|referencia|serie|semana)(?!\\p{L}))|enderecos?|aniversarios?|(?:dados de )?contatos?|contactos?",
    money: "valor(?:es)?|total|totais|quanto|custa|custos?|precos?|gast\\p{L}+|orcamentos?|despesas?|faturas?",
    code: "codigos?(?!-? ?fonte| d[oa] (?:app|aplicativo|site|projeto))|localizador(?:es)?|referencias?|numeros? de serie|senhas?",
  },
  apps: {
    schedule: "meu calendario|minha agenda|(?:calendario|agenda) (?:de (?:hoje|amanha)|(?:desta|dessa|da proxima|da) semana)|meus (?:compromissos|eventos|planos)|minhas reunioes|o que (?:eu )?tenho", spending: "gastos|despesas|quanto (?:eu )?gastei|recibos?|notas? fisca(?:l|is)", bills: "contas|boletos?|faturas?|assinaturas?", sharedcosts: "despesas|custos|quem deve\\p{L}*|saldos?",
    people: "contatos?|contactos?", keepintouch: "contatos?|aniversarios?|ideias de presentes?", habits: "habitos?", belongings: "minhas coisas|garantias?", trips: "viage(?:m|ns)|roteiros?|reservas|lista de mala", memory: "o que voce (?:sabe|lembra)|sua memoria", chats: "chats?|conversas?", notes: "notas?|anotac(?:ao|oes)", files: "arquivos?|ficheiros?|documentos?|pdf|planilhas?|tabela", tasks: "tarefas?",
  },
  places: {
    board: "quadros?|mural|board|tarefas?|tickets?|equipe|equipa|time|todos|projeto|colegas?",
    message: "(?:envi|mand|escrev|respond|publi[cq]|post|compartilh|partilh|avis|convid|encaminh|inform)\\p{L}*|(?:cont|pass)(?:e|a|ar)|di(?:ga|gas|z|zer)|fal(?:e|a|ar)|pergunt[ea]|e-?mails?|mensage(?:m|ns)|equipe|equipa|time|todos|todo mundo|canal|chat|status",
    form: "formularios?|(?:preench|reserv|envi|mand|escrev|solicit|cadastr|inscrev|compr|encomend)\\p{L}*|coloqu\\p{L}*|site|pagina|web",
  },
  search: "buscar|busca|pesquisar|pesquisa(?! d)|procurar",
};
