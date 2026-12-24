// The words people use to say what a page should be watched for, in the languages Mini knows them in. core/askWords.ts reads them; how, and
// how sure each language is, is in docs/design/watch-languages.md. Only data.
//
// Every word of a sentence has to be here, or the sentence is for a reader ("when the BLUE bike is back"). So a list holds plain words
// only: nothing that narrows what is meant, turns it round or adds a second condition ("more than", "rises", "only on Mondays") may stand
// in `fill`. Accents, capitals, the dot of ज़ and the like do not matter. A star at the end takes any ending.

export interface AskWords {
  /** Words that carry nothing: "tell me when", articles, "is", "again". */
  fill: string;
  /** "the page", "it", "the item". */
  thing: string;
  /** "something", "anything": only with a change. */
  some: string;
  change: string;
  price: string;
  /** One word for "the price changes". */
  moves: string;
  /** Goes down. */
  drop: string;
  /** Goes up: only together with `drop`, for "up or down". */
  rise: string;
  /** Says by itself that a price is lower: "cheaper", "discount". */
  cheap: string;
  /** At or under an amount, which stands as #: "under #", "# से कम". */
  under: string;
  /** "or less", behind an amount. */
  less: string;
  /** Over an amount: nothing a watch waits for. Here where words that carry nothing would hide it. */
  over: string;
  /** By an amount, never down to it. */
  by: string;
  /** At least a percentage, which stands as %. */
  percent: string;
  stock: string;
  /** "Again": says nothing alone, but "size 42 again" is about the stock. */
  again: string;
  /** "Back": of words in quotes they are there again, of a thing it can be bought again. */
  back: string;
  size: string;
  /** The page shows words. */
  says: string;
  /** "not", "no longer", and words that say by themselves that something is gone. */
  not: string;
  gone: string;
  /** A time, a gate, a status. */
  detail: string;
  /** What has a time or a status: an order, a train. Only beside one. */
  owner: string;
  or: string;
}
export type AskPart = keyof AskWords;

/** English words that stand in sentences of every language. */
export const MIXED: Partial<AskWords> = {
  fill: "message|msg|notify|notification|alert|inform|please|pls|plz", thing: "page|website|webpage|web page|web|site|link|product|item", price: "price|prices|cost|rate|rates", change: "change|changes|update|updates|updated|changed",
  drop: "drop|drops|down", cheap: "discount|cheaper|price drop", stock: "available|stock|in stock|back in stock|restock|restocked", size: "size",
  detail: "gate|platform|status|time|timing|timings|terminal|schedule", less: "or less", under: "under #|below #|less than #",
  owner: "order|parcel|flight|train", again: "again", some: "anything|something",
};

const de: AskWords = {
  fill: "meld|info|infos|pls|plz|danke|mitteile|informiert|uber|jedes|jedesmal|immer|wills|gibts|wenns|sofort|gleich|umgehend|meldet|ware|wurde gerne|gern wissen|nett|lieb|hallo|hi|werde|meinen|sehr|schnell|moglichst|ok|einmal|zeitnah|kannst|konntest|konnten|du|auge|behalten|im auge|bei|jeder|jede|melden|hatte|gern|gerne|nachricht|kurz|wann|s|am|erfahren|mitteilen|teile|mit|teilen|sag|sage|sagen|sie|gib|geben|mir|uns|bescheid|bitte|benachrichtige|benachrichtigen|informiere|informieren|mich|melde|dich|dir|schreib|schreibe|erinnere|alarmiere|wissen|lass|lassen|wenn|sobald|falls|dass|es|er|sich|der|die|das|den|dem|des|ein|eine|einen|einer|hier|auf|an|in|im|von|vom|fur|zu|ist|wird|sind|werden|hat|gibt|mal|dann|sein|seine|ihr|wurde|worden|ich|mochte|will|man|kann|dieser|diese|dieses|diesen|diesem|geht|so|haben|bekommen|bekomme|kriege|kommt|liegt|irgendwann|noch",
  thing: "seite|webseite|website|internetseite|artikel|produkt|ding|inhalt|text|teil|preis des artikels",
  some: "etwas|was|irgendetwas|irgendwas|alles",
  change: "sich da was tut|sich hier was tut|sich da etwas tut|da was tut|verschiebt|sich was andert|andert|andern|geandert|anderung|anderungen|verandert|verandern|veranderung|veranderungen|aktualisiert|aktualisierung|aktualisierungen|etwas neues|was neues|neuigkeiten|neues|sich was tut|sich etwas tut|was tut|etwas tut",
  price: "preis|preise|preises|kostet|kosten|kostenpunkt",
  drop: "fallt|fallen|gefallen|sinkt|sinken|gesunken|runter|runtergeht|heruntergeht|herunter|niedriger|geringer|nach unten|reduziert|gesenkt|tiefer|nachlasst",
  cheap: "billiger|gunstiger|preiswerter|rabatt|rabattiert|preissenkung|preisnachlass|heruntergesetzt|preis reduziert|im angebot",
  under: "unter #|unter die #|unterhalb von #|weniger als #|hochstens #|maximal #|bis zu #|nicht mehr als #|auf #|billiger als #|gunstiger als #|niedriger als #|bei # liegt|fur #|auf unter #|auf hochstens #",
  less: "oder weniger|oder billiger|oder gunstiger|oder darunter|oder niedriger|oder drunter|maximal|hochstens|oder tiefer",
  by: "um #|um mindestens #|um mehr als #", percent: "mind %|mindestens um %|min %|um %|mindestens %|um mindestens %|um mehr als %|um wenigstens %|wenigstens %|mehr als %",
  stock: "verfugbar|lieferbar|erhaltlich|vorratig|auf lager|am lager|lagernd|zu haben|kaufen|gekauft|bestellbar|bestellen|bestellt|zu kaufen|nicht mehr ausverkauft|wieder gibt|im sortiment",
  back: "wieder da|zuruck|wieder hier", size: "grosse|gr|schuhgrosse",
  says: "dasteht|drinsteht|dort steht|steht|stehen|zeigt|angezeigt|anzeigt|sagt|erscheint|auftaucht|auftauchen|enthalt|erwahnt|lautet|heisst|da steht|wort|worter|worte|die worte|zu sehen|zu lesen|vorkommt|drauf|draufsteht|da",
  not: "nicht mehr|nicht langer|nicht|kein|keine|keinen", gone: "verschwindet|verschwunden|weg|fort|entfernt|geloscht|raus",
  detail: "gleisnummer|gatenummer|uhrzeit|zeit|zeiten|uhrzeiten|gate|flugsteig|gleis|bahnsteig|status|abflugzeit|abfahrtszeit|abfahrtzeit|abfahrt|abflug|ankunft|ankunftszeit|offnungszeiten|terminal|details|termin",
  or: "egal|oder unten|egal ob|oder|und",
  moves: "preisanderung|preisanderungen|preisveranderung|preisveranderungen", rise: "nach oben|steigt|steigen|teurer|hoher|rauf|hoch", again: "wieder|erneut|nochmal", over: "uber #|mehr als #|mindestens #|ab #", owner: "bestellung|sendung|pakets|paket|lieferung|zuges|zug|flug|fluges|meiner|meines",
};
const fr: AskWords = {
  fill: "pourriez|pourrais|pourrait|qd|qand|ya|y a|souhaiterais|a chaque fois|chaque fois|fois que|chaque|bonjour|salut|merci d avance|d avance|avance|immediatement|tout de suite|rapidement|svp merci|se|informer|informee|informez moi|cordialement|toujours|sera a|remis|remise en|pouvez|vous|surveiller|surveille|surveillez|tu|vois|avertir|prevenir|aimerais|tiens|tenez|au courant|dire|est ce que|fais signe|signe|pourra|y aura|j|jeter un oeil|oeil|garde|un oeil|previens|prevenez|avertis|avertissez|alerte|alertez|notifie|notifiez|dis|dites|informe|informez|signale|signalez|moi|me|m|fais|faites|le savoir|savoir|quand|lorsque|lorsqu|des que|des qu|que|qu|si|s|il|elle|on|ce|c|est|sont|le|la|les|l|un|une|du|de|d|en|au|a|sur|dans|y|son|sa|ses|cette|cet|ces|des|te plait|vous plait|t|stp|svp|merci de|merci|soit|sera|devient|passe|ait|aura|ete|je|veux|voudrais|souhaite|etre|prevenu|prevenue|averti|avertie|par|pour|peux|peut|pouvoir|puisse|n|ne|nouveau|fois|redevient|redeviendra|enfin|jusqu|va|est a|sous peu",
  thing: "page|site|article|produit|ca|cela|ceci|contenu|texte", some: "quelque chose|quoi que ce soit|chose|n importe quoi",
  change: "nouveau sur|change|changent|changera|changement|changements|modifie|modifiee|modification|modifications|bouge|evolue|mise a jour|mises a jour|mis a jour|met a jour|du nouveau|quelque chose de nouveau|nouveaute|nouveautes|actualise|actualisee",
  price: "prix|coute|coutent|coutera|cout|tarif|tarifs|vaut",
  drop: "a la baisse|la baisse|ca baisse|descende|baissait|baisse|baissent|baissera|baisse de prix|diminue|diminuent|descend|descendent|chute|tombe|plus bas|inferieur|reduit",
  cheap: "moins cher|moins chere|en promo|en promotion|en solde|solde|remise|reduction|rabais",
  under: "est a moins de #|moins de #|sous #|sous les #|sous la barre des #|sous le seuil de #|en dessous de #|en dessous des #|au dessous de #|a #|inferieur a #|inferieur ou egal a #|maximum #|max #|au maximum #|au plus #|jusqu a #|moins cher que #|pas plus de #|a moins de #|a # maximum|prix de #",
  less: "ou moins|ou en dessous|maximum|max|au maximum|au plus|ou moins cher|grand maximum", by: "de #|d au moins #|de plus de #",
  percent: "% sur|de %|d au moins %|de plus de %|au moins %|d au minimum %|de moins de %|plus de %|d environ %",
  stock: "racheter|dispo a nouveau|disponible|disponibles|dispo|en stock|stock|acheter|achete|achetable|commander|en vente|reapprovisionne|reassort|n est plus epuise|plus epuise|plus en rupture|plus en rupture de stock",
  back: "de retour|revient|revienne|la de nouveau", size: "taille|pointure",
  says: "affiche|affichent|affichera|dit|indique|montre|contient|apparait|apparaisse|apparaissent|apparaitra|mentionne|marque|ecrit|figure|present|mot|mots|mention|voit|visible|la page dit|comporte|est la",
  not: "pas|plus|n est plus la", gone: "disparait|disparaissent|disparaisse|disparu|enleve|retire|supprime|parti",
  detail: "heure|horaire|horaires|heures|heures d ouverture|horaires d ouverture|porte|quai|voie|statut|depart|arrivee|embarquement|terminal|details|heure de depart|heure d arrivee|etat",
  or: "comme|ou|et",
  moves: "", rise: "a la hausse|la hausse|monte|montent|augmente|plus cher|hausse", again: "de nouveau|a nouveau|encore", over: "plus de #|au moins #|a partir de #|au dessus de #", owner: "commande|colis|livraison|train|vol|ma|mon",
};
const es: AskWords = {
  fill: "aqui|agradeceria|avisara|avisaras|gustaria|quisiera|porfa|porfavor|xfa|d|q|cdo|cuand|aviso|gracias|hola|inmediatamente|enseguida|cada|cada vez|vez que|siempre|siempre que|lo dices|dices|manda|mandame|un mensaje|mensaje|sean|fuera|estuviera|cualquiera|ni bien|avisen|vigilar|vigila|vigile|decirme|dimelo|digamelo|si se pone|pone a|pone|volver|tanto|como|estate|atento|pendiente|echa|ojo|mantenme|informado|hayan|cuanto|avisame|aviseme|avisenme|avisa|avise|avisar|me avisas|avisas|avisarme|notificame|notifiqueme|dime|digame|informame|alertame|hazme saber|hagame saber|saber|cuando|si|en cuanto|apenas|tan pronto como|que|el|la|los|las|lo|le|un|una|de|del|al|en|este|esta|se|me|por favor|favor|por|para|a|haya|hay|sea|es|esten|son|su|sus|vez|una vez|ya|quiero|ser|notificado|pueda|puedo|puede|poder|con|vuelva|vuelve|vuelvan|a haber|haber|ponte|te|queden|quede|llegue|llega|ha|estar|tener|tenga|tengan|he|podes|podrias|puedes",
  thing: "pagina|sitio|articulo|producto|contenido|texto|esto|cosa", some: "algo|alguna cosa|cualquier cosa|algun|alguna|cualquier",
  change: "cambian|cambie|cambia|cambien|cambio|cambios|cambiado|actualice|actualiza|actualicen|actualizacion|actualizaciones|actualizada|modifique|modifiquen|modificacion|modificaciones|novedad|novedades|algo nuevo|varie",
  price: "precio|precios|cueste|cuesta|cuesten|coste|costo|valga|vale|tarifa|costar|costara",
  drop: "baje|baja|bajen|bajada|bajado|bajar|caiga|cae|caida|disminuya|descienda|baje de precio|bajada de precio|mas bajo|reduzca",
  cheap: "mas barato|mas barata|barato|rebajado|rebajada|rebaje|rebajen|rebaja|descuento|en oferta|de oferta",
  under: "de #|de # o menos|menos de #|por debajo de #|por debajo de los #|debajo de #|debajo de los #|a #|a los #|hasta #|hasta los #|baje de #|baja de #|bajen de #|baje de los #|como maximo #|maximo #|no mas de #|inferior a #|menor a #|menor que #|menor de #|por #|a menos de #|por menos de #|igual o menor a #",
  less: "o menos|o mas barato|como maximo|maximo|o por debajo|o inferior", by: "en #|unos #",
  percent: "un minimo de un %|un %|en un %|al menos un %|al menos %|mas de un %|mas del %|minimo un %|por lo menos un %|como minimo un %|de al menos el %|del %|el %",
  stock: "vuelva a haber|vuelvan a tener|volver a comprar|disponible|disponibles|en stock|stock|hay stock|haya stock|existencias|en existencia|reposicion|repongan|reponga|comprar|comprarlo|comprarla|pedir|pedirlo|a la venta|en venta|ya no este agotado|ya no este agotada|deje de estar agotado|deje de estar agotada|no este agotado|no este agotada|conseguir",
  back: "de vuelta|regrese", size: "talla|numero|talle",
  says: "diga|dice|ponga|muestre|muestra|aparezca|aparece|aparezcan|contenga|contiene|mencione|salga|sale|palabra|palabras|indique|figure|vea|lea|escrito",
  not: "ya no|no", gone: "desaparezca|desaparece|desaparezcan|quite|quiten|elimine|deje de|dejen de|borre|borren",
  detail: "puerta de salida|hora|horas|horario|horarios|puerta|puerta de embarque|anden|via|plataforma|estado|salida|llegada|embarque|terminal|detalles|apertura", or: "tanto si|o|u|y",
  moves: "", rise: "suba|sube|suban|mas caro", again: "otra vez|de nuevo|nuevamente", over: "mas de #|al menos #|por encima de #|a partir de #", owner: "pedido|envio|paquete|tren|vuelo|mi|entrega",
};
const it: AskWords = {
  fill: "avviso|dimmelo|ditemelo|ke|k|grazie|cortesemente|gentilmente|potrebbe|potete|puoi avvisarmi|ogni volta|volta che|subisce|ciao|buongiorno|subito|immediatamente|sempre|gradirei|desidero|desidererei|mandami|un messaggio|messaggio|qnd|quand|c e|e stato|potresti|puoi|tenere|tieni|d occhio|occhio|dirmi|scrivimi|scrivermi|ogni|avvisarmi|avvisami|avvisatemi|avvisa|avvertimi|avvertitemi|notificami|dimmi|fammi|fatemi|sapere|informami|segnalami|mi avvisi|avvisi|quando|se|appena|non appena|che|il|lo|la|i|gli|le|l|un|uno|una|di|del|della|dell|dello|dei|da|dal|a|al|alla|in|nel|nella|sul|sulla|su|quest|questa|e|sia|stata|viene|venga|ci|c|sono|si|mi|per favore|favore|per|torna|torni|tornano|ritorna|una volta|volta|vorrei|voglio|posso|puo|essere|avvisato|diventa|arriva|arrivi|sara|sotto casa",
  thing: "pagina|sito|articolo|prodotto|contenuto|testo|questo|cio", some: "qualcosa|qualsiasi cosa|qualche|qualsiasi|qualunque cosa",
  change: "variazione|variazioni|cambia|cambiano|cambi|cambiamento|cambiamenti|modifica|modifiche|modificato|modificata|aggiorna|aggiornamento|aggiornamenti|aggiornata|aggiornato|novita|qualcosa di nuovo|varia|cambiato|cambiata",
  price: "prezzo|prezzi|costa|costi|costo|costano|costera|tariffa|viene a costare",
  drop: "meno|in giu|scende|scendono|scenda|sceso|cala|calano|cali|calo|diminuisce|diminuisca|abbassa|abbassano|abbassi|ribasso|piu basso|cala di prezzo|scende di prezzo|diminuzione",
  cheap: "piu economico|meno caro|scontato|scontata|sconto|in offerta|in promozione|ribassato|in saldo",
  under: "sotto #|sotto i #|sotto gli #|sotto ai #|al di sotto di #|al di sotto dei #|meno di #|a meno di #|a #|ai #|fino a #|massimo #|al massimo #|non piu di #|inferiore a #|inferiore ai #|entro #|entro i #",
  less: "o meno|al massimo|massimo|o inferiore|o anche meno", by: "di #|di almeno #",
  percent: "del %|di almeno il %|almeno del %|di un %|almeno il %|di oltre il %|di piu del %|dell %|di almeno l %|almeno dell %|oltre il %",
  stock: "disponibile|disponibili|in stock|in magazzino|acquistabile|comprare|comprarlo|comprarla|acquistare|acquistarlo|acquistarla|ordinare|ordinarlo|in vendita|non piu esaurito|rifornito|disponibilita",
  back: "tornato", size: "taglia|misura|numero",
  says: "dice|mostra|appare|compare|contiene|riporta|scritto|scritta|parola|parole|indica|appaia|presente|legge|esce|compaia|c e scritto|c e la scritta",
  not: "non|piu", gone: "scompare|sparisce|spariscono|scompaiono|scomparso|scomparsa|sparita|sparito|rimosso|tolto|scompaia|sparisca|tolta",
  detail: "orario di partenza|orario di arrivo|ora|orario|orari|gate|uscita|binario|stato|partenza|arrivo|imbarco|terminal|dettagli|apertura", or: "che cali|in su o in giu|o|oppure",
  moves: "", rise: "sale|salga|aumenta|piu caro|in su", again: "di nuovo|nuovamente|ancora", over: "piu di #|almeno #|sopra #|sopra i #|oltre #|oltre i #", owner: "spedizione|ordine|pacco|treno|volo|mio|mia|consegna",
};
const pt: AskWords = {
  fill: "gostaria|informada|informado|caso|seja|qdo|qd|pro|pros|sempre que|sempre|tem|obrigado|obrigada|ola|oi|imediatamente|logo|assim q|q|pq|vc|vcs|manda|mandar|mensagem|uma mensagem|msg|cada|toda vez|vez que|queria|poderiam|favor avisar|noutra vez|tiverem|voce|pode|podes|poderia|avisado|avisada|vigiar|vigia|vigie|olho|de olho|nesta|neste|nessa|nesse|houverem|se houver|tu|ficar de olho|avise|avisa|avisem|avisar|notifique|me|mim|diga me|me diga|informe|fala|fale|quero|saber|quando|se|assim que|assim|logo que|que|o|a|os|as|um|uma|de|do|da|no|na|nos|nas|em|este|esta|esse|essa|ao|for|e|esteja|estiver|estar|ser|tiver|tenha|haver|houver|ha|por favor|favor|por|para|pra|volte|voltar|volta|voltarem|voltou|ficar|ficarem|fique|der|puder|posso|poder|ja|eu|chegar|estiverem|com|vez|uma vez|seu|sua",
  thing: "pagina|artigo|produto|conteudo|texto|isto|isso|ele|ela", some: "algo|alguma coisa|qualquer coisa|coisa|algum|alguma|qualquer",
  change: "alterada|mudar|muda|mude|mudarem|mudanca|mudancas|alterar|alterarem|altere|alteracao|alteracoes|alterado|atualizar|atualizada|atualizacao|atualizacoes|atualizado|novidade|novidades|algo novo|alguma coisa nova|modificada|modificado",
  price: "preco|precos|custar|custa|custe|custo|valor|custarem",
  drop: "para menos|descendo|baixando|caindo|baixar|baixa|baixe|baixou|cair|cai|caia|caiu|descer|desce|desca|diminuir|diminua|queda|reduzir|abaixar|mais baixo|baixar de preco|baixa de preco",
  cheap: "mais barato|mais barata|barato|desconto|em promocao|promocao|com desconto",
  under: "abaixo de #|abaixo dos #|menos de #|menos do que #|por menos de #|ate #|a #|aos #|para #|por #|baixar de #|baixar dos #|baixe de #|descer dos #|descer de #|cair abaixo de #|no maximo #|maximo #|nao mais de #|inferior a #|menor que #|menor do que #|mais barato que #|chegar a #",
  less: "ou menos|no maximo|maximo|ou mais barato|ou abaixo|ou inferior", by: "em #|uns #", percent: "por cento|% |pelo menos %|mais de %|em %|em pelo menos %|ao menos %|no minimo %|uns %",
  stock: "disponivel|disponiveis|em estoque|no estoque|ao estoque|em stock|estoque|comprar|compra lo|compra la|a venda|reposto|repor|reposicao|encomendar|nao estiver esgotado|nao estiver mais esgotado|deixar de estar esgotado",
  back: "de volta|regressar", size: "tamanho|numero",
  says: "disser|diz|diga|mostrar|mostra|mostre|aparecer|aparece|apareca|aparecerem|contiver|contem|escrito|palavra|palavras|indicar|constar|exibir|mencionar",
  not: "nao|mais", gone: "desaparecer|desaparece|desapareca|sumir|some|suma|sair|saia|removido|retirado|deixar de",
  detail: "hora|horas|horario|horarios|portao|plataforma|estado|partida|chegada|embarque|terminal|detalhes|cais", or: "quer|ou",
  moves: "", rise: "para mais|subir|sobe|suba|aumentar|mais caro|subindo", again: "novamente|de novo|outra vez", over: "mais de #|pelo menos #|acima de #|a partir de #", owner: "pedido|encomenda|entrega|trem|comboio|voo|meu|minha",
};
const nl: AskWords = {
  fill: "ff|wilt|sturen|ontvangen|t|ie|bij|app|appje|berichtje sturen|maakt niet uit|bedankt|dank|dankjewel|direct|meteen|elke keer|elke|keer|altijd|iedere keer|hallo|hoi|svp|ajb|zsm|graag bericht|wanner|zsm bericht|melden|kun|gaten|gaten houden|in de gaten|houden|hou|en|horen|of|nou|nu|ze|zeggen|schoenen|hebben|waarschuwen|waarschuwt|berichten|mag|laat|me|mij|weten|het|waarschuw|meld|stuur|bericht|berichtje|een|melding|geef|seintje|als|wanneer|zodra|dat|de|deze|die|op|in|aan|van|er|is|wordt|worden|zijn|ik|wil|graag|zeg|vertel|komt|kan|alsjeblieft|alstublieft|aub|hier|te|voor|heeft|gaat|krijg|krijgen|zou|willen|kunnen|even|ooit|bent|u|je",
  thing: "pagina|webpagina|artikel|tekst|inhoud|dit|ding", some: "iets|wat dan ook|er iets",
  change: "verandert|veranderen|veranderd|verandering|veranderingen|wijzigt|wijzigen|wijziging|wijzigingen|gewijzigd|bijgewerkt|iets nieuws|aangepast|nieuws",
  price: "prijs|prijzen|kost|kosten|tarief",
  drop: "daalt|dalen|gedaald|zakt|zakken|gezakt|omlaag|omlaaggaat|lager|verlaagd|naar beneden|naar beneden gaat", cheap: "goedkoper|korting|afgeprijsd|in de aanbieding|aanbieding|prijsdaling|prijsverlaging",
  under: "onder de # komt|onder # komt|onder #|onder de #|minder dan #|lager dan #|goedkoper dan #|naar #|tot #|tot onder #|tot onder de #|maximaal #|hooguit #|hoogstens #|niet meer dan #|beneden de #|beneden #|voor #|voor minder dan #",
  less: "of minder|of lager|of goedkoper|maximaal|hooguit|of daaronder", by: "met #|met minstens #|met meer dan #", percent: "bij %|bij minstens %|met %|met minstens %|minstens %|met ten minste %|ten minste %|met meer dan %|met minimaal %|minimaal %",
  stock: "kunt kopen|beschikbaar|leverbaar|op voorraad|in voorraad|voorraad|voorradig|verkrijgbaar|te koop|kopen|koop|bestellen|niet meer uitverkocht|niet langer uitverkocht", back: "terug|weer is", size: "maat|schoenmaat",
  says: "zegt|toont|staat|staan|verschijnt|verschijnen|bevat|vermeldt|vermeld|woord|woorden|laat zien|te zien|weergeeft|erop staat|er staat",
  not: "niet meer|niet langer|niet|geen", gone: "verdwijnt|verdwijnen|verdwenen|weg|verwijderd",
  detail: "tijd|tijden|spoor|perron|vertrek|aankomst|vertrektijd|vertrektijden|aankomsttijd|openingstijden|details", or: "",
  moves: "prijswijziging|prijswijzigingen|prijsverandering|prijsveranderingen", rise: "stijgt|stijgen|omhoog|duurder|hoger", again: "weer|opnieuw", over: "meer dan #|boven #|minstens #|vanaf #", owner: "bestelling|pakket|zending|trein|vlucht|mijn|levering",
};
/** Hindi, in its own letters and in Latin ones. */
const hi: AskWords = {
  fill: "यार|भाई|जी|दीदी|प्लीज़|ज़रूर|जरूर|बोलना|बोलो|बोल|कह|कहना|तभी|बस|धन्यवाद|हर|हर बार|दे|दीजियेगा|करवा|दिजिए|मुझे भी|kripya|krpya|suchit|bolna|bolo|bol|krna|karna|kr dena|bta|btana|btao|btade|aaya|aayi|jab b|jb|tbhi|zaroor|jarur|jaroor|jaldi|dhanyavad|thanks|thank you|abhi|har|har baar|jane|jaane|mere ko|merko|mjhe|mujhko bhi|jata|jati|gye|dhyan rakhna|krke|karke|bs|नजर|नजर रखें|रखें|रखो|रखना|होने पर|मामलों|दोनों|दोनों में|एक मैसेज|केस|मेरा|मेरी|दिखते ही|रहना|nazar rakhna|nazar rakho|rakhna|rakho|dono|dono case|case|mera|meri|dhyan|मुझे|मुझको|हमें|हमको|बताओ|बताना|बताइए|बताइये|बताइएगा|बताएं|बता|दो|देना|दें|दीजिए|दीजिये|दीजिएगा|सूचित|सूचना|खबर|जानकारी|अलर्ट|नोटिफाई|नोटिफिकेशन|मैसेज|करो|करना|करें|कीजिए|कीजिएगा|कर|भेजो|भेजें|भेजना|भेज|जब|जब भी|जैसे|ही|भी|अगर|यदि|तो|तब|कि|का|की|के|को|में|पर|पे|से|है|हो|हों|होगा|होगी|होने|होते|होता|होती|हुआ|हुई|हुए|जाए|जाये|जाएं|जाएगा|जाएगी|जाता|जाती|जाने|गया|गई|आए|आये|आएगा|आएगी|आ|आने|आते|लगे|यह|ये|इस|इसका|इसकी|इसके|इसमें|वह|उस|कृपया|प्लीज|जरा|एक|बार|मैं|हम|सकूं|सकें|सके|सकता|सकते|सकती|रहा|रही|तुरंत|फौरन|लिए|रहे|वाला|अब|चले|मेरे|"
    + "mujhe|muje|mujhko|hume|humein|batao|batana|bata|bataiye|bataiyega|batayen|batado|dena|do|de|dijiye|dijiyega|karo|kar|kare|karein|kardo|kijiye|kr|krdo|bhejo|bhej|bhejna|notify|alert|inform|msg|message|jab|bhi|jaise|jaise hi|jese|hi|agar|yadi|to|toh|tab|ki|ka|ke|ko|me|mein|main|pe|par|per|pr|se|hai|h|ho|hoga|hogi|hone|hote|hota|hoti|hua|hui|jaye|jaaye|jae|jaega|jayega|jayegi|jaaega|gaya|gayi|gyi|aaye|aye|aae|aa|aaja|aajaye|aane|aate|aayega|lage|ye|yeh|yah|is|iska|iski|iske|isme|ismein|wo|woh|please|plz|pls|ek|baar|bar|hum|saku|sakun|saken|sake|sakta|rahe|raha|rahi|turant|bhai|yaar|zara|jara|tell|when|let|know|the|on|ab",
  thing: "पेज|पृष्ठ|पन्ना|पन्ने|वेबसाइट|साइट|वेबपेज|सामान|प्रोडक्ट|उत्पाद|आइटम|लिंक|चीज|saman|saamaan|cheez|chij", some: "कुछ|कुछ भी|कोई|कोई भी|kuch|kuch bhi|koi|koi bhi|kuchh|anything",
  change: "badlaw|नया|नई|कोई नया|naya|nayi|बदले|बदल|बदलाव|बदलती|बदलता|बदलते|बदलने|बदलेगा|बदलेगी|बदलें|परिवर्तन|अपडेट|अपडेट्स|अपडेटेड|चेंज|कुछ नया|नया कुछ|badle|badal|badlav|badlaav|badalne|badlega|badlegi|badalta|badalti|kuch naya|naya kuch",
  price: "कीमत|कीमतें|कीमतों|दाम|मूल्य|भाव|रेट|प्राइस|किराया|daam|dam|kimat|keemat|kimmat|qeemat|keemath|bhav|mulya",
  drop: "गिरे|गिर|गिरती|गिरता|गिरने|गिरावट|घटे|घट|घटती|घटने|घटता|कम|कमी|नीचे|ड्रॉप|डाउन|गिरेगा|गिरेगी|gire|gir|girne|girti|girta|giravat|giraavat|ghate|ghat|ghatne|kam|kami|niche|neeche",
  cheap: "सस्ता|सस्ती|सस्ते|छूट|डिस्काउंट|sasta|sasti|saste|chhut|chhoot|chut",
  under: "# के अंदर अंदर|# से कम|# से भी कम|# से नीचे|# के नीचे|# के अंदर|# से सस्त*|# तक|# तक गिर|# या कम|# में|# पर|# पे|# का|# की|# के|# रह|# se kam|# se bhi kam|# se niche|# se neeche|# ke niche|# ke neeche|# ke andar|# se sast*|# tak|# me|# mein|# pe|# par|# ka|# ki|# ke",
  less: "या कम|या उससे कम|या इससे कम|या उस से कम|या इस से कम|या उससे भी कम|या नीचे|ya kam|ya usse kam|ya us se kam|ya isse kam|ya is se kam|ya usse bhi kam", by: "# की गिरावट|# की कमी|# की छूट|# का डिस्काउंट|# तक कम|# से ज्यादा कम|# ki giravat|# ki kami|# ka discount|# discount|# off|# ki chhut|# ki chhoot|# tak kam",
  percent: "% से ज्यादा|% से अधिक|कम से कम %|kam se kam %|% se zyada|% se jyada|% या उससे ज्यादा|% या ज्यादा|% off",
  stock: "ऑर्डर कर|order kar|उपलब्ध|स्टॉक|स्टॉक में|इन स्टॉक|मिले|मिल|मिलने|मिलेगा|मिलेगी|मिलता|खरीद|खरीदने|खरीदा|अवेलेबल|रीस्टॉक|uplabdh|stock me|mile|mil|milega|milegi|milne|kharid|kharidne|khareed|khareedne|buy", back: "", size: "साइज|आकार|नंबर|number|saiz",
  says: "दिखते|दिखता|दिखती|dikhte|dikhta|लिखा|लिखे|लिखी|दिखे|दिखाए|दिखने|दिखाई|दिखा|दिख|शब्द|शब्दों|मौजूद|शो|likha|likhe|dikhe|dikhaye|dikhne|dikhai|dikh|dikhega|shabd|show|shows|word|words|nazar|likha ho",
  not: "नहीं|ना|न|मत|nahi|nahin|nhi|na|mat", gone: "हट|हटे|हटा|हटाया|गायब|हटने|निकल|मिट|hat|hate|hata|gayab|hatne|hataya|remove|removed|gone",
  detail: "प्लेटफॉर्म नंबर|गेट नंबर|platform number|gate number|समय|टाइम|टाइमिंग|गेट|प्लेटफॉर्म|प्लैटफॉर्म|प्लेटफार्म|स्थिति|स्टेटस|टर्मिनल|samay|taim", or: "ya to|या|और|व|ya|aur|or|and",
  moves: "", rise: "ऊपर जाए|बढ़े|बढ़|बढ़ती|महंगा|महंगी|ऊपर|badhe|badh|badhne|mehnga|upar|increase", again: "फिर|फिर से|दोबारा|दुबारा|वापस|वापिस|phir|fir|dobara|dubara|wapas|vapas|wapis|phir se|again|back", over: "# के ऊपर|# से ऊपर|# से ज्यादा|# se zyada|# se jyada|# se upar|# ke upar", owner: "ऑर्डर|पार्सल|ट्रेन|फ्लाइट|उड़ान|गाड़ी|order|parcel|train|flight|gaadi|gadi",
};
const ta: AskWords = {
  fill: "பக்கத்துல|வந்தாலும்|எந்த|கூட|உடனே சொல்லு|நன்றி|சீக்கிரம்|ஒவ்வொரு|முறையும்|புறப்படும்|சொல்லுவீர்களா|தெரிவிப்பீர்களா|தெரிவிங்க|ஆயிடுச்சுன்னா|வந்துடுச்சுன்னா|வந்துச்சுன்னா|ப்ளீஸ்|அண்ணா|மச்சி|ஆகிடுச்சுன்னா|கிடைச்சதும்|ல|னு|ன்னு|கவனி|கவனித்து|பார்த்து|ஒரு மெசேஜ்|எத்தனை|என்னிடம்|பண்ணுங்கள்|வந்த|ஆகிட்டா|ஆயிட்டா|எனக்கு|எங்களுக்கு|சொல்|சொல்லு|சொல்லுங்க|சொல்லுங்கள்|சொல்லவும்|சொல்லணும்|தெரிவி|தெரிவிக்கவும்|தெரிவியுங்கள்|தெரியப்படுத்து|தெரியப்படுத்துங்கள்|தெரியப்படுத்தவும்|அறிவி|அறிவிக்கவும்|அறிவியுங்கள்|தகவல்|போது|பொழுது|உடன்|உடனே|உடனடியாக|என்றால்|என்று|என|ஆனால்|ஆனா|ஆனதும்|ஆனவுடன்|ஆகும்|ஆகும்போது|ஆகிவிட்டால்|வந்தால்|வந்தா|வந்ததும்|வந்தவுடன்|வரும்|வரும்போது|இருந்தால்|இருந்தா|இருக்கும்|இருக்கும்போது|தயவுசெய்து|தயவு செய்து|இந்த|இது|இதன்|இதில்|அந்த|ஒரு|முறை|நான்|அலர்ட்|மெசேஜ்|அனுப்பு|அனுப்பவும்|அனுப்புங்கள்|பண்ணு|பண்ணுங்க|செய்|செய்யவும்|செய்யுங்கள்|முடிந்தால்|முடியும்|முடியும்போது|முடிஞ்சா|வேண்டும்|போது சொல்|ஆ",
  thing: "பொருளை|பக்கம்|பக்கத்தில்|பக்கத்தின்|பேஜ்|பேஜில்|பேஜ்ல|இணையதளம்|இணையதளத்தில்|வலைப்பக்கம்|வலைப்பக்கத்தில்|தளம்|தளத்தில்|பொருள்|பொருளின்|தயாரிப்பு|தயாரிப்பின்|ஐட்டம்", some: "ஏதாவது|ஏதேனும்|எதாவது|எதுவும்|எது|ஏதும்",
  change: "மாறினால்|மாறினா|மாறும்|மாறும்போது|மாறியதும்|மாறியவுடன்|மாறும் போது|மாற்றம்|மாற்றங்கள்|மாற்றப்பட்டால்|மாறிவிட்டால்|அப்டேட்|அப்டேட்ஸ்|புதுப்பிக்கப்பட்டால்|புதுப்பிக்கப்பட்டதும்|புதுப்பிப்பு|புதிதாக|சேஞ்ச்",
  price: "விலை|விலையில்|விலையின்|ரேட்|பிரைஸ்|கட்டணம்",
  drop: "கம்மி|கம்மியா|கம்மியானா|இறங்கினா|இறங்கினாலும்|குறைந்தாலும்|குறைஞ்சாலும்|குறைந்தால்|குறைந்தா|குறைஞ்சா|குறையும்|குறையும்போது|குறைந்ததும்|குறைந்தவுடன்|குறைவு|குறைய|குறைக்கப்பட்டால்|குறைவாக|குறைவான|இறங்கினால்|இறங்கியதும்|சரிந்தால்|டிராப்", cheap: "மலிவாக|மலிவு|தள்ளுபடி|டிஸ்கவுண்ட்",
  under: "# க்குள்ள|# க்குக் கீழ்|# த்துக்கு கீழ்|# த்திற்கு கீழ்|# க்கு உள்ளே|# க்கு கம்மியா|# க்கும் கம்மியா|# விட கம்மியா|# க்கு கீழ்|# க்கு கீழே|# க்கும் கீழ்|# க்கும் கீழே|# க்கு கீழ|# க்கும் குறைவாக|# க்கு குறைவாக|# க்கும் குறைவான|# க்கு குறைந்தால்|# க்கு குறைஞ்சா|# விட குறைவாக|# ஐ விட குறை*|# ஐவிட குறை*|# யை விட குறை*|# விட குறை*|# க்கு|# க்கும்|# ஆக|# ஆக குறைந்தால்|# ஆகக் குறைந்தால்|# க்குள்|# க்கு இறங்கினால்",
  less: "அல்லது குறைவாக|அல்லது அதற்கு குறைவாக|அல்லது அதற்கும் குறைவாக|அல்லது அதற்கு கீழ்|அல்லது அதைவிட குறைவாக", by: "", percent: "% க்கு மேல்|குறைந்தது %|% ம்",
  stock: "கிடைத்தால்|கிடைச்சா|கிடைக்கும்|கிடைக்கும்போது|கிடைத்ததும்|கிடைக்க|கிடைக்கிறது|ஸ்டாக்|ஸ்டாக்கில்|ஸ்டாக்ல|இருப்பில்|இருப்பு|கையிருப்பில்|வாங்க|வாங்கலாம்|வாங்கக்கூடியதாக|அவைலபிள்|அவைலபிளா", back: "", size: "அளவு|அளவில்|சைஸ்|சைஸில்|சைஸ்ல",
  says: "போட்டிருக்கறது|போட்டிருந்தா|போட்டிருந்தால்|காட்டினால்|காட்டும்|காட்டும்போது|தோன்றினால்|தோன்றும்|தோன்றும்போது|வார்த்தை|வார்த்தைகள்|எழுதியிருந்தால்|தெரிந்தால்|காணப்பட்டால்|என்ற|எழுதப்பட்டிருந்தால்",
  not: "இல்லை|இல்லாமல்|இல்லாவிட்டால்|இல்லாதபோது|இல்லைன்னா", gone: "போயிடுச்சுனா|போச்சுனா|போயிடுச்சுன்னா|போனா|எடுத்துட்டா|மறைந்தால்|மறைந்ததும்|போனால்|போய்விட்டால்|போயிட்டா|நீக்கப்பட்டால்|நீக்கினால்|காணாமல்|அகற்றப்பட்டால்|மறையும்போது",
  detail: "புறப்படும் நேரம்|வரும் நேரம்|பிளாட்பாரம்|பிளாட்ஃபாரம்|நேரமோ|பிளாட்பார்மோ|பிளாட்ஃபார்மோ|கேட்டோ|நிலையோ|நேரம்|நேரங்கள்|கேட்|வாயில்|பிளாட்பார்ம்|பிளாட்ஃபார்ம்|நடைமேடை|நிலை|ஸ்டேட்டஸ்|ஸ்டேடஸ்|டைம்|டைமிங்|டெர்மினல்", or: "ஆனாலும்|அல்லது|மற்றும்",
  moves: "", rise: "ஏறினால்|ஏறினாலும்|கூடினால்|கூடினாலும்|அதிகரித்தால்|அதிகரித்தாலும்", again: "மீண்டும்|திரும்ப|திரும்பவும்|மறுபடியும்|மறுபடி", over: "# க்கு மேல்*|# க்கும் மேல்*|# விட அதிக*|# க்கு மேல|# க்கும் மேல|# க்கு அதிக*", owner: "ஆர்டர்|பார்சல்|ரயில்|விமானம்|பஸ்|ஆர்டரின்|ரயிலின்",
};
const te: AskWords = {
  fill: "బయలుదేరే|ట్రైన్|తెలియజేయగలరు|తెలుపగలరు|తెలపగలరు|చెప్పగలరు|చెప్పరా|అన్నా|ప్లీజ్|వచ్చినపుడు|వచ్చేటప్పుడు|ప్రతి|ప్రతిసారి|ధన్యవాదాలు|త్వరగా|వెంటనే చెప్పు|అనే మాట|చెయ్యి|చెయ్యండి|నాతో|మీద|ఓ కన్నేసి|ఉంచు|ఉంచండి|పెట్టు|పెట్టండి|పై|నాకు|మాకు|చెప్పు|చెప్పండి|చెప్పవా|తెలియజేయి|తెలియజేయండి|తెలియచేయండి|తెలుపు|తెలుపండి|తెలపండి|ఎప్పుడు|అప్పుడు|అయితే|అయినప్పుడు|అవగానే|అవ్వగానే|కాగానే|అయ్యాక|అయిన|వెంటనే|ఉంటే|ఉన్నప్పుడు|వస్తే|వచ్చినప్పుడు|వచ్చాక|రాగానే|వచ్చిన|దయచేసి|ఈ|ఇది|దీని|ఇందులో|ఒక|సారి|లో|లోకి|కి|కు|అలర్ట్|మెసేజ్|చేయి|చేయండి|పంపు|పంపండి|అని|నేను|గా|ఐతే",
  thing: "పేజీ|పేజీలో|పేజి|పేజీలోని|వెబ్‌సైట్|వెబ్‌సైట్‌లో|వెబ్‌పేజీ|వెబ్‌పేజీలో|సైట్|సైట్‌లో|వస్తువు|ఉత్పత్తి|ప్రోడక్ట్|ప్రొడక్ట్|ఐటమ్", some: "ఏదైనా|ఏమైనా|ఏదో",
  change: "మారితే|మారినప్పుడు|మారగానే|మారిన|మార్పు|మార్పులు|అప్‌డేట్|అప్డేట్|అప్‌డేట్స్|కొత్తది|కొత్తగా|ఛేంజ్|చేంజ్",
  price: "ధర|ధరలు|ధరలో|రేటు|రేట్|ప్రైస్|ఖరీదు|వెల", drop: "తగ్గితే చాలు|తగ్గినా|తగ్గితే|తగ్గినప్పుడు|తగ్గగానే|తగ్గిన|పడిపోతే|దిగితే|తక్కువ|తక్కువైతే|తక్కువకు|తక్కువకి|డ్రాప్", cheap: "చౌకగా|చవకగా|తగ్గింపు|డిస్కౌంట్",
  under: "# కంటే తక్కువ|# కంటే తక్కువైతే|# కంటే తక్కువకు|# కంటే తక్కువకి|# కంటే తగ్గితే|# కన్నా తక్కువ|# కన్నా తక్కువైతే|# కన్నా తగ్గితే|# కన్నా తక్కువకు|# కన్నా తక్కువకి|# లోపు|# లోపల|# కి|# కు|# కి తగ్గితే|# కు తగ్గితే|# కింద|# కిందకి|# కిందికి|# కంటే కిందకి",
  less: "లేదా తక్కువ|లేదా అంతకంటే తక్కువ|లేదా అంతకన్నా తక్కువ|లేదా దానికంటే తక్కువ", by: "", percent: "% కంటే ఎక్కువ|కనీసం %",
  stock: "అందుబాటులో|అందుబాటులోకి|స్టాక్|స్టాక్‌లో|స్టాక్‌లోకి|దొరికితే|దొరికినప్పుడు|కొనగలిగితే|కొనడానికి|కొనుగోలుకు|అవైలబుల్|లభిస్తే|లభ్యమైతే|లభ్యం", back: "", size: "సైజ్|సైజు|సైజులో|సైజ్‌లో",
  says: "మాట|అనేది|కనిపిస్తే|కనిపించినప్పుడు|కనిపించగానే|కనపడితే|చూపిస్తే|చూపించినప్పుడు|రాసి|అనే|పదం|పదాలు|అంటే", not: "లేకపోతే|లేదు|లేనప్పుడు|లేకుండా|కనిపించకపోతే|లేకుంటే", gone: "పోగానే|పోయాక|తీసేస్తే|తీసేసినప్పుడు|పోతే|పోయినప్పుడు|తొలగిస్తే|తొలగించ*|మాయమైతే",
  detail: "సమయం|సమయాలు|టైమ్|టైం|టైమింగ్స్|గేట్|ప్లాట్‌ఫామ్|ప్లాట్‌ఫారమ్|ప్లాట్‌ఫాం|స్టేటస్|స్థితి|టెర్మినల్", or: "గానీ|కానీ|లేదా|మరియు",
  moves: "", rise: "పెరిగితే|పెరిగినా|పెరిగినప్పుడు", again: "మళ్ళీ|మళ్లీ|తిరిగి", over: "# కంటే ఎక్కువ*|# కన్నా ఎక్కువ*|# పైన", owner: "ఆర్డర్|పార్సెల్|రైలు|విమానం|ఫ్లైట్|బస్సు",
};
const bn: AskWords = {
  fill: "জানাস|বলিস|অনুগ্রহ|অনুগ্রহ করে|তো|রে|ভাই|দাদা|দিস|প্রতিবার|সবসময়|ধন্যবাদ|তাড়াতাড়ি|সাথে সাথেই|আমারে|জানায়েন|নজর|রাখো|রাখুন|রেখো|একটা|এ|সঙ্গে সঙ্গে|সাথে সাথে|কবে|থেকে|টা|আমাকেও|আমাকে|আমায়|আমাদের|বলো|বলুন|বলবে|বলবেন|বলে|বোলো|জানাও|জানান|জানাবে|জানাবেন|জানিও|জানিয়ে|জানাতে|দাও|দিও|দিন|দেবে|দেবেন|দিয়ো|খবর|যখন|যখনই|যদি|তখন|তাহলে|হলে|হলেই|হয়|হয়ে|যায়|গেলে|গেলেই|এলে|এলেই|আসলে|আসলেই|আসে|আসবে|হবে|হওয়া|এই|এটা|এটি|এটার|এটির|এর|একবার|দয়া|করে|প্লিজ|করো|করুন|করবেন|নোটিফাই|অ্যালার্ট|মেসেজ|পাঠাও|পাঠান|সঙ্গে|সাথে|সঙ্গেই|আমি|থাকলে|থাকে|মাত্র|মাত্রই|পর|তে|পারি|পারব|পারলে|পারলেই|একটু|মধ্যে",
  thing: "পাতাটায়|পাতাটির|পেজ|পেজে|পেজটা|পেজটি|পেজটার|পেজের|পাতা|পাতায়|পাতাটি|পাতার|পাতাটা|পৃষ্ঠা|পৃষ্ঠায়|ওয়েবসাইট|ওয়েবসাইটে|সাইট|সাইটে|জিনিস|জিনিসটা|জিনিসটি|জিনিসটার|পণ্য|পণ্যটি|প্রোডাক্ট", some: "যেকোন|যে কোন|কোনো রকম|কিছু|কোনো|কোনও|কোন|যেকোনো|যে কোনো",
  change: "নতুন|নতুন কোনো|পরিবর্তন হলে|বদলালে|বদলে|বদলায়|বদল|বদলালেই|পরিবর্তন|পরিবর্তিত|পাল্টালে|পাল্টে|আপডেট|চেঞ্জ|নতুন কিছু|কিছু নতুন", price: "দাম|দামে|দামের|দামটা|মূল্য|প্রাইস|রেট",
  drop: "কমুক|কমলেও|কমলে|কমে|কমলেই|কম|কমবে|কমেছে|নামলে|নামে|নেমে|নামলেই|পড়লে|ড্রপ", cheap: "সস্তা|সস্তায়|ছাড়|ডিসকাউন্ট|মূল্যছাড়",
  under: "# র নিচে|# র নীচে|# র কম|# র কমে|# এর নিচে|# এর নীচে|# এর কম|# এর কমে|# এর মধ্যে|# র মধ্যে|# নিচে|# নীচে|# ের নিচে|# ের নীচে|# ের কম|# ের কমে|# ের মধ্যে|# তে|# য়|# এ|# র চেয়ে কম|# এর চেয়ে কম|# ের চেয়ে কম|# থেকে কম|# র চেয়ে কমে|# এর চেয়ে কমে",
  less: "বা কম|বা তার কম|বা তার কমে|বা তার নিচে|অথবা কম|বা এর কম|কিংবা তার কম", by: "", percent: "% এর বেশি|অন্তত %|কমপক্ষে %|% র বেশি|% বেশি",
  stock: "পাওয়া|পাব|পাবো|পেলে|কেনা|কিনতে|স্টকে|স্টক|উপলব্ধ|উপলভ্য|অ্যাভেইলেবল|এভেইলেবল|অ্যাভেলেবল", back: "ফিরে|ফিরলে", size: "সাইজ|সাইজের|সাইজে|সাইজটা|মাপ|মাপের",
  says: "দেখালেই|কথা|লেখা|দেখালে|দেখায়|দেখা|শব্দ|শব্দটি|শব্দটা|কথাটি|কথাটা|বললে|উঠলে|লেখাটা|লেখাটি", not: "না|নেই|নাই|আর নেই|আর না", gone: "উঠে গেলে|উঠে|সরে গেলে|চলে|সরে|সরিয়ে|মুছে|উধাও|সরলে",
  detail: "সময়|সময়সূচি|গেট|প্ল্যাটফর্ম|প্লাটফর্ম|স্ট্যাটাস|অবস্থা|টাইম|টার্মিনাল", or: "বা|অথবা|এবং|ও|কিংবা",
  moves: "", rise: "বাড়লে|বাড়ে|বাড়ুক|বাড়লেও", again: "আবার|ফের", over: "# র বেশি|# এর বেশি|# ের বেশি|# র উপরে|# এর উপরে", owner: "অর্ডার|অর্ডারের|পার্সেলের|ট্রেনের|ফ্লাইটের|বিমানের|বাসের",
};
const mr: AskWords = {
  fill: "का|जरूर|नक्की|धन्यवाद|भाऊ|दादा|प्रत्येक|प्रत्येक वेळी|कळवू|शकाल|शकता|तेव्हाच|लवकर|लक्ष|ठेव|ठेवा|वरून|गं|रे|मिळायला|मला|आम्हाला|सांग|सांगा|सांगाल|सांगशील|सांगावे|कळव|कळवा|कळवावे|कळवाल|कळवशील|कळू|दे|द्या|जेव्हा|जर|तर|तेव्हा|की|झाल्यावर|झाली|झाला|झाले|झाल्यास|झालं|होईल|होते|होतो|होताच|होता|आली|आला|आले|आलं|आल्यावर|आल्यास|येईल|येताच|येते|हे|हा|ही|या|याची|याचा|याचे|ह्या|ह्याची|कृपया|प्लीज|एकदा|एक|असेल|असल्यास|असेल तर|आहे|वर|मध्ये|लगेच|सूचना|सूचित|करा|कर|पाठवा|पाठव|अलर्ट|मेसेज|गेली|गेल्यावर|गेला|गेले|मी|शकतो|शकते|शकेन|शकलो|येईन|च्या|ची|चा|चे|ला|ना|लागल्यास|लागला|लागली|लागले|लागेल|ने|नी|आता|जरा",
  thing: "पेजवरून|पानावरून|पेज|पेजवर|पेजमध्ये|पेजवरील|पान|पानावर|पानावरील|पृष्ठ|वेबसाइट|वेबसाईट|साइट|साइटवर|वस्तू|उत्पादन|प्रॉडक्ट", some: "काही|काहीही|काही तरी|काहीतरी|कोणताही|कोणतेही|कुठलाही",
  change: "बदल झाल्यास|बदलली|बदलला|बदलले|बदललं|बदलल्यावर|बदलल्यास|बदलेल|बदलते|बदलतो|बदलताच|बदल|अपडेट|चेंज|नवीन काही|काही नवीन", price: "किंमत|किमत|किंमतीत|किमतीत|भाव|दर|प्राइस|रेट",
  drop: "होवो|कमी|घसरली|घसरल्यावर|घसरला|घटली|घटल्यावर|घटल्यास|उतरली|उतरल्यावर|उतरल्यास|उतरला|खाली|घट|ड्रॉप", cheap: "स्वस्त|सवलत|सूट|डिस्काउंट",
  under: "# पेक्षा कमी|# पेक्षाही कमी|# हून कमी|# च्या खाली|# खाली|# पर्यंत|# च्या आत|# ला|# मध्ये|# ंपेक्षा कमी|# ंच्या खाली|# ांपेक्षा कमी|# ांच्या खाली|# ांच्या आत|# ंच्या आत|# ात|# ांना|# ंना|# ना|# ांपर्यंत|# ंपर्यंत",
  less: "किंवा कमी|किंवा त्यापेक्षा कमी|किंवा त्याहून कमी|किंवा त्याखाली", by: "# ने|# नी|# ांनी|# ंनी", percent: "% पेक्षा जास्त|किमान %|कमीत कमी %|% ने|% नी|% हून जास्त",
  stock: "उपलब्ध|स्टॉकमध्ये|स्टॉक|मिळेल|मिळाल्यास|मिळाल्यावर|मिळतो|मिळते|मिळू|खरेदी|विकत|घेता|अवेलेबल", back: "", size: "साइज|साईज|साइजमध्ये|साईजमध्ये|साइजचा|साइजची|आकार|मापात|नंबर",
  says: "दिसला|दिसले|दिसली|दिसल्यावर|दिसल्यास|दिसेल|दिसताच|लिहिले|लिहिलेले|लिहिलं|शब्द|दाखवेल|दाखवले|दाखवल्यास|असे|असं|दिसलं", not: "नाही|नसेल|नसल्यास|नाहीत", gone: "निघून गेले|निघून गेलं|गेलं|गेले की|निघून|गायब|काढल*|नाहीसे|नाहीसा|नाहीशी|हटव*",
  detail: "वेळेत|वेळ|वेळा|गेट|प्लॅटफॉर्म|स्थिती|स्टेटस|टाइम|टर्मिनल", or: "वा|किंवा|आणि|व",
  moves: "", rise: "वाढली|वाढला|वाढले|वाढो|वाढल्यास", again: "पुन्हा|परत", over: "# वर|# च्या वर|# च्यावर|# ांच्या वर|# ंच्या वर", owner: "विमानाच्या|ट्रेनच्या|गाडीच्या|ऑर्डर|ऑर्डरचं|ऑर्डरचे|ऑर्डरची|पार्सल|गाडीची|गाडीचा|ट्रेनची|ट्रेनचा|विमानाची|फ्लाइटची",
};
const gu: AskWords = {
  fill: "કે જે|ભાઈ|યાર|જરૂર|આભાર|દરેક|દર વખતે|વખતે|જલ્દી|જાણ કરશો જી|જી|બસ|એટલે|નજર|રાખો|રાખજો|પરથી|થી|એનાથી|મને|અમને|કહો|કહે|કહેજો|કહેજે|કહેશો|જણાવો|જણાવજો|જણાવજે|જણાવશો|જાણ|કરો|કરજો|કરજે|કરશો|જ્યારે|જો|ત્યારે|તો|કે|થાય|થઈ|થયો|થાય ત્યારે|જાય|આવે|આવી|આવતાં|આ|આની|આનો|આનું|કૃપા|કરીને|મહેરબાની|પ્લીઝ|એક|વાર|હોય|છે|પર|માં|તરત|જ|સૂચના|સૂચિત|મોકલો|અલર્ટ|મેસેજ|હું|શકું|શકાય|ની|નો|નું|ના|પણ|જાણ કરશો|દો|આપો|થતાં|રહે",
  thing: "પેજ|પેજમાં|પેજનું|પાનું|પાના|પૃષ્ઠ|વેબસાઇટ|વેબસાઈટ|સાઇટ|સાઈટ|વસ્તુ|પ્રોડક્ટ|ઉત્પાદન", some: "કંઈ|કંઈક|કંઈપણ|કાંઈ|કોઈ|કશું|કઈક|કોઈપણ",
  change: "બદલાય|બદલાઈ|બદલાવ|ફેરફાર|ફેરફારો|અપડેટ|અપડેટ્સ|ચેન્જ|કંઈક નવું|કંઈ નવું|નવું કંઈ", price: "ભાવમાં|કિંમતમાં|કિંમત|કિમત|ભાવ|પ્રાઇસ|પ્રાઈસ|રેટ",
  drop: "ઓછામાં|ઘટે|ઘટી|ઘટાડો|ઓછી|ઓછો|ઓછું|ઓછા|ઉતરે|ઊતરે|નીચે|ડ્રોપ", cheap: "સસ્તું|સસ્તો|સસ્તી|છૂટ|ડિસ્કાઉન્ટ",
  under: "# થી ઓછ*|# થી નીચે|# ની નીચે|# ની અંદર|# સુધી|# માં|# થી સસ્ત*|# કરતાં ઓછ*|# કરતા ઓછ*|# કરતાં નીચે", less: "કે એનાથી ઓછ*|અથવા એનાથી ઓછ*|કે એથી ઓછ*|અથવા ઓછ*|અથવા તેનાથી ઓછ*|કે ઓછ*|કે તેથી ઓછ*|કે તેનાથી ઓછ*|અથવા તેથી ઓછ*", by: "# નો ઘટાડો", percent: "% થી વધુ|ઓછામાં ઓછા %|% થી વધારે|% નો|% ની",
  stock: "ઉપલબ્ધ|સ્ટોકમાં|સ્ટોક|મળે|મળતું|મળવા|ખરીદી|ખરીદવા|અવેલેબલ", back: "", size: "નંબરની|નંબર|નંબરની સાઇઝ|સાઇઝ|સાઈઝ|સાઇઝમાં|સાઈઝમાં|માપ",
  says: "દેખાય એટલે|દેખાય|લખેલું|લખાયેલું|લખ્યું|બતાવે|શબ્દ|શબ્દો|લખાય|લખાઈ", not: "નથી|ન|નહીં|નહિ", gone: "હટી|ગાયબ|નીકળી|દૂર|જતું",
  detail: "સમયમાં|સમય|ગેટ|પ્લેટફોર્મ|સ્થિતિ|સ્ટેટસ|ટાઇમ|ટાઈમ|ટર્મિનલ", or: "અથવા|અને",
  moves: "", rise: "વધે|વધી", again: "ફરી|ફરીથી|પાછું|પાછો|પાછી", over: "# થી વધુ|# થી વધારે|# ની ઉપર|# થી ઉપર", owner: "ફ્લાઇટના|ટ્રેનના|ઓર્ડર|ઓર્ડરનું|ઓર્ડરની|પાર્સલ|ટ્રેનનો|ટ્રેનનું|ફ્લાઇટનો|ફ્લાઇટ",
};
const kn: AskWords = {
  fill: "ತಿಳಿಸುವಿರಾ|ತಿಳಿಸ್ತೀರಾ|ಹೇಳ್ತೀರಾ|ಪ್ರತಿ|ಬಾರಿ|ಪ್ರತಿ ಬಾರಿ|ಧನ್ಯವಾದ|ಬೇಗ|ಪ್ಲೀಸ್|ಗುರು|ಮಗಾ|ನಲ್ಲಿ|ಅಲ್ಲಿ|ಮೇಲೆ|ಗಮನ|ಇಡಿ|ಕಣ್ಣಿಡಿ|ಅನ್ನು|ನನಗೆ|ಹೇಳಿ|ಹೇಳು|ತಿಳಿಸಿ|ತಿಳಿಸು|ತಿಳಿಸಿರಿ|ಯಾವಾಗ|ಆದಾಗ|ಆದರೆ|ಆದ್ರೆ|ಆಗ|ಆದ|ಕೂಡಲೇ|ತಕ್ಷಣ|ಬಂದಾಗ|ಬಂದರೆ|ಬಂದ್ರೆ|ಬಂದ|ಇದ್ದರೆ|ಇದ್ರೆ|ಇದ್ದಾಗ|ದಯವಿಟ್ಟು|ಈ|ಇದು|ಇದರ|ಒಮ್ಮೆ|ಒಂದು|ಎಂದು|ಅಂತ|ಮಾಡಿ|ಮಾಡು|ಕಳುಹಿಸಿ|ಅಲರ್ಟ್|ಮೆಸೇಜ್|ನಾನು|ಆಗಿದ್ದರೆ|ಸಾಧ್ಯವಾದರೆ|ಸಾಧ್ಯವಾದಾಗ",
  thing: "ಪುಟ|ಪುಟದಲ್ಲಿ|ಪುಟವು|ಪುಟದ|ಪೇಜ್|ಪೇಜ್‌ನಲ್ಲಿ|ಪೇಜಲ್ಲಿ|ವೆಬ್‌ಸೈಟ್|ವೆಬ್‌ಸೈಟ್‌ನಲ್ಲಿ|ಸೈಟ್|ವಸ್ತು|ಉತ್ಪನ್ನ|ಪ್ರಾಡಕ್ಟ್", some: "ಏನಾದರೂ|ಏನಾದ್ರೂ|ಯಾವುದಾದರೂ|ಏನೇ|ಯಾವುದೇ",
  change: "ಬದಲಾದರೆ|ಬದಲಾದ್ರೆ|ಬದಲಾದಾಗ|ಬದಲಾದ|ಬದಲಾವಣೆ|ಬದಲಾವಣೆಗಳು|ಬದಲಾವಣೆಯಾದರೆ|ಬದಲಾವಣೆಯಾದಾಗ|ಅಪ್‌ಡೇಟ್|ಅಪ್ಡೇಟ್|ಚೇಂಜ್", price: "ಬೆಲೆ|ಬೆಲೆಯಲ್ಲಿ|ದರ|ರೇಟ್|ಪ್ರೈಸ್",
  drop: "ಕಡಿಮೆಯಾದರೂ|ಕಡಿಮೆ ಆದರೂ|ಕಮ್ಮಿಯಾದರೂ|ಕಡಿಮೆಯಾದರೆ|ಕಡಿಮೆಯಾದಾಗ|ಕಡಿಮೆ|ಕಮ್ಮಿ|ಕಮ್ಮಿಯಾದರೆ|ಇಳಿದರೆ|ಇಳಿದಾಗ|ಇಳಿಕೆ|ಇಳಿದ|ಕುಸಿದರೆ|ಡ್ರಾಪ್", cheap: "ಅಗ್ಗವಾದರೆ|ಅಗ್ಗ|ರಿಯಾಯಿತಿ|ಡಿಸ್ಕೌಂಟ್",
  under: "# ದ ಒಳಗೆ|# ದೊಳಗೆ|# ರೊಳಗೆ|# ಕ್ಕಿಂತ ಕಡಿಮೆ*|# ಗಿಂತ ಕಡಿಮೆ*|# ಗಳಿಗಿಂತ ಕಡಿಮೆ*|# ಕ್ಕಿಂತ ಕಮ್ಮಿ*|# ಗಿಂತ ಕಮ್ಮಿ*|# ಕ್ಕೆ ಇಳಿದ*|# ಗೆ ಇಳಿದ*|# ಗಳಿಗೆ ಇಳಿದ*|# ಕ್ಕಿಂತ ಕೆಳಗೆ|# ಗಿಂತ ಕೆಳಗೆ|# ಒಳಗೆ|# ರ ಒಳಗೆ", less: "ಅಥವಾ ಕಡಿಮೆ*|ಅಥವಾ ಅದಕ್ಕಿಂತ ಕಡಿಮೆ*", by: "", percent: "% ಕ್ಕಿಂತ ಹೆಚ್ಚು|ಕನಿಷ್ಠ %|% ರಷ್ಟು",
  stock: "ಲಭ್ಯ|ಲಭ್ಯವಾದರೆ|ಲಭ್ಯವಾದಾಗ|ಲಭ್ಯವಿದ್ದರೆ|ಲಭ್ಯವಿದ್ದಾಗ|ಸ್ಟಾಕ್|ಸ್ಟಾಕ್‌ನಲ್ಲಿ|ಸ್ಟಾಕ್‌ಗೆ|ಸಿಕ್ಕರೆ|ಸಿಕ್ಕಿದರೆ|ಸಿಕ್ಕಿದ್ರೆ|ಸಿಕ್ಕಾಗ|ಖರೀದಿಸಲು|ಅವೈಲಬಲ್", back: "", size: "ಸೈಜ್|ಸೈಜ್‌ನಲ್ಲಿ|ಸೈಜಿನಲ್ಲಿ|ಗಾತ್ರ|ಗಾತ್ರದಲ್ಲಿ|ಅಳತೆ",
  says: "ಅನ್ನೋದು|ಎಂಬುದು|ಕಾಣಿಸಿದರೆ|ಕಾಣಿಸಿದಾಗ|ಕಾಣಿಸಿಕೊಂಡರೆ|ಕಾಣಿಸಿಕೊಂಡಾಗ|ತೋರಿಸಿದರೆ|ತೋರಿಸಿದಾಗ|ಪದ|ಎಂಬ|ಬರೆದಿದ್ದರೆ|ಕಂಡರೆ|ಕಂಡುಬಂದರೆ", not: "ಇಲ್ಲ|ಇಲ್ಲದಿದ್ದರೆ|ಇಲ್ಲದಿದ್ದಾಗ|ಇಲ್ಲದಾಗ|ಇರದಿದ್ದರೆ", gone: "ಹೋದ್ಮೇಲೆ|ಹೋದ ಮೇಲೆ|ಹೋದ್ರೆ|ಹೋದರೆ|ಹೋದಾಗ|ಮಾಯವಾದರೆ|ಮಾಯವಾದಾಗ|ಕಣ್ಮರೆಯಾದರೆ",
  detail: "ಸಮಯ|ಗೇಟ್|ಪ್ಲಾಟ್‌ಫಾರ್ಮ್|ಪ್ಲಾಟ್‌ಫಾರಂ|ಸ್ಥಿತಿ|ಸ್ಟೇಟಸ್|ಟೈಮ್", or: "ಆದ್ರೂ|ಆದರೂ|ಅಥವಾ|ಮತ್ತು",
  moves: "", rise: "ಹೆಚ್ಚಾದರೂ|ಜಾಸ್ತಿಯಾದರೂ|ಜಾಸ್ತಿ|ಹೆಚ್ಚಾದರೆ|ಹೆಚ್ಚಾದ್ರೆ|ಏರಿದರೆ", again: "ಮತ್ತೆ|ಪುನಃ", over: "# ಕ್ಕಿಂತ ಹೆಚ್ಚು|# ಗಿಂತ ಹೆಚ್ಚು", owner: "ಆರ್ಡರ್|ಆರ್ಡರ್‌ನ|ರೈಲಿನ|ರೈಲು|ವಿಮಾನದ|ಪಾರ್ಸೆಲ್",
};
const ml: AskWords = {
  fill: "അറിയിക്കാമോ|പറയാമോ|പറയോ|നന്ദി|വേഗം|ഓരോ|തവണയും|ഉണ്ടായാല്|പ്ലീസ്|ചേട്ടാ|എന്നോട്|ൽ|അയക്കണേ|അയക്കൂ|അയയ്ക്കൂ|നിന്ന്|എത്തിയാൽ|ശ്രദ്ധിക്കുക|നോക്കുക|ശ്രദ്ധിക്കൂ|എനിക്ക്|എന്നെ|പറയൂ|പറയുക|പറയണം|പറയണേ|പറ|അറിയിക്കുക|അറിയിക്കൂ|അറിയിക്കണം|അറിയിക്കണേ|എപ്പോൾ|അപ്പോൾ|ആകുമ്പോൾ|ആയാൽ|ആവുമ്പോൾ|ഉടൻ|ഉടനെ|വന്നാൽ|വരുമ്പോൾ|ഉണ്ടെങ്കിൽ|ഉണ്ടായാൽ|ഉണ്ടാകുമ്പോൾ|ഉള്ളപ്പോൾ|ദയവായി|ഈ|ഇത്|ഇതിന്റെ|ഇതിൽ|ഒരു|എന്ന്|അലേർട്ട്|മെസേജ്|ചെയ്യുക|ചെയ്യൂ|ആണെങ്കിൽ|ഞാൻ|പറ്റുമ്പോൾ|പറ്റിയാൽ|കഴിയുമ്പോൾ|കഴിഞ്ഞാൽ|ആയി",
  thing: "പേജ്|പേജിൽ|പേജിലെ|വെബ്സൈറ്റ്|വെബ്സൈറ്റിൽ|വെബ്‌സൈറ്റ്|സൈറ്റ്|സൈറ്റിൽ|സാധനം|ഉൽപ്പന്നം|പ്രോഡക്റ്റ്", some: "എന്തെങ്കിലും|ഏതെങ്കിലും",
  change: "മാറ്റമുണ്ടായാൽ|മാറ്റമുണ്ടെങ്കിൽ|മാറ്റം വന്നാൽ|മാറിയാലും|മാറിയാൽ|മാറുമ്പോൾ|മാറുകയാണെങ്കിൽ|മാറ്റം|മാറ്റങ്ങൾ|അപ്ഡേറ്റ്|അപ്‌ഡേറ്റ്|ചേഞ്ച്", price: "വില|വിലയിൽ|റേറ്റ്|പ്രൈസ്|നിരക്ക്",
  drop: "കുറഞ്ഞാ|കുറഞ്ഞാല്|കുറഞ്ഞാലും|കുറഞ്ഞാൽ|കുറയുമ്പോൾ|കുറയുകയാണെങ്കിൽ|കുറഞ്ഞ|കുറവ്|താഴ്ന്നാൽ|ഇടിഞ്ഞാൽ|ഡ്രോപ്പ്", cheap: "വിലക്കുറവ്|കിഴിവ്|ഡിസ്കൗണ്ട്",
  under: "# യ്ക്കോ|# ത്തിൽ താഴെയായാൽ|# ൽ താഴെയായാൽ|# യിൽ താഴെയായാൽ|# ൽ താഴെ ആയാൽ|# ൽ താഴെ|# യിൽ താഴെ|# ത്തിൽ താഴെ|# ൽ കുറഞ്ഞാൽ|# യിൽ കുറഞ്ഞാൽ|# യിൽ കുറവ്*|# ൽ കുറവ്*|# ന് താഴെ|# യ്ക്ക് താഴെ|# യ്ക്ക്|# ക്ക്|# ആയി കുറഞ്ഞാൽ", less: "അതിൽ കുറവിനോ|അല്ലെങ്കിൽ കുറവ്*|അല്ലെങ്കിൽ അതിൽ കുറവ്*|അല്ലെങ്കിൽ അതിൽ താഴെ", by: "", percent: "% ൽ കൂടുതൽ|കുറഞ്ഞത് %",
  stock: "ലഭ്യമായാൽ|ലഭ്യമാകുമ്പോൾ|ലഭ്യമാണെങ്കിൽ|ലഭ്യം|ലഭിച്ചാൽ|കിട്ടുമ്പോൾ|കിട്ടിയാൽ|കിട്ടുമെങ്കിൽ|സ്റ്റോക്ക്|സ്റ്റോക്കിൽ|വാങ്ങാൻ|അവൈലബിൾ", back: "", size: "സൈസ്|സൈസിൽ|അളവ്|അളവിൽ",
  says: "എന്നത്|കാണിച്ചാൽ|കാണിക്കുമ്പോൾ|കണ്ടാൽ|കാണുമ്പോൾ|വാക്ക്|എന്ന|എഴുതിയാൽ|പ്രത്യക്ഷപ്പെട്ടാൽ|പ്രത്യക്ഷപ്പെടുമ്പോൾ", not: "ഇല്ല|ഇല്ലെങ്കിൽ|ഇല്ലാത്തപ്പോൾ|ഇല്ലാതായാൽ|ഇല്ലാതാകുമ്പോൾ", gone: "പോയാൽ|പോകുമ്പോൾ|നീക്കിയാൽ|മാഞ്ഞാൽ|അപ്രത്യക്ഷ*",
  detail: "സമയത്തിൽ|സമയമോ|പ്ലാറ്റ്‌ഫോമോ|ഗേറ്റോ|നിലയോ|സമയം|ഗേറ്റ്|പ്ലാറ്റ്ഫോം|പ്ലാറ്റ്‌ഫോം|സ്റ്റാറ്റസ്|നില|ടൈം", or: "അല്ലെങ്കിൽ|അഥവാ",
  moves: "", rise: "കൂടിയാൽ|കൂടിയാലും|കൂടുമ്പോൾ", again: "വീണ്ടും|തിരികെ", over: "# ൽ കൂടുതൽ|# യിൽ കൂടുതൽ|# ന് മുകളിൽ|# യ്ക്ക് മുകളിൽ", owner: "ഓർഡർ|ഓർഡറിന്റെ|ട്രെയിനിന്റെ|ട്രെയിൻ|വിമാനത്തിന്റെ|പാഴ്സൽ",
};
const pa: AskWords = {
  fill: "ਜੀ|ਯਾਰ|ਵੀਰੇ|ਭਾਜੀ|ਜ਼ਰੂਰ|ਹਰ|ਹਰ ਵਾਰ|ਧੰਨਵਾਦ|ਛੇਤੀ|ਜਲਦੀ|ਦੱਸ ਦੇਣਾ|ਦੇਈਂ|ਨਜ਼ਰ ਰੱਖੋ|ਰੱਖੋ|ਰੱਖਣਾ|ਮੇਰਾ|ਮੇਰੇ|ਦੋਵੇਂ|ਮੈਨੂੰ|ਸਾਨੂੰ|ਦੱਸੋ|ਦੱਸ|ਦੱਸਣਾ|ਦੱਸਿਓ|ਦੱਸੀਂ|ਦੱਸਿਆ|ਦਿਓ|ਦੇਣਾ|ਦੇਵੋ|ਦੇ|ਸੂਚਿਤ|ਕਰੋ|ਕਰਨਾ|ਕਰ|ਜਦੋਂ|ਜਦ|ਜੇ|ਜੇਕਰ|ਤਾਂ|ਵੀ|ਹੀ|ਇਹ|ਇਸ|ਇਸਦੀ|ਇਸਦਾ|ਦੀ|ਦਾ|ਨੂੰ|ਵਿੱਚ|ਵਿਚ|ਚ|ਤੇ|ਉੱਤੇ|ਉੱਤੋਂ|ਤੋਂ|ਹੋਵੇ|ਹੋ|ਹੋਣ|ਜਾਵੇ|ਜਾਏ|ਜਾਣ|ਆਵੇ|ਆ|ਆਏ|ਗਿਆ|ਗਈ|ਹੈ|ਕਿਰਪਾ|ਕਰਕੇ|ਪਲੀਜ਼|ਇੱਕ|ਵਾਰ|ਮੈਂ|ਸਕਾਂ|ਸਕੇ|ਅਲਰਟ|ਮੈਸੇਜ|ਹੁੰਦਾ|ਹੁੰਦੀ|ਲੱਗੇ|ਖ਼ਬਰ|ਤੁਰੰਤ",
  thing: "ਪੇਜ|ਪੰਨਾ|ਪੰਨੇ|ਸਫ਼ਾ|ਸਫ਼ੇ|ਵੈੱਬਸਾਈਟ|ਵੈਬਸਾਈਟ|ਸਾਈਟ|ਚੀਜ਼|ਸਮਾਨ|ਸਾਮਾਨ|ਉਤਪਾਦ|ਪ੍ਰੋਡਕਟ", some: "ਕੁਝ|ਕੋਈ|ਕੁੱਝ",
  change: "ਨਵਾਂ|ਨਵੀਂ|ਬਦਲੇ|ਬਦਲ|ਬਦਲਦੀ|ਬਦਲਦਾ|ਬਦਲਾਅ|ਤਬਦੀਲੀ|ਅਪਡੇਟ|ਅੱਪਡੇਟ|ਚੇਂਜ|ਕੁਝ ਨਵਾਂ", price: "ਕੀਮਤ|ਭਾਅ|ਮੁੱਲ|ਰੇਟ|ਪ੍ਰਾਈਸ", drop: "ਘਟੇ|ਘਟ|ਘੱਟ|ਘਟਦੀ|ਡਿੱਗੇ|ਡਿੱਗ|ਹੇਠਾਂ|ਥੱਲੇ|ਡ੍ਰੌਪ|ਡਰਾਪ", cheap: "ਸਸਤਾ|ਸਸਤੀ|ਸਸਤੇ|ਛੋਟ|ਡਿਸਕਾਊਂਟ",
  under: "# ਤੋਂ ਘੱਟ|# ਤੋਂ ਵੀ ਘੱਟ|# ਤੋਂ ਹੇਠਾਂ|# ਤੋਂ ਥੱਲੇ|# ਤੋਂ ਸਸਤ*|# ਤੱਕ|# ਵਿੱਚ|# ਵਿਚ|# ਚ|# ਤੇ|# ਦੀ|# ਦਾ", less: "ਜਾਂ ਘੱਟ|ਜਾਂ ਇਸ ਤੋਂ ਘੱਟ|ਜਾਂ ਉਸ ਤੋਂ ਘੱਟ", by: "# ਤੱਕ ਘੱਟ", percent: "ਘੱਟੋ ਘੱਟ %|% ਤੋਂ ਵੱਧ",
  stock: "ਉਪਲਬਧ|ਸਟਾਕ|ਮਿਲੇ|ਮਿਲ|ਮਿਲਣ|ਖਰੀਦ|ਖਰੀਦਣ|ਅਵੇਲੇਬਲ", back: "", size: "ਸਾਈਜ਼|ਸਾਇਜ਼|ਆਕਾਰ|ਨੰਬਰ",
  says: "ਆਉਂਦੇ|ਦਿਸਦੇ|ਦਿਖਦੇ|ਲਿਖਿਆ|ਦਿਖੇ|ਦਿਸੇ|ਦਿਖਾਵੇ|ਦਿਖਾਈ|ਸ਼ਬਦ|ਨਜ਼ਰ|ਦਿਖਾਏ", not: "ਨਹੀਂ|ਨਾ|ਨਹੀ", gone: "ਹਟ|ਹਟੇ|ਗਾਇਬ", detail: "ਸਮਾਂ|ਟਾਈਮ|ਗੇਟ|ਪਲੇਟਫਾਰਮ|ਸਥਿਤੀ|ਸਟੇਟਸ", or: "ਭਾਵੇਂ|ਚਾਹੇ|ਜਾਂ|ਅਤੇ",
  moves: "", rise: "ਵਧੇ|ਵਧ", again: "ਮੁੜ|ਫਿਰ|ਫੇਰ|ਦੁਬਾਰਾ|ਵਾਪਸ", over: "# ਤੋਂ ਵੱਧ|# ਤੋਂ ਉੱਪਰ", owner: "ਆਰਡਰ|ਪਾਰਸਲ|ਗੱਡੀ|ਟ੍ਰੇਨ|ਰੇਲ|ਫਲਾਈਟ|ਜਹਾਜ਼",
};
const ur: AskWords = {
  fill: "یار|بھائی|جی|ضرور|فرما|فرمائیں|دیجیے گا|دیجئے گا|ہر|ہر بار|شکریہ|جلدی|براہِ|آپ|وقت پر|بھی مجھے|نظر رکھیں|نظر رکھنا|رکھیں|رکھو|رکھنا|دونوں|صورتوں|میرا|میرے|ان|مجھے|ہمیں|بتاؤ|بتائیں|بتائیے|بتانا|بتا|دو|دیں|دینا|دیجیے|دیجئے|اطلاع|مطلع|خبر|کریں|کرو|کرنا|کر|کیجیے|جب|جیسے|ہی|بھی|اگر|تو|تب|کہ|کا|کی|کے|کو|میں|پر|پہ|سے|ہے|ہو|ہوں|ہوتے|ہونے|جائے|جائیں|ہوجائے|آئے|آ|آجائے|آتے|گا|گی|گیا|گئی|یہ|اس|اسکی|براہ|کرم|براے|مہربانی|پلیز|ایک|بار|فوری|فورا|الرٹ|میسج|بھیجیں|سکوں|سکیں|لگے|رہے|ہم",
  thing: "پیج|صفحہ|صفحے|ویب سائٹ|ویب|سائٹ|ویب سایٹ|چیز|پروڈکٹ|سامان|مصنوعات", some: "کچھ|کوئی", change: "نئی|نیا|اپ ڈیٹس|کوئی نئی|بدلے|بدل|تبدیلی|تبدیل|تبدیلیاں|اپڈیٹ|اپ ڈیٹ|چینج|کچھ نیا", price: "قیمت|قیمتیں|دام|ریٹ|پرائس",
  drop: "کم|کمی|گرے|گر|گھٹے|گھٹ|نیچے|ڈراپ", cheap: "سستا|سستی|سستے|رعایت|ڈسکاؤنٹ|چھوٹ", under: "# سے کم|# سے بھی کم|# سے نیچے|# کے اندر|# تک|# میں|# پر|# سے سست*|# کی|# کا", less: "یا کم|یا اس سے کم|یا اس سے بھی کم", by: "# تک کم|# کی کمی|# کی رعایت", percent: "کم از کم %|% سے زیادہ",
  stock: "آرڈر کر|دستیاب|اسٹاک|سٹاک|ملے|مل|ملنے|خرید|خریدنے|اویلیبل", back: "", size: "سائز|نمبر", says: "لکھا|لکھے|دکھے|دکھائے|دکھائی|نظر|لفظ|الفاظ|دکھ|ظاہر", not: "نہیں|نہ|نا", gone: "ہٹ|ہٹے|غائب|ہٹا",
  detail: "وقت میں|پلیٹ فارم نمبر|گیٹ نمبر|وقت|ٹائم|گیٹ|پلیٹ فارم|اسٹیٹس|سٹیٹس|ٹرمینل", or: "یا|اور",
  moves: "", rise: "بڑھے|بڑھ", again: "دوبارہ|پھر|واپس", over: "# سے زیادہ|# سے اوپر", owner: "آرڈر|پارسل|ٹرین|فلائٹ|گاڑی|پرواز",
};
export const ASK_LANGUAGES: Readonly<Record<string, AskWords>> = { de, fr, es, it, pt, nl, hi, ta, te, bn, mr, gu, kn, ml, pa, ur };

/**
 * Money as people write it in a sentence, by currency. An empty one is money whose country the word does not say (টাকা is Bangladesh's and
 * West Bengal's word, روپے India's and Pakistan's): it is then the page's own. What a language joins on to it stands behind it as a word.
 */
export const MONEY_WORDS: readonly (readonly [string, string])[] = [
  ["INR", "₹|rs|inr|rupees|rupee|rupaye|rupay|rupye|rupya|rupiya|रुपयों|रुपये|रुपए|रुपया|रुपय|रु|रू|रुपै|ரூபாய்|ரூபாயை|ரூபாய|ரூ|రూపాయలు|రూపాయల|రూపాయి|రూ|রুপির|রুপি|રૂપિયા|રૂપિયે|રૂ|રુપિયા|ರೂಪಾಯಿ|ರೂ|രൂപ|രൂ|ਰੁਪਏ|ਰੁਪਈਏ|ਰੁਪਿਆ|ਰੁਪਏ"],
  ["", "টাকা|টাকার|روپے|روپئے|روپیہ|روپوں|taka"], ["BDT", "৳|bdt"], ["PKR", "pkr"],
  ["EUR", "€|euros|euro|eur"], ["GBP", "£|gbp|pfund|libras"], ["$", "$|dollars|dollar|dolares|dollari|डॉलर|டாலர்|ডলার|డాలర్లు|డాలర్ల|ડોલર|ಡಾಲರ್|ഡോളർ|ਡਾਲਰ|ڈالر"], ["USD", "usd|us$"], ["BRL", "r$|brl|reais"], ["CHF", "chf|franken"], ["PLN", "zł|pln"], ["kr", "kr"], ["JPY", "¥"],
];
/** Thousands, lakhs and crores in words behind a number. A word of another script may take an ending. */
export const TIMES_WORDS: readonly (readonly [number, string])[] = [
  [1e3, "k|tausend|tsd|mil|mille|mila|duizend|hazar|hazaar|hajar|हजारां|हजार|ஆயிரத்து|ஆயிரம்|వేల|వేలు|হাজার|હજાર|ಸಾವಿರ|ആയിരം|ആയിര|ਹਜ਼ਾਰ|ہزار"],
  [1e5, "lakhs|lakh|lacs|lac|लाखां|लाख|லட்சத்து|லட்சம்|లక్షలు|లక్షల|లక్ష|লাখ|লক্ষ|લાખ|ಲಕ್ಷ|ലക്ഷം|ലക്ഷ|ਲੱਖ|لاکھ"],
  [1e7, "crores|crore|cr|करोड़|कोटी|கோடி|కోట్ల|కోటి|কোটি|કરોડ|ಕೋಟಿ|കോടി|ਕਰੋੜ|کروڑ"],
];
export const PERCENT_WORDS = "%|prozent|pour cent|por ciento|por cento|per cento|procent|percent|per cent|प्रतिशत|परसेंट|पर्सेंट|फीसदी|टक्क्यांनी|टक्के|टक्क्यां|சதவீதம்|சதவிகிதம்|சதவீத|శాతం|শতাংশ|পার্সেন্ট|ટકા|ಪ್ರತಿಶತ|ಪರ್ಸೆಂಟ್|ശതമാനം|ਫ਼ੀਸਦੀ|ਪ੍ਰਤੀਸ਼ਤ|فیصد";
/** Before its number, in Kannada and in Marathi's older style. */
export const PERCENT_BEFORE = "ಶೇಕಡಾ|ಶೇಕಡ|ಶೇ|शेकडा";
