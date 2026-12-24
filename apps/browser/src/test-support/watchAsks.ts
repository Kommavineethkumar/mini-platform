// What people write to have a page watched, in 16 languages (Hindi in both its scripts), and what it comes to. Written before the word lists were read and without
// them, so that they test the lists and do not repeat them. No native speaker has checked them: docs/design/watch-languages.md.
//
// "reader": Mini must not take it for something it can check itself. "bare": an amount or a percentage without a word for money, which
// is a price only on a page that sells something.
export const WATCH_ASKS: Readonly<Record<string, readonly string[]>> = {
  "de": String.raw`
    change | Sag mir Bescheid, wenn sich auf dieser Seite etwas ändert.
    change | Seite bitte im Auge behalten und bei jeder Änderung melden
    details | Gib mir Bescheid, sobald sich das Gleis oder die Abfahrtszeit ändert
    details | melde dich wenn sich der Status meiner Bestellung ändert
    says: Jetzt bewerben | Sag mir, wenn auf der Seite „Jetzt bewerben“ steht
    says: Anmeldung geöffnet | Bitte melden, sobald "Anmeldung geöffnet" auftaucht
    gone: Ausverkauft | Gib Bescheid, wenn »Ausverkauft« nicht mehr da steht
    gone: Wartungsarbeiten | Sobald „Wartungsarbeiten“ von der Seite verschwunden ist, kurz Bescheid geben
    drops | Sag Bescheid, wenn der Preis fällt
    drops | Ich hätte gern eine Nachricht, sobald das billiger wird
    drops 20% | Melde dich, wenn der Preis um 20 % sinkt
    drops 15% | Kannst du mir Bescheid geben, wenn es 15 Prozent günstiger wird?
    moves | Bitte informieren, wenn sich der Preis ändert
    moves | Egal ob teurer oder billiger, sag mir, wenn sich am Preis was tut
    under 1299.5 EUR | Sag mir Bescheid, wenn der Preis unter 1.299,50 € fällt
    under 80 EUR | wenn's höchstens 80 Euro kostet, bitte melden
    under 450 | Gib mir Bescheid, sobald es für 450 oder weniger zu haben ist
    stock | Sag mir, wenn das wieder verfügbar ist
    stock | Bescheid geben, sobald man es wieder kaufen kann
    stock M | Melde dich, wenn Größe M wieder auf Lager ist
    reader | Könntest du mir sagen, wann es die Schuhe wieder in 42 gibt?
    reader | Sag mir Bescheid, wenn der Preis steigt
    reader | Melde dich, wenn es 50 Euro billiger wird
    reader | Gib Bescheid, wenn der Preis über 200 € geht
    reader | Sag mir, wenn es ausverkauft ist
    reader | Nur melden, wenn der Preis unter 100 € liegt und Größe L da ist
    reader | Sag mir, wenn in der Liste ein blaues Fahrrad mit Korb auftaucht
    change | Sag mir Bescheid, wenn sich auf der Seite was ändert
    details | Sag Bescheid, wenn sich das Gleis ändert
    says: Anmeldung offen | Melde dich, wenn da „Anmeldung offen“ steht
    gone: Ausgebucht | Gib mir Bescheid, sobald „Ausgebucht“ nicht mehr da steht
    drops | sag mir wenn der Preis fällt
    drops | Bescheid geben, wenn es billiger wird
    drops 15% | Sag mir, wenn der Preis um 15 % sinkt
    moves | Sag mir, wenn sich der Preis ändert
    under 1299.9 EUR | wenn es unter 1.299,90 € kostet
    under 80 | Melde dich, wenn der Preis unter 80 fällt
    stock | Sag mir, wenn es wieder lieferbar ist
    stock 42 | wenn Größe 42 wieder da ist
    reader | Sag mir, wenn der Preis steigt
    reader | Sag Bescheid, wenn es 50 Euro billiger wird
    reader | Melde dich, wenn neue Stellen ausgeschrieben sind
    reader | Sag mir, wenn es unter 100 Euro kostet und in Größe L da ist
    reader | Wird der Preis noch fallen?
    reader | Sag mir Bescheid, wenn die Temperatur unter 5 Grad fällt
    reader | Erinnere mich morgen daran, die Schuhe zu kaufen
    change | sag bescheid wenn sich da was tut
    change | Bitte benachrichtigen Sie mich, sobald auf dieser Seite etwas geändert wurde.
    details | meld dich wenn sich das gleis ändert
    details | Könnten Sie mir bitte mitteilen, falls sich die Abflugzeit oder das Gate verschiebt?
    says: Anmeldung geöffnet | Bescheid geben, wenn „Anmeldung geöffnet“ auf der Seite steht
    gone: in Bearbeitung | sag mir wenn "in Bearbeitung" nicht mehr dasteht
    drops | wenns billiger wird pls sagen
    drops 20% | Info wenn Preis mind. 20% runter
    moves | Ich möchte gern über jede Preisänderung informiert werden, egal ob nach oben oder unten.
    under 450 EUR | bescheid sobald der preis unter 450€ liegt
    stock M | gibts das wieder in M? dann sofort melden
    reader | sag bescheid wenn der preis um 20 euro fällt
    reader | Melden, wenn es teurer wird
    reader | Bitte informieren Sie mich, wenn das Produkt ausverkauft ist.
    reader | wenn der blaue rucksack wieder da ist, nicht der schwarze
    reader | meld dich wenn jemand auf meinen Beitrag antwortet
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "fr": String.raw`
    change | Préviens-moi si quelque chose change sur cette page
    change | Pouvez-vous surveiller cette page et m'avertir dès qu'elle est modifiée ?
    details | Dis-moi si la porte d'embarquement ou l'heure de départ change
    details | préviens-moi quand le statut de ma commande change
    says: Inscriptions ouvertes | Préviens-moi quand la page affiche « Inscriptions ouvertes »
    says: Réserver | dès que tu vois "Réserver" sur la page, dis-le-moi
    gone: Complet | Avertis-moi quand «Complet» n'apparaît plus
    gone: Bientôt disponible | Dis-moi quand la mention “Bientôt disponible” aura disparu
    drops | Préviens-moi si le prix baisse
    drops | J'aimerais être averti dès que c'est moins cher
    drops 20% | Préviens-moi si le prix baisse de 20 %
    drops 30% | dis-moi quand le prix aura diminué de 30 pour cent
    moves | Préviens-moi si le prix change
    moves | Que le prix monte ou descende, tiens-moi au courant
    under 1299 EUR | Préviens-moi quand le prix passe sous 1 299 €
    under 75.5 EUR | Dis-moi si ça tombe à 75,50 euros ou moins
    bare under 400 | préviens-moi quand c'est à moins de 400
    stock | Préviens-moi quand c'est de nouveau en stock
    stock | Est-ce que tu peux me dire quand on pourra le racheter ?
    stock | dès que c'est à nouveau disponible, fais-moi signe
    stock M | Préviens-moi quand la taille M est de retour en stock
    stock 38 | dis-moi quand il y aura à nouveau du 38
    reader | Préviens-moi si le prix augmente
    reader | Dis-moi si le prix baisse de 50 €
    reader | Préviens-moi quand ça dépasse 200 euros
    reader | Dis-moi quand il n'y en a plus en stock
    reader | Préviens-moi quand la page ne change plus
    reader | Seulement si le prix passe sous 100 € et qu'il reste du L
    reader | Préviens-moi quand un appartement de trois pièces avec balcon apparaît dans la liste
    change | Préviens-moi si la page change
    details | dis-moi si la porte d'embarquement change
    says: Inscriptions ouvertes | Préviens-moi quand il y a marqué « Inscriptions ouvertes »
    gone: Complet | Dis-moi quand « Complet » n'est plus affiché
    drops | préviens-moi quand le prix baisse
    drops | dis-moi si ça devient moins cher
    drops 20% | Alerte-moi si le prix baisse de 20 %
    under 1500 EUR | Dis-moi quand ça passe sous les 1 500 €
    under 49.99 | si le prix descend à 49,99 ou moins
    stock 38 | dis-moi quand le 38 est de nouveau dispo
    reader | Dis-moi quand le prix baisse de 30 euros
    reader | Préviens-moi quand il n'y en a plus en stock
    reader | Dis-moi quand les résultats du bac sont sortis
    reader | Préviens-moi quand le match commence
    reader | Ne me préviens pas si le prix baisse
    reader | Dis-moi quand le modèle bleu est moins cher que le noir
    reader | Préviens-moi si ça dépasse 200 €
    change | préviens moi si ya du nouveau sur la page
    details | Pourriez-vous m'avertir si l'horaire du train change, s'il vous plaît ?
    details | alerte si changement de porte d'embarquement
    says: Résultats disponibles | dis-moi quand « Résultats disponibles » s'affiche
    gone: Complet | previens moi quand "Complet" disparait
    drops | dis moi qd ca baisse de prix
    reader | alerte si -30% sur le prix
    moves | Je souhaiterais être prévenue à chaque fois que le prix bouge, à la hausse comme à la baisse.
    under 80 EUR | tiens moi au courant si le prix passe sous les 80 €
    stock | Merci de me prévenir dès que cet article sera de nouveau en stock.
    stock 38 | dispo en taille 38 = tu me dis
    reader | préviens-moi si le prix augmente
    reader | dis moi quand ca baisse de 15 euros
    reader | Avertissez-moi lorsque l'article sera épuisé, je vous prie.
    reader | quand c'est en stock et à moins de 50 €
    reader | c'est quoi le meilleur moment pour acheter ?
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "es": String.raw`
    change | Avísame si cambia algo en esta página
    change | ¿Puedes vigilar esta página y decirme cuando la actualicen?
    details | Avísame si cambia la puerta de embarque o la hora de salida
    details | dime cuando cambie el estado de mi pedido
    says: Inscripciones abiertas | Avísame cuando ponga «Inscripciones abiertas»
    says: Comprar entradas | en cuanto salga "Comprar entradas" en la página, avísame
    gone: Agotado | Avísame cuando ya no ponga "Agotado"
    gone: Próximamente | Dime cuando desaparezca “Próximamente” de la página
    drops | Avísame si baja de precio
    drops | quiero saber cuándo está más barato
    drops 20% | Avísame cuando el precio baje un 20 %
    drops 15% | Me avisas si se rebaja un 15 por ciento, por favor
    moves | Avísame si cambia el precio
    moves | Tanto si sube como si baja el precio, dímelo
    under 1299.5 EUR | Avísame cuando cueste menos de 1.299,50 €
    under 60 EUR | dime si se pone a 60 euros o menos
    under 350 USD | Avísame cuando baje de US$350
    stock | Avísame cuando vuelva a estar disponible
    stock | En cuanto se pueda volver a comprar, dímelo por favor
    stock M | Avísame cuando haya otra vez talla M
    stock 42 | dime cuando repongan el número 42
    reader | Avísame si sube el precio
    reader | Avísame si el precio baja 50 euros
    reader | Dime si pasa de 200 €
    reader | Avísame cuando se agote
    reader | ¿Qué hay de nuevo en esta página?
    reader | Avísame solo si baja de 100 € y además hay talla L
    reader | Avísame cuando la página deje de cambiar
    change | Avísame si cambia algo en la página
    details | avísame si cambia la puerta de embarque
    says: Entradas disponibles | Avísame cuando ponga "Entradas disponibles"
    gone: Agotado | Avísame cuando ya no aparezca "Agotado"
    drops | avísame cuando baje el precio
    drops | dime si se pone más barato
    bare drops 10% | Avísame si baja un 10 %
    under 350 EUR | avísame cuando cueste menos de 350 euros
    bare under 1200 | si baja de 1.200
    stock | Avísame cuando vuelva a haber stock
    stock S | avísame cuando haya talla S
    reader | Avísame cuando baje 20 euros
    reader | Dime cuándo se agota
    reader | Avísame cuando publiquen nuevas ofertas de trabajo
    reader | ¿Cuándo suele bajar el precio?
    reader | Avísame cuando salgan las notas
    reader | Avísame si baja de 100 euros o si vuelve la talla M
    reader | Recuérdame comprar las entradas el viernes
    change | avísame si cambia algo aqui
    change | Le agradecería que me avisara cuando actualicen esta página.
    details | avisa si cambian la puerta de embarque
    says: Plazas disponibles | avísame cuando ponga "Plazas disponibles"
    gone: Próximamente | dime cuando ya no salga «Próximamente»
    drops | avisame si baja d precio porfa
    drops 25% | aviso cuando el precio baje un 25 %
    moves | cualquier cambio de precio me lo dices
    under 120 EUR | Quisiera que me avise cuando el precio sea de 120 euros o menos, por favor.
    stock | dime cuando vuelva a haber stock
    stock L | avisame cuando este otra vez en talla L
    reader | avisa si sube el precio
    reader | avísame cuando cueste más de 200 euros
    reader | dime cuando baje 10 euros
    reader | Avíseme cuando se agoten las entradas, por favor.
    reader | avísame cuando publiquen un capítulo nuevo
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "it": String.raw`
    change | Avvisami se cambia qualcosa su questa pagina
    change | Potresti tenere d'occhio questa pagina e dirmi quando viene aggiornata?
    details | Fammi sapere se cambia il binario o l'orario del treno
    details | dimmi quando cambia lo stato della spedizione
    says: Iscrizioni aperte | Avvisami quando compare «Iscrizioni aperte»
    says: Acquista ora | dimmi quando sulla pagina c'è scritto "Acquista ora"
    gone: Esaurito | Avvisami quando la scritta "Esaurito" non c'è più
    gone: In manutenzione | Quando sparisce “In manutenzione” fammi sapere
    drops | Avvisami quando scende il prezzo
    drops | se costa di meno scrivimi
    drops 20% | Avvisami se il prezzo cala del 20%
    drops 30% | Fammi sapere quando il prezzo si abbassa del 30 per cento
    moves | Avvisami se il prezzo cambia
    moves | Fammi sapere ogni variazione di prezzo, in su o in giù
    under 1299.5 EUR | Avvisami quando il prezzo scende sotto i 1.299,50 €
    under 80 EUR | dimmi se arriva a 80 euro o meno
    under 450 | Mi avvisi quando costa meno di 450?
    stock | Avvisami quando torna disponibile
    stock | Fammi sapere appena si può comprare di nuovo
    stock M | Avvisami quando torna disponibile la taglia M
    stock 42 | quando c'è di nuovo il 42 fammi sapere
    reader | Avvisami se il prezzo aumenta
    reader | Dimmi se il prezzo cala di 50 euro
    reader | Fammi sapere quando il prezzo supera i 200 €
    reader | Avvisami quando è esaurito
    reader | Avvisami quando la pagina smette di cambiare
    reader | Avvisami solo se scende sotto i 100 € e c'è la taglia L
    change | Avvisami se cambia qualcosa nella pagina
    details | Dimmi se cambia il binario
    says: Iscrizioni aperte | Avvisami quando compare "Iscrizioni aperte"
    gone: Esaurito | avvisami quando non c'è più scritto "Esaurito"
    drops | avvisami quando il prezzo scende
    drops | dimmi quando costa meno
    drops 25% | Avvisami se il prezzo cala del 25%
    moves | Fammi sapere se il prezzo cambia
    under 899 EUR | avvisami se scende sotto gli 899 €
    bare under 60 | dimmi quando arriva a 60 o meno
    stock L | Fammi sapere quando torna la taglia L
    reader | Avvisami quando scende di 40 euro
    reader | Dimmi quando finiscono le scorte
    reader | Avvisami quando escono i risultati del concorso
    reader | Avvisami quando inizia la partita
    reader | Dimmi quando la temperatura scende sotto i 10 gradi
    reader | Conviene aspettare che il prezzo scenda?
    reader | Avvisami se costa più di 500 euro
    change | fammi sapere se cambia qualcosa
    details | dimmi se cambia il binario
    details | Vorrei essere avvisato se l'orario di partenza subisce variazioni, grazie.
    says: Iscrizioni aperte | avvisami quando compare "Iscrizioni aperte"
    gone: Non disponibile | avvisa quando sparisce la scritta "Non disponibile"
    drops | dimmelo se cala il prezzo
    drops 10% | avviso se il prezzo scende del 10%
    moves | avvisami ogni volta ke cambia il prezzo
    under 35 EUR | scrivimi quando il prezzo e sotto i 35 euro
    stock | Potrebbe cortesemente avvisarmi quando l'articolo torna disponibile?
    stock S | quando torna la taglia S dimmelo
    reader | avvisami se il prezzo sale
    reader | dimmi quando scende di 30 euro
    reader | avvisami quando è tutto esaurito
    reader | avvisa se torna la felpa verde, le altre no
    reader | dimmi quando la spedizione diventa gratuita
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "pt": String.raw`
    change | Me avisa se mudar alguma coisa nesta página
    change | Avise-me quando houver alterações nesta página, por favor
    details | Me avisa se mudar o portão ou o horário do voo
    details | avisa quando o status do pedido mudar
    says: Inscrições abertas | Me avise quando aparecer "Inscrições abertas" na página
    says: Comprar ingresso | assim que a página mostrar “Comprar ingresso”, me avisa
    gone: Esgotado | Avisa-me quando já não disser «Esgotado»
    gone: Em breve | Me avisa quando sumir o "Em breve"
    drops | Me avisa quando o preço baixar
    drops | quero saber quando ficar mais barato
    drops 20% | Me avisa se o preço cair 20%
    drops 15% | Você pode me avisar quando o preço baixar 15 por cento?
    moves | Me avisa se o preço mudar
    moves | Subindo ou descendo o preço, quero ser avisado
    under 1299.9 BRL | Me avisa quando ficar abaixo de R$ 1.299,90
    under 2000 BRL | avisa se chegar a 2 mil reais ou menos
    under 350 EUR | Avise-me quando custar menos de 350 €
    stock | Me avisa quando voltar ao estoque
    stock | Avise-me quando estiver novamente disponível
    stock | assim que der pra comprar de novo me fala
    stock M | Me avisa quando tiver tamanho M de novo
    stock 38 | Avisa quando o 38 voltar ao estoque
    reader | Me avisa se o preço subir
    reader | Me avisa se o preço cair 50 reais
    reader | Avisa quando passar de R$ 200
    reader | Me avisa quando esgotar
    reader | O que mudou nesta página?
    reader | Só me avisa se ficar abaixo de R$ 100 e tiver tamanho G
    reader | Me avisa quando aparecer um apartamento de dois quartos na lista
    change | Me avisa se mudar alguma coisa na página
    details | me avisa se o portão de embarque mudar
    says: Inscrições abertas | Me avise quando aparecer "Inscrições abertas"
    gone: Esgotado | Avisa-me quando já não disser "Esgotado"
    drops | me avisa quando o preço cair
    drops | avisa quando ficar mais barato
    drops 30% | Me avisa se o preço cair 30%
    moves | Me avise se o preço mudar
    under 2499.9 BRL | me avisa quando estiver abaixo de R$ 2.499,90
    bare under 150 | avisa-me se baixar dos 150
    stock 40 | me avisa quando tiver o tamanho 40 de novo
    reader | Me avisa quando cair 200 reais
    reader | Me avisa quando abrirem novas vagas de emprego
    reader | Me avisa quando sair o resultado do Enem
    reader | Me avisa quando o jogo começar
    reader | Me avisa quando o iPhone 15 da lista ficar mais barato
    reader | Me lembra de comprar isso amanhã
    change | me avisa se mudar alguma coisa na pagina
    details | avisa se mudar o portão de embarque
    details | Gostaria de ser informada caso o horário do voo seja alterado.
    says: Inscrições abertas | me avisa qdo aparecer "Inscrições abertas"
    gone: Em manutenção | avise quando "Em manutenção" sair da página
    drops | me fala se ficar mais barato
    drops 15% | avisar se o preço cair 15%
    moves | Por favor, avise-me sempre que o preço mudar, seja para mais ou para menos.
    under 2000 BRL | me avisa quando o preço estiver abaixo de R$ 2.000
    stock | avisa qdo voltar pro estoque
    stock G | tem no tamanho G de novo? me avisa
    reader | avisa se o preço subir
    reader | me avisa quando baixar 50 reais
    reader | Avise-me quando esgotar, por gentileza.
    reader | se baixar o preço e tiver frete grátis me avisa
    reader | vale a pena comprar agora?
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "nl": String.raw`
    change | Laat me weten als er iets verandert op deze pagina
    change | Kun je deze pagina in de gaten houden en het melden als er iets wijzigt?
    details | Geef een seintje als het spoor of de vertrektijd verandert
    details | laat het weten zodra de status van mijn bestelling verandert
    says: Inschrijving geopend | Laat me weten wanneer er "Inschrijving geopend" op de pagina staat
    says: Nu bestellen | zodra ‘Nu bestellen’ verschijnt graag een berichtje
    gone: Uitverkocht | Waarschuw me als "Uitverkocht" er niet meer staat
    gone: Binnenkort | Laat het me weten als “Binnenkort” van de pagina verdwenen is
    drops | Laat me weten als de prijs daalt
    drops | ik wil het graag horen als het goedkoper wordt
    drops 20% | Geef me een seintje als de prijs met 20% daalt
    drops 15% | Kun je me waarschuwen als het 15 procent goedkoper is?
    moves | Laat me weten als de prijs verandert
    moves | Of de prijs nou omhoog of omlaag gaat, ik wil het weten
    under 1299.5 EUR | Laat me weten als de prijs onder € 1.299,50 komt
    under 80 EUR | geef een seintje als het 80 euro of minder kost
    bare under 450 | Waarschuw me zodra het minder dan 450 is
    stock | Laat me weten als het weer op voorraad is
    stock | zodra je het weer kunt kopen graag een berichtje
    stock M | Laat me weten als maat M weer leverbaar is
    stock 42 | Kun je het zeggen als ze die schoenen weer in 42 hebben?
    reader | Laat me weten als de prijs stijgt
    reader | Laat me weten als het 50 euro goedkoper wordt
    reader | Waarschuw me als de prijs boven de 200 euro komt
    reader | Laat het weten als het uitverkocht is
    reader | Laat me weten als de pagina niet meer verandert
    reader | Alleen melden als het onder de € 100 is én maat L er is
    reader | Laat me weten als er een gele fiets tussen de advertenties staat
    change | Laat het me weten als er iets verandert op deze pagina
    details | laat weten als het spoor verandert
    says: Inschrijving geopend | Geef een seintje als er "Inschrijving geopend" staat
    gone: Uitverkocht | Laat me weten als "Uitverkocht" er niet meer staat
    drops | laat me weten als de prijs daalt
    drops | zeg het als het goedkoper wordt
    drops 10% | Waarschuw me als de prijs 10% zakt
    moves | Laat het weten als de prijs verandert
    under 250 EUR | als het onder de €250 komt
    under 1100 | Geef een seintje als de prijs 1.100 of lager is
    stock M | seintje als maat M er weer is
    reader | Laat me weten als het 25 euro goedkoper wordt
    reader | Zeg het als het uitverkocht is
    reader | Laat me weten als er nieuwe vacatures op staan
    reader | Laat me weten als de uitslag bekend is
    reader | Laat me weten als het kouder wordt dan 0 graden
    reader | Ik hoef het niet te weten als de prijs daalt
    reader | Laat me weten als maat 39 er weer is en onder de 80 euro kost
    change | laat ff weten als er iets verandert
    change | Wilt u mij een bericht sturen zodra deze pagina is bijgewerkt?
    details | seintje als het spoor wijzigt
    says: Inschrijving geopend | geef een seintje als er "Inschrijving geopend" staat
    gone: Uitgesteld | meld het als "Uitgesteld" er niet meer staat
    drops | zeg t als ie goedkoper wordt
    drops 20% | melding bij 20% prijsdaling
    moves | laat het weten als de prijs verandert, omhoog of omlaag maakt niet uit
    under 60 EUR | app me als de prijs onder de 60 euro komt
    stock | Ik zou graag een bericht ontvangen wanneer dit artikel weer op voorraad is.
    stock XL | weer in maat XL? laat weten
    reader | waarschuw me als het duurder wordt
    reader | laat weten als er 25 euro af gaat
    reader | zeg het als het uitverkocht is
    reader | alleen als de rode weer leverbaar is, de blauwe hoef ik niet
    reader | laat weten als mijn bestelling verzonden is en hij in Utrecht ligt
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "hi": String.raw`
    change | इस पेज पर कुछ भी बदले तो मुझे बता देना
    change | कृपया इस पेज पर नज़र रखें और कोई भी बदलाव होने पर मुझे सूचित करें
    change | इस page पर कोई नया update आए तो बताना
    details | ट्रेन का समय या प्लेटफॉर्म बदले तो तुरंत बताना
    details | जब ऑर्डर का स्टेटस बदले तो मुझे बता दीजिए
    says: आवेदन शुरू | जब पेज पर "आवेदन शुरू" लिखा आए तो बताइए
    says: Book Now | ‘Book Now’ दिखते ही मुझे बता देना
    gone: Sold Out | "Sold Out" हट जाए तो बताना
    gone: जल्द आ रहा है | जब पेज से “जल्द आ रहा है” हट जाए तब मुझे सूचित करें
    drops | दाम कम हो तो बताना
    drops | जैसे ही प्राइस गिरे मुझे मैसेज कर देना
    drops 20% | कीमत 20% कम हो जाए तो मुझे बता दीजिए
    drops 15% | दाम में १५ प्रतिशत की गिरावट आए तो बताएं
    moves | कीमत बदले तो मुझे बताना
    moves | price बढ़े या घटे, दोनों में बता देना
    under 50000 INR | जब कीमत ₹50,000 से कम हो जाए तो बताइए
    under 200000 INR | दाम 2 लाख रुपये से नीचे आए तो बता देना
    under 999 | 999 या उससे कम में मिले तो बताना
    stock | ये वापस स्टॉक में आए तो बता देना
    stock | जब यह दोबारा उपलब्ध हो तो कृपया सूचित करें
    stock | फिर से available हो तो मुझे बताना
    stock M | M साइज़ वापस आए तो बताना
    stock 8 | जब 8 नंबर का साइज़ फिर से स्टॉक में आ जाए तो बता दीजिए
    reader | कीमत बढ़ जाए तो बताना
    reader | दाम 200 रुपये कम हो जाए तो बताना
    reader | अगर प्राइस 5,000 से ऊपर जाए तो बता देना
    reader | जब स्टॉक खत्म हो जाए तो मुझे बताना
    reader | इस पेज पर नया क्या है?
    reader | दाम 3000 से कम हो और L साइज़ भी मिल रहा हो, तभी बताना
    reader | जब पेज बदलना बंद हो जाए तब बताना
    change | पेज पर कुछ भी बदले तो बताना
    details | प्लेटफॉर्म नंबर बदले तो बता देना
    says: Registration Open | जब "Registration Open" लिखा आए तो बताना
    gone: बिक गया | जब "बिक गया" हट जाए तो बता देना
    drops | जब price drop हो तो मुझे बताओ
    drops 10% | कीमत 10% कम हो जाए तो बताना
    moves | कीमत बदले तो बताना
    under 5000 INR | जब ₹5,000 से कम हो जाए तो बताना
    bare under 1500 | अगर 1500 से नीचे जाए तो बता देना
    stock | जब वापस स्टॉक में आए तो बताना
    stock M | M साइज़ फिर से available हो तो बताना
    reader | दाम बढ़े तो बताना
    reader | जब कीमत 200 रुपये कम हो जाए तो बताना
    reader | जब स्टॉक खत्म हो जाए तो बताना
    reader | नई नौकरी निकले तो बताना
    reader | जब result आ जाए तो बताना
    reader | मैच शुरू हो तो बता देना
    reader | क्या दाम और कम होगा?
    reader | तापमान 20 से नीचे जाए तो बताना
    change | पेज पर कुछ भी बदले तो बता देना
    details | ट्रेन का प्लेटफॉर्म बदले तो बताना
    details | कृपया मुझे सूचित करें यदि उड़ान के समय में कोई परिवर्तन हो।
    says: परिणाम घोषित | जब "परिणाम घोषित" लिखा आए तब बताओ
    gone: जल्द आ रहा है | "जल्द आ रहा है" हट जाए तो बता देना
    drops | सस्ता हो तो बता देना यार
    drops 20% | दाम 20% कम होने पर सूचना
    moves | कीमत में कोई भी बदलाव हो, बढ़े या घटे, मुझे बताइए
    under 1500 INR | जब कीमत ₹1,500 से कम हो जाए तो बताना
    stock | जब यह सामान दोबारा स्टॉक में आ जाए तो कृपया मुझे सूचित कर दीजिएगा।
    stock M | M साइज वापस आए तो बताना
    reader | दाम बढ़ जाए तो बताना
    reader | कीमत 500 रुपये कम हो तो बताओ
    reader | जब सारे टिकट बिक जाएं तब बताना
    reader | नीली वाली शर्ट वापस आए तो बताना, बाकी नहीं
    reader | इसको कब खरीदना ठीक रहेगा?
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "hi-Latn": String.raw`
    change | is page pe kuch bhi change ho to bata dena
    change | Page par nazar rakhna, koi update aaye to mujhe batao
    details | train ka time ya platform change ho to turant batana
    details | Order ka status badle to mujhe bata dijiye
    says: Book Now | Jab page par "Book Now" aa jaye tab batana
    says: Registration Open | page pe 'Registration Open' dikhe to msg kar dena
    gone: Sold Out | "Sold Out" hat jaye to bata dena
    gone: Coming Soon | jab “Coming Soon” page se hat jaye tab mujhe batao
    drops | price kam ho to batana
    drops | Jaise hi sasta ho jaye mujhe bata dena please
    drops 20% | Price 20% kam ho jaye to batana
    drops 10% | agar daam 10 percent gire to mujhe bata dena
    moves | price change ho to bata dena
    moves | Rate badhe ya ghate, dono case me batana
    under 50000 INR | Jab price 50,000 rupees se kam ho jaye to batana
    bare under 200000 | 2 lakh ke andar aaye to bata dena
    under 1499 INR | Rs 1499 ya usse kam me mile to batao
    stock | wapas stock me aaye to bata dena
    stock | Jab ye phir se available ho to mujhe batana
    stock M | M size wapas aaye to batana
    stock 9 | size 9 stock me aa jaye to bata dena bhai
    reader | price badh jaye to batana
    reader | agar price 200 rupees kam ho jaye to bata dena
    reader | 5000 se upar jaye to batana
    reader | Jab out of stock ho jaye tab batana
    reader | page me naya kya hai?
    reader | price 3000 se kam ho aur L size bhi ho tabhi batana
    reader | list me jab blue wali cycle aaye tab batana
    change | page pe kuch bhi change ho to batana
    details | gate change ho to bata dena
    says: Booking Open | jab "Booking Open" likha aaye tab batana
    gone: Sold Out | jab "Sold Out" hat jaye to bata dena
    drops | sasta ho jaye to bata dena
    bare drops 20% | 20% kam ho jaye to batao
    moves | price change ho to batana
    under 12000 INR | jab 12,000 rupaye se kam ho jaye to batana
    bare under 999 | 999 ke neeche aaye to bata dena
    stock | jab wapas stock me aaye to batana
    stock 8 | size 8 wapas aa jaye to batana
    reader | price badhe to batana
    reader | 500 rupaye kam ho jaye to batana
    reader | out of stock ho jaye to batana
    reader | nayi vacancy aaye to batana
    reader | jab result aa jaye to bata dena
    reader | match shuru ho to batana
    reader | price kab kam hoga?
    reader | price kam ho to mat batana
    change | kuch bhi change ho page pe to bata dena
    change | Agar is page par koi naya update aaye to kripya mujhe suchit kar dijiyega.
    details | flight ka gate badle to batana
    says: Admit card released | jab "Admit card released" likha aaye tab batana
    gone: Coming soon | "Coming soon" hat jaye to msg krna
    drops | sasta ho to bta dena bhai
    drops 30% | price 30% gire to alert
    moves | price me koi bhi change ho upar ya niche batao
    under 999 INR | jab price 999 rupaye ya usse kam ho to batana
    stock | wapas stock me aaye to bolna
    stock 9 | size 9 wapas aaya to turant batao
    reader | mehenga ho jaye to batana
    reader | jab daam 200 rupaye gir jaye tab batana
    reader | sold out ho jaye to bata dena
    reader | stock me aaye aur 2000 se kam ho tabhi batana
    reader | koi naya review daale to batana
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "ta": String.raw`
    change | இந்தப் பக்கத்தில் ஏதாவது மாற்றம் வந்தால் சொல்லுங்கள்
    change | இந்த page-ல ஏதாவது update வந்தா சொல்லு
    details | ரயில் நேரமோ பிளாட்பார்மோ மாறினால் உடனே சொல்லுங்கள்
    details | ஆர்டர் ஸ்டேட்டஸ் மாறினா எனக்கு சொல்லு
    says: விண்ணப்பிக்கலாம் | பக்கத்தில் "விண்ணப்பிக்கலாம்" என்று வந்தால் சொல்லுங்கள்
    says: Book Now | 'Book Now'னு வந்ததும் எனக்கு சொல்லு
    gone: Sold Out | "Sold Out"னு போட்டிருக்கறது போயிடுச்சுன்னா சொல்லு
    gone: விரைவில் | “விரைவில்” என்ற வார்த்தை பக்கத்தில் இல்லை என்றால் தெரியப்படுத்துங்கள்
    drops | விலை குறைந்தால் சொல்லுங்கள்
    drops | price கம்மி ஆனா எனக்கு ஒரு மெசேஜ் பண்ணு
    drops 20% | விலை 20% குறைந்தால் எனக்குத் தெரியப்படுத்துங்கள்
    drops 10% | விலை 10 சதவீதம் குறைஞ்சா சொல்லுங்க
    moves | விலை மாறினால் எனக்குச் சொல்லுங்கள்
    moves | விலை ஏறினாலும் இறங்கினாலும் சொல்லுங்க
    under 50000 INR | விலை ₹50,000-க்குக் கீழே வந்தால் சொல்லுங்கள்
    under 200000 INR | 2 லட்சம் ரூபாய்க்குள்ள வந்தா சொல்லுங்க
    under 999 | ரேட் 999க்கு கீழ வந்தா சொல்லு
    stock | இது மறுபடியும் ஸ்டாக் வந்தா சொல்லு
    stock | இந்தப் பொருள் மீண்டும் கிடைக்கும்போது தெரியப்படுத்துங்கள்
    stock | திரும்ப available ஆனதும் சொல்லுங்க
    stock M | M சைஸ் மறுபடி வந்தா சொல்லுங்க
    stock 8 | சைஸ் 8 ஸ்டாக் வந்ததும் எனக்கு சொல்லு
    reader | விலை ஏறினால் சொல்லுங்கள்
    reader | விலை 200 ரூபாய் குறைந்தால் சொல்லுங்கள்
    reader | 5,000 ரூபாய்க்கு மேல போனா சொல்லு
    reader | ஸ்டாக் தீர்ந்து போனால் சொல்லுங்கள்
    reader | இந்தப் பக்கத்தில் புதுசா என்ன இருக்கு?
    reader | விலை 1000க்கு கீழ வந்து L சைஸும் இருந்தா மட்டும் சொல்லு
    reader | லிஸ்ட்ல நீல கலர் சைக்கிள் வந்தா மட்டும் சொல்லு
    change | இந்த பக்கத்தில் ஏதாவது மாறினால் சொல்லு
    details | பிளாட்பாரம் மாறினால் சொல்லுங்க
    says: விண்ணப்பிக்கலாம் | "விண்ணப்பிக்கலாம்" என்று வந்தால் சொல்லு
    gone: Sold Out | "Sold Out" போய்விட்டால் சொல்லுங்கள்
    drops | விலை குறைந்தால் சொல்லு
    drops | price குறைஞ்சா சொல்லுங்க
    drops 15% | விலை 15% குறைந்தால் சொல்லுங்கள்
    moves | விலை மாறினால் சொல்லு
    under 3000 INR | ₹3,000க்கு கீழே வந்தால் சொல்லு
    under 750 | விலை 750க்கு கீழ் போனால் சொல்லுங்கள்
    stock | மறுபடியும் stockல வந்தா சொல்லு
    stock L | L சைஸ் மீண்டும் கிடைத்தால் சொல்லுங்கள்
    reader | விலை ஏறினால் சொல்லு
    reader | விலை 200 ரூபாய் குறைந்தால் சொல்லு
    reader | ஸ்டாக் தீர்ந்துவிட்டால் சொல்லு
    reader | புது வேலை வாய்ப்பு வந்தால் சொல்லுங்கள்
    reader | ரிசல்ட் வந்ததும் சொல்லு
    reader | மேட்ச் ஆரம்பித்தால் சொல்லு
    reader | விலை எப்போ குறையும்?
    reader | நாளைக்கு இதை வாங்க ஞாபகப்படுத்து
    change | இந்த பக்கத்துல ஏதாவது மாறினா சொல்லு
    details | ரயில் பிளாட்பாரம் மாறினா சொல்லுங்க
    details | விமானம் புறப்படும் நேரம் மாறினால் தயவுசெய்து எனக்குத் தெரிவிக்கவும்.
    says: முடிவுகள் வெளியீடு | "முடிவுகள் வெளியீடு" என்று வந்தால் சொல்லவும்
    gone: விரைவில் | "விரைவில்" என்ற வார்த்தை போயிடுச்சுனா சொல்லு
    drops | விலை குறைஞ்சா சொல்லு
    drops 15% | விலை 15% குறைந்தால் தகவல்
    moves | விலையில் எந்த மாற்றம் வந்தாலும், கூடினாலும் குறைந்தாலும், எனக்குச் சொல்லுங்கள்
    under 3000 INR | விலை 3000 ரூபாய்க்கு கீழே வந்தா சொல்லு
    stock | இந்தப் பொருள் மீண்டும் கையிருப்பில் வந்ததும் எனக்குத் தெரியப்படுத்துங்கள்.
    stock L | L சைஸ் திரும்ப வந்தா சொல்லு
    reader | விலை ஏறினா சொல்லு
    reader | விலை 100 ரூபாய் குறைந்தால் சொல்லுங்கள்
    reader | எல்லாம் வித்து தீர்ந்துட்டா சொல்லு
    reader | சிவப்பு கலர் மட்டும் திரும்ப வந்தா சொல்லு, மத்தது வேண்டாம்
    reader | இதை இப்போ வாங்கலாமா?
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "te": String.raw`
    change | ఈ పేజీలో ఏదైనా మారితే నాకు చెప్పండి
    change | ఈ page లో ఏమైనా update వస్తే చెప్పు
    details | రైలు టైమ్ గానీ ప్లాట్‌ఫామ్ గానీ మారితే వెంటనే చెప్పండి
    details | ఆర్డర్ స్టేటస్ మారినప్పుడు నాకు చెప్పు
    says: దరఖాస్తులు ప్రారంభం | పేజీలో "దరఖాస్తులు ప్రారంభం" అని కనిపిస్తే చెప్పండి
    says: Book Now | 'Book Now' అని రాగానే నాకు చెప్పు
    gone: Sold Out | "Sold Out" అని తీసేస్తే చెప్పు
    gone: త్వరలో వస్తుంది | పేజీలో “త్వరలో వస్తుంది” అనేది లేకపోతే నాకు తెలియజేయండి
    drops | ధర తగ్గితే చెప్పండి
    drops | price తగ్గగానే నాకు మెసేజ్ చెయ్యి
    drops 20% | ధర 20% తగ్గితే నాకు చెప్పండి
    drops 15% | రేటు 15 శాతం తగ్గినప్పుడు తెలియజేయండి
    moves | ధర మారితే చెప్పండి
    moves | రేటు పెరిగినా తగ్గినా నాకు చెప్పు
    under 50000 INR | ధర ₹50,000 కంటే తక్కువైతే చెప్పండి
    under 200000 | రేటు 2 లక్షల లోపు వస్తే చెప్పు
    under 999 INR | ధర 999 రూపాయలు లేదా అంతకంటే తక్కువ ఉంటే చెప్పండి
    stock | ఇది మళ్లీ స్టాక్‌లోకి వస్తే చెప్పండి
    stock | మళ్ళీ available అయితే నాకు చెప్పు
    stock | తిరిగి అందుబాటులోకి వచ్చినప్పుడు దయచేసి తెలియజేయండి
    stock M | M సైజు మళ్లీ స్టాక్‌లోకి వచ్చినప్పుడు చెప్పండి
    stock 9 | size 9 దొరికితే వెంటనే చెప్పు
    reader | ధర పెరిగితే చెప్పండి
    reader | ధర 200 రూపాయలు తగ్గితే చెప్పు
    reader | ధర 5,000 దాటితే చెప్పండి
    reader | స్టాక్ అయిపోతే నాకు చెప్పు
    reader | ఈ పేజీలో కొత్తగా ఏముంది?
    reader | ధర 3000 లోపు ఉండి, L సైజు కూడా ఉంటేనే చెప్పు
    reader | లిస్ట్‌లో నీలం రంగు సైకిల్ వస్తే చెప్పు
    change | ఈ పేజీలో ఏదైనా మారితే చెప్పు
    details | ప్లాట్‌ఫాం మారితే చెప్పండి
    says: Apply Now | "Apply Now" అని కనిపిస్తే చెప్పు
    gone: అమ్ముడైపోయింది | "అమ్ముడైపోయింది" అని లేకపోతే చెప్పు
    drops | ధర తగ్గితే చెప్పు
    drops | price తగ్గినప్పుడు చెప్పండి
    drops 10% | ధర 10% తగ్గితే చెప్పండి
    moves | ధర మారితే చెప్పు
    under 20000 INR | 20,000 రూపాయల కంటే తక్కువ అయితే చెప్పు
    bare under 499 | 499 కంటే తగ్గితే చెప్పండి
    stock | మళ్ళీ స్టాక్‌లోకి వస్తే చెప్పు
    stock XL | XL సైజ్ మళ్ళీ available అయితే చెప్పు
    reader | ధర పెరిగితే చెప్పు
    reader | ధర 300 రూపాయలు తగ్గితే చెప్పు
    reader | స్టాక్ అయిపోతే చెప్పు
    reader | కొత్త ఉద్యోగాలు వస్తే చెప్పండి
    reader | రిజల్ట్స్ వచ్చినప్పుడు చెప్పు
    reader | మ్యాచ్ మొదలైతే చెప్పు
    reader | ధర తగ్గితే చెప్పొద్దు
    reader | ధర 1000 దాటితే చెప్పు
    change | ఈ పేజీలో ఏమైనా మారితే చెప్పు
    details | ట్రైన్ ప్లాట్‌ఫామ్ మారితే చెప్పు
    details | విమానం బయలుదేరే సమయం మారితే దయచేసి నాకు తెలియజేయండి.
    says: ఫలితాలు విడుదల | "ఫలితాలు విడుదల" అని కనిపిస్తే చెప్పండి
    gone: త్వరలో | "త్వరలో" అనే మాట పోగానే చెప్పు
    drops | రేటు తగ్గితే చెప్పు
    drops 25% | ధర 25% తగ్గితే అలర్ట్
    moves | ధర పెరిగినా తగ్గినా నాకు చెప్పండి
    under 5000 INR | ధర ₹5,000 కంటే తక్కువ అయితే చెప్పు
    stock | ఈ వస్తువు మళ్ళీ స్టాక్‌లోకి వచ్చినప్పుడు దయచేసి నాకు తెలియజేయగలరు.
    stock XL | XL సైజ్ మళ్ళీ వస్తే చెప్పు
    reader | ధర 300 రూపాయలు తగ్గితే చెప్పండి
    reader | స్టాక్‌లోకి వచ్చి ధర కూడా తగ్గితేనే చెప్పు
    reader | కొత్త ఎపిసోడ్ వస్తే చెప్పు
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "bn": String.raw`
    change | এই পেজে কিছু বদলালে আমাকে জানাবেন
    change | পাতাটায় একটু নজর রাখো, কোনো পরিবর্তন হলেই বলো
    change | এই page-এ নতুন কোনো update এলে জানিও
    details | ট্রেনের সময় বা প্ল্যাটফর্ম বদলালে সঙ্গে সঙ্গে জানিও
    details | অর্ডারের স্ট্যাটাস পাল্টালে আমাকে বলবেন
    says: আবেদন শুরু | পেজে "আবেদন শুরু" লেখা এলে জানাবেন
    says: Book Now | ‘Book Now’ দেখালেই আমাকে বলো
    gone: Sold Out | "Sold Out" লেখাটা উঠে গেলে জানিও
    gone: শীঘ্রই আসছে | পাতা থেকে “শীঘ্রই আসছে” কথাটা সরে গেলে আমাকে জানাবেন
    drops | দাম কমলে জানাবেন
    drops | price কমলেই একটা মেসেজ দিও
    drops 20% | দাম ২০% কমলে আমাকে জানাবেন
    drops 15% | দাম 15 শতাংশ কমে গেলে বলবেন
    moves | দাম বদলালে জানাবেন
    moves | দাম বাড়ুক বা কমুক, আমাকে জানিও
    under 50000 INR | দাম ₹৫০,০০০-এর নিচে নামলে জানাবেন
    under 200000 | দাম ২ লাখের মধ্যে এলে আমাকে বলো
    under 1200 BDT | দাম ৳১,২০০ বা তার কম হলে জানাবেন
    stock | এটা আবার স্টকে এলে জানাবেন
    stock | আবার কবে কিনতে পারব? পাওয়া গেলেই জানিও
    stock | আবার available হলে আমাকে বলো
    stock M | M সাইজ আবার স্টকে এলে জানাবেন
    stock 38 | 38 সাইজটা আবার পাওয়া গেলে বলো
    reader | দাম বাড়লে আমাকে জানাবেন
    reader | দাম ২০০ টাকা কমলে জানিও
    reader | দাম ৫০০০ টাকার বেশি হয়ে গেলে জানাবেন
    reader | স্টক শেষ হয়ে গেলে বলবেন
    reader | এই পেজে নতুন কী আছে?
    reader | দাম ৩০০০-এর কম হলে আর L সাইজ থাকলে তবেই জানাবেন
    reader | লিস্টে নীল রঙের সাইকেলটা এলে জানিও
    change | পেজে কিছু বদলালে জানিও
    details | প্ল্যাটফর্ম বদলালে জানাবেন
    says: আবেদন চলছে | "আবেদন চলছে" লেখা দেখালে জানিও
    gone: Sold Out | "Sold Out" লেখাটা চলে গেলে জানাবে
    drops | দাম কমলে জানিও
    drops | price কমলে বলো
    drops 20% | দাম ২০% কমলে জানাবেন
    moves | দাম বদলালে জানিও
    under 2500 INR | ₹2,500 এর নিচে নামলে জানিও
    under 800 | দাম ৮০০-র কম হলে বলো
    stock | আবার স্টকে এলে জানিও
    stock M | M সাইজ আবার পাওয়া গেলে জানাবেন
    reader | দাম বাড়লে জানিও
    reader | দাম ১০০ টাকা কমলে জানিও
    reader | স্টক শেষ হয়ে গেলে জানিও
    reader | নতুন চাকরির বিজ্ঞপ্তি এলে জানাবেন
    reader | রেজাল্ট বেরোলে জানিও
    reader | খেলা শুরু হলে বলো
    reader | দাম কি আরও কমবে?
    reader | দাম ৫০০ টাকার নিচে নামলে আর L সাইজ থাকলে জানিও
    change | পেজে কিছু বদলালে জানাস
    change | এই পাতায় কোনো পরিবর্তন হলে অনুগ্রহ করে আমাকে জানাবেন।
    details | ট্রেনের প্ল্যাটফর্ম বদলালে বলো
    says: ফলাফল প্রকাশিত | "ফলাফল প্রকাশিত" লেখা এলে জানাবেন
    gone: শীঘ্রই আসছে | "শীঘ্রই আসছে" লেখাটা উঠে গেলে বলিস
    drops | দাম কমলে বলিস তো
    drops 10% | দাম ১০% কমলে জানাও
    moves | দাম বাড়ুক বা কমুক, যেকোনো পরিবর্তন হলে জানাবেন
    under 800 | দাম ৮০০ র নিচে নামলে বোলো
    stock | জিনিসটি আবার স্টকে এলে দয়া করে আমাকে একটু জানাবেন।
    stock M | M সাইজ আবার এলে জানাও
    reader | দাম বেড়ে গেলে জানাও
    reader | দাম ২০০ টাকা কমলে জানাবেন
    reader | সব বিক্রি হয়ে গেলে বলো
    reader | শুধু লাল শাড়িটা আবার এলে বলবে, অন্যগুলো না
    reader | কেউ আমার প্রশ্নের উত্তর দিলে জানিও
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "mr": String.raw`
    change | या पेजवर काही बदल झाला तर मला सांगा
    change | ह्या page वर काही update आलं की सांग
    details | गाडीची वेळ किंवा प्लॅटफॉर्म बदलला तर लगेच कळवा
    details | ऑर्डरचं स्टेटस बदललं की मला सांग
    says: अर्ज सुरू | पेजवर "अर्ज सुरू" असं दिसलं की कळवा
    says: Book Now | ‘Book Now’ आलं की लगेच मला सांग
    gone: Sold Out | "Sold Out" निघून गेलं की सांग
    gone: लवकरच येत आहे | पेजवरून “लवकरच येत आहे” हे गेलं की कृपया कळवा
    drops | किंमत कमी झाली तर सांगा
    drops | price कमी झाली की मला message कर
    drops 20% | किंमत २०% ने कमी झाली तर कळवा
    drops 15% | भाव 15 टक्क्यांनी उतरला की सांग
    moves | किंमत बदलली तर मला सांगा
    moves | भाव वाढो किंवा कमी होवो, मला कळव
    under 50000 INR | किंमत ₹५०,००० च्या खाली आली तर सांगा
    under 200000 | किंमत 2 लाखांच्या आत आली की कळवा
    under 999 INR | ९९९ रुपये किंवा त्यापेक्षा कमी किंमत झाली तर सांग
    stock | हे परत स्टॉकमध्ये आलं की सांगा
    stock | पुन्हा available झालं तर मला कळव
    stock | ही वस्तू पुन्हा उपलब्ध झाल्यावर कृपया कळवा
    stock M | M साइज परत स्टॉकमध्ये आली की सांगा
    stock 8 | साइज 8 पुन्हा मिळायला लागली की कळवा
    reader | किंमत वाढली तर सांगा
    reader | किंमत २०० रुपयांनी कमी झाली तर सांगा
    reader | भाव ५००० च्या वर गेला तर कळवा
    reader | स्टॉक संपला की मला सांग
    reader | या पेजवर नवीन काय आहे?
    reader | किंमत 3000 पेक्षा कमी असेल आणि L साइज पण असेल तरच सांग
    reader | लिस्टमध्ये निळी सायकल आली की सांग
    change | या पेजवर काही बदललं तर सांग
    details | प्लॅटफॉर्म बदलला तर सांगा
    says: नोंदणी सुरू | "नोंदणी सुरू" असं दिसलं की सांग
    gone: Sold Out | "Sold Out" निघून गेलं की सांगा
    drops | किंमत कमी झाली की सांग
    drops | स्वस्त झालं तर सांगा
    drops 10% | किंमत 10% कमी झाली तर सांग
    moves | किंमत बदलली तर सांग
    under 7500 INR | 7,500 रुपयांपेक्षा कमी झाली तर सांग
    under 300 | price 300 च्या खाली आली की सांगा
    stock | परत स्टॉकमध्ये आलं की सांग
    stock 9 | size 9 परत available झाली की सांग
    reader | किंमत वाढली तर सांग
    reader | किंमत 200 रुपयांनी कमी झाली तर सांग
    reader | स्टॉक संपला की सांग
    reader | नवीन जॉब आले की सांगा
    reader | निकाल लागला की सांग
    reader | मॅच सुरू झाली की सांग
    reader | किंमत कधी कमी होईल?
    reader | तापमान 15 च्या खाली गेलं तर सांग
    change | पेजवर काही बदललं तर सांग
    details | ट्रेनचा प्लॅटफॉर्म बदलला तर कळवा
    details | विमानाच्या वेळेत बदल झाल्यास कृपया मला कळवावे.
    says: निकाल जाहीर | "निकाल जाहीर" असं दिसलं की सांगा
    gone: लवकरच येत आहे | "लवकरच येत आहे" हे निघून गेलं की सांग
    drops | स्वस्त झालं की सांग ना
    drops 20% | किंमत 20% कमी झाली तर कळव
    moves | किंमत वाढो वा कमी होवो, बदल झाला की मला सांगा
    under 2500 INR | किंमत 2500 रुपयांच्या खाली आली की सांग
    stock | ही वस्तू पुन्हा स्टॉकमध्ये आल्यावर कृपया मला कळवाल का?
    stock L | L साइज परत आला की सांग
    reader | किंमत 150 रुपयांनी कमी झाली तर सांगा
    reader | सगळी तिकिटं संपली की सांग
    reader | किंमत 1000 पेक्षा जास्त झाली तर कळवा
    reader | आत्ता घेऊ की थांबू?
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "gu": String.raw`
    change | આ પેજ પર કંઈ પણ બદલાય તો મને જણાવજો
    change | આ page માં કોઈ update આવે તો કહેજે
    details | ટ્રેનનો સમય કે પ્લેટફોર્મ બદલાય તો તરત જણાવજો
    details | ઓર્ડરનું સ્ટેટસ બદલાય ત્યારે મને કહેજો
    says: અરજી શરૂ | પેજ પર "અરજી શરૂ" લખેલું આવે તો જણાવજો
    says: Book Now | 'Book Now' દેખાય એટલે મને કહેજે
    gone: Sold Out | "Sold Out" હટી જાય એટલે કહેજો
    gone: ટૂંક સમયમાં | પેજ પરથી “ટૂંક સમયમાં” લખેલું નીકળી જાય ત્યારે જણાવજો
    drops | ભાવ ઘટે તો જણાવજો
    drops | price ઓછી થાય એટલે મને message કરજે
    drops 20% | ભાવ 20% ઘટે તો મને જણાવજો
    drops 15% | કિંમત ૧૫ ટકા ઓછી થાય ત્યારે કહેજો
    moves | ભાવ બદલાય તો જણાવજો
    moves | ભાવ વધે કે ઘટે, મને કહેજો
    under 50000 INR | ભાવ ₹50,000 થી નીચે જાય તો જણાવજો
    under 200000 INR | કિંમત ૨ લાખ રૂપિયાથી ઓછી થાય તો કહેજો
    under 999 | 999 કે એનાથી ઓછામાં મળે તો કહેજે
    stock | આ ફરીથી સ્ટોકમાં આવે ત્યારે જણાવજો
    stock | પાછું available થાય તો મને કહેજે
    stock | આ વસ્તુ ફરી ઉપલબ્ધ થાય ત્યારે કૃપા કરીને જાણ કરશો
    stock M | M સાઇઝ ફરી સ્ટોકમાં આવે તો જણાવજો
    stock 8 | 8 નંબરની સાઇઝ પાછી આવે એટલે કહેજે
    reader | ભાવ વધે તો જણાવજો
    reader | ભાવ 200 રૂપિયા ઘટે તો કહેજો
    reader | ભાવ 5,000 થી ઉપર જાય તો જણાવજો
    reader | સ્ટોક ખલાસ થઈ જાય તો કહેજે
    reader | આ પેજ પર નવું શું છે?
    reader | ભાવ 3000 થી ઓછો હોય અને L સાઇઝ પણ હોય તો જ કહેજો
    reader | લિસ્ટમાં વાદળી સાઇકલ આવે તો કહેજે
    change | આ પેજ પર કંઈ પણ બદલાય તો કહેજો
    details | ટ્રેનનો ટાઈમ બદલાય તો કહેજે
    says: Admission Open | "Admission Open" લખેલું આવે ત્યારે કહેજો
    gone: વેચાઈ ગયું | "વેચાઈ ગયું" નીકળી જાય તો કહેજો
    drops | ભાવ ઘટે તો કહેજે
    drops | price ઓછી થાય તો જણાવજો
    drops 25% | ભાવ 25% ઘટે તો કહેજો
    under 15000 INR | ₹15,000 થી ઓછો થાય તો કહેજો
    under 600 | ભાવ 600 થી નીચે જાય તો કહેજે
    stock | પાછું સ્ટોકમાં આવે ત્યારે કહેજો
    stock S | S સાઈઝ ફરીથી મળે તો કહેજો
    reader | ભાવ વધે તો કહેજો
    reader | ભાવ 100 રૂપિયા ઘટે તો કહેજો
    reader | સ્ટોક પૂરો થઈ જાય તો કહેજો
    reader | નવી ભરતી આવે તો જણાવજો
    reader | રિઝલ્ટ આવે ત્યારે કહેજો
    reader | મેચ ચાલુ થાય ત્યારે કહેજે
    reader | ભાવ ઘટે તો ના કહેતા
    reader | મને કાલે આ ખરીદવાનું યાદ કરાવજો
    change | પેજ પર કંઈ પણ બદલાય તો કહેજે
    details | ટ્રેનનું પ્લેટફોર્મ બદલાય તો કહેજો
    details | ફ્લાઇટના સમયમાં ફેરફાર થાય તો કૃપા કરીને મને જાણ કરશો.
    says: પરિણામ જાહેર | "પરિણામ જાહેર" લખેલું આવે ત્યારે કહેજો
    gone: ટૂંક સમયમાં | "ટૂંક સમયમાં" જતું રહે એટલે કહેજે
    drops | સસ્તું થાય તો કે'જે
    drops 15% | ભાવ 15% ઘટે તો જાણ કરો
    moves | ભાવમાં કોઈ પણ ફેરફાર થાય, વધે કે ઘટે, મને જણાવજો
    under 1200 INR | ભાવ ₹1200 થી ઓછો થાય ત્યારે કહેજે
    stock | આ વસ્તુ ફરીથી સ્ટોકમાં આવે ત્યારે મહેરબાની કરીને મને જણાવશો.
    stock S | S સાઇઝ પાછી આવે તો કહેજે
    reader | ખાલી કાળા રંગનું પાછું આવે તો કહેજે, બીજા નહીં
    reader | મારો ઓર્ડર નીકળે ત્યારે કહેજે
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "kn": String.raw`
    change | ಈ ಪುಟದಲ್ಲಿ ಏನಾದರೂ ಬದಲಾದರೆ ನನಗೆ ತಿಳಿಸಿ
    change | ಈ page ನಲ್ಲಿ ಏನಾದ್ರೂ update ಬಂದ್ರೆ ಹೇಳು
    details | ರೈಲಿನ ಸಮಯ ಅಥವಾ ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ಬದಲಾದರೆ ತಕ್ಷಣ ತಿಳಿಸಿ
    details | ಆರ್ಡರ್ ಸ್ಟೇಟಸ್ ಬದಲಾದಾಗ ನನಗೆ ಹೇಳಿ
    says: ಅರ್ಜಿ ಆಹ್ವಾನ | ಪುಟದಲ್ಲಿ "ಅರ್ಜಿ ಆಹ್ವಾನ" ಎಂದು ಬಂದರೆ ತಿಳಿಸಿ
    says: Book Now | 'Book Now' ಅಂತ ಬಂದ ತಕ್ಷಣ ಹೇಳು
    gone: Sold Out | "Sold Out" ಅನ್ನೋದು ಹೋದ್ರೆ ಹೇಳು
    gone: ಶೀಘ್ರದಲ್ಲೇ ಬರಲಿದೆ | ಪುಟದಲ್ಲಿ “ಶೀಘ್ರದಲ್ಲೇ ಬರಲಿದೆ” ಎಂಬುದು ಇಲ್ಲದಿದ್ದರೆ ತಿಳಿಸಿ
    drops | ಬೆಲೆ ಕಡಿಮೆಯಾದರೆ ತಿಳಿಸಿ
    drops | price ಕಡಿಮೆ ಆದ್ರೆ ನನಗೆ ಒಂದು ಮೆಸೇಜ್ ಮಾಡು
    drops 20% | ಬೆಲೆ 20% ಕಡಿಮೆಯಾದರೆ ನನಗೆ ತಿಳಿಸಿ
    drops 15% | ಬೆಲೆ ಶೇಕಡಾ 15ರಷ್ಟು ಇಳಿದಾಗ ತಿಳಿಸಿ
    moves | ಬೆಲೆ ಬದಲಾದರೆ ತಿಳಿಸಿ
    moves | ಬೆಲೆ ಜಾಸ್ತಿ ಆದ್ರೂ ಕಡಿಮೆ ಆದ್ರೂ ಹೇಳಿ
    under 50000 INR | ಬೆಲೆ ₹50,000ಕ್ಕಿಂತ ಕಡಿಮೆಯಾದರೆ ತಿಳಿಸಿ
    under 200000 | ರೇಟ್ 2 ಲಕ್ಷದ ಒಳಗೆ ಬಂದ್ರೆ ಹೇಳಿ
    under 999 INR | ಬೆಲೆ 999 ರೂಪಾಯಿ ಅಥವಾ ಅದಕ್ಕಿಂತ ಕಡಿಮೆ ಆದರೆ ತಿಳಿಸಿ
    stock | ಇದು ಮತ್ತೆ ಸ್ಟಾಕ್‌ಗೆ ಬಂದರೆ ತಿಳಿಸಿ
    stock | ಮತ್ತೆ available ಆದಾಗ ಹೇಳು
    stock | ಈ ವಸ್ತು ಮತ್ತೆ ಲಭ್ಯವಾದಾಗ ದಯವಿಟ್ಟು ತಿಳಿಸಿ
    stock M | M ಸೈಜ್ ಮತ್ತೆ ಸ್ಟಾಕ್‌ಗೆ ಬಂದಾಗ ತಿಳಿಸಿ
    stock 8 | ಸೈಜ್ 8 ಮತ್ತೆ ಬಂದ್ರೆ ಹೇಳು
    reader | ಬೆಲೆ ಏರಿದರೆ ತಿಳಿಸಿ
    reader | ಬೆಲೆ 200 ರೂಪಾಯಿ ಕಡಿಮೆಯಾದರೆ ಹೇಳಿ
    reader | ಬೆಲೆ 5,000 ದಾಟಿದರೆ ತಿಳಿಸಿ
    reader | ಸ್ಟಾಕ್ ಖಾಲಿಯಾದರೆ ಹೇಳು
    reader | ಈ ಪುಟದಲ್ಲಿ ಹೊಸದೇನಿದೆ?
    reader | ಬೆಲೆ 3000ಕ್ಕಿಂತ ಕಡಿಮೆ ಇದ್ದು L ಸೈಜ್ ಕೂಡ ಇದ್ದರೆ ಮಾತ್ರ ತಿಳಿಸಿ
    reader | ಲಿಸ್ಟ್‌ನಲ್ಲಿ ನೀಲಿ ಸೈಕಲ್ ಬಂದ್ರೆ ಹೇಳು
    change | ಈ ಪೇಜ್‌ನಲ್ಲಿ ಏನಾದರೂ ಬದಲಾದರೆ ಹೇಳು
    details | ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ಬದಲಾದರೆ ತಿಳಿಸಿ
    says: Bookings Open | "Bookings Open" ಅಂತ ಬಂದರೆ ಹೇಳಿ
    gone: ಮಾರಾಟವಾಗಿದೆ | "ಮಾರಾಟವಾಗಿದೆ" ಅನ್ನೋದು ಹೋದರೆ ತಿಳಿಸಿ
    drops | ಬೆಲೆ ಕಡಿಮೆ ಆದರೆ ಹೇಳು
    drops | price ಇಳಿದಾಗ ತಿಳಿಸಿ
    drops 10% | ಬೆಲೆ 10% ಕಡಿಮೆಯಾದರೆ ತಿಳಿಸಿ
    under 4000 INR | 4,000 ರೂಪಾಯಿಗಿಂತ ಕಡಿಮೆ ಆದರೆ ಹೇಳು
    under 950 | ಬೆಲೆ 950ಕ್ಕಿಂತ ಕೆಳಗೆ ಹೋದರೆ ತಿಳಿಸಿ
    stock | ಮತ್ತೆ ಸ್ಟಾಕ್‌ಗೆ ಬಂದಾಗ ಹೇಳು
    stock 7 | size 7 ಮತ್ತೆ ಸಿಕ್ಕಿದರೆ ಹೇಳಿ
    reader | ಬೆಲೆ ಜಾಸ್ತಿ ಆದರೆ ಹೇಳು
    reader | ಬೆಲೆ 500 ರೂಪಾಯಿ ಕಡಿಮೆ ಆದರೆ ಹೇಳು
    reader | ಸ್ಟಾಕ್ ಖಾಲಿ ಆದರೆ ತಿಳಿಸಿ
    reader | ಹೊಸ ಕೆಲಸದ ಜಾಹೀರಾತು ಬಂದರೆ ತಿಳಿಸಿ
    reader | ರಿಸಲ್ಟ್ ಬಂದಾಗ ಹೇಳು
    reader | ಮ್ಯಾಚ್ ಶುರುವಾದಾಗ ಹೇಳು
    reader | ಬೆಲೆ ಯಾವಾಗ ಕಡಿಮೆ ಆಗುತ್ತೆ?
    reader | ಬೆಲೆ 2000 ದಾಟಿದರೆ ತಿಳಿಸಿ
    change | ಈ ಪೇಜ್‌ನಲ್ಲಿ ಏನಾದ್ರೂ ಬದಲಾದ್ರೆ ಹೇಳು
    details | ರೈಲಿನ ಪ್ಲಾಟ್‌ಫಾರ್ಮ್ ಬದಲಾದರೆ ತಿಳಿಸಿ
    details | ವಿಮಾನದ ಸಮಯ ಬದಲಾದರೆ ದಯವಿಟ್ಟು ನನಗೆ ತಿಳಿಸಿ.
    says: ಫಲಿತಾಂಶ ಪ್ರಕಟ | "ಫಲಿತಾಂಶ ಪ್ರಕಟ" ಅಂತ ಬಂದ್ರೆ ಹೇಳಿ
    gone: ಶೀಘ್ರದಲ್ಲೇ | "ಶೀಘ್ರದಲ್ಲೇ" ಅನ್ನೋದು ಹೋದ್ಮೇಲೆ ಹೇಳು
    drops | ರೇಟ್ ಕಮ್ಮಿ ಆದ್ರೆ ಹೇಳು
    drops 20% | ಬೆಲೆ 20% ಇಳಿದರೆ ತಿಳಿಸಿ
    moves | ಬೆಲೆ ಹೆಚ್ಚಾದರೂ ಕಡಿಮೆಯಾದರೂ ನನಗೆ ತಿಳಿಸಿ
    under 4000 INR | ಬೆಲೆ 4000 ರೂಪಾಯಿಗಿಂತ ಕಡಿಮೆ ಆದ್ರೆ ಹೇಳು
    stock | ಈ ವಸ್ತು ಮತ್ತೆ ಸ್ಟಾಕ್‌ಗೆ ಬಂದಾಗ ದಯವಿಟ್ಟು ನನಗೆ ತಿಳಿಸುವಿರಾ?
    stock M | M ಸೈಜ್ ಮತ್ತೆ ಬಂದ್ರೆ ಹೇಳು
    reader | ಬೆಲೆ ಜಾಸ್ತಿ ಆದ್ರೆ ಹೇಳು
    reader | ಬೆಲೆ 250 ರೂಪಾಯಿ ಇಳಿದರೆ ತಿಳಿಸಿ
    reader | ಎಲ್ಲಾ ಖಾಲಿ ಆದ್ರೆ ಹೇಳು
    reader | ಮತ್ತೆ ಸ್ಟಾಕ್ ಬಂದು ಬೆಲೆಯೂ ಕಡಿಮೆ ಇದ್ದರೆ ಮಾತ್ರ ಹೇಳು
    reader | ಯಾರಾದರೂ ಕಾಮೆಂಟ್ ಹಾಕಿದ್ರೆ ಹೇಳು
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "ml": String.raw`
    change | ഈ പേജിൽ എന്തെങ്കിലും മാറ്റം വന്നാൽ എന്നെ അറിയിക്കണേ
    change | ഈ page-ൽ എന്തെങ്കിലും update വന്നാൽ പറയണം
    details | ട്രെയിനിന്റെ സമയമോ പ്ലാറ്റ്‌ഫോമോ മാറിയാൽ ഉടനെ അറിയിക്കുക
    details | ഓർഡർ സ്റ്റാറ്റസ് മാറുമ്പോൾ എന്നോട് പറയണേ
    says: അപേക്ഷ ക്ഷണിച്ചു | പേജിൽ "അപേക്ഷ ക്ഷണിച്ചു" എന്ന് വന്നാൽ അറിയിക്കുക
    says: Book Now | 'Book Now' എന്ന് കണ്ടാൽ ഉടനെ പറയണം
    gone: Sold Out | "Sold Out" എന്നത് മാറിയാൽ പറയണേ
    gone: ഉടൻ വരുന്നു | പേജിൽ നിന്ന് “ഉടൻ വരുന്നു” എന്നത് പോയാൽ അറിയിക്കൂ
    drops | വില കുറഞ്ഞാൽ അറിയിക്കണേ
    drops | price കുറയുമ്പോൾ ഒരു മെസേജ് അയക്കണേ
    drops 20% | വില 20% കുറഞ്ഞാൽ എന്നെ അറിയിക്കുക
    drops 15% | വില 15 ശതമാനം കുറയുമ്പോൾ പറയണം
    moves | വില മാറിയാൽ അറിയിക്കണം
    moves | വില കൂടിയാലും കുറഞ്ഞാലും എന്നോട് പറയണേ
    under 50000 INR | വില ₹50,000-ൽ താഴെ എത്തിയാൽ അറിയിക്കുക
    under 200000 | വില 2 ലക്ഷത്തിൽ താഴെയായാൽ പറയണേ
    under 999 INR | 999 രൂപയ്ക്കോ അതിൽ കുറവിനോ കിട്ടുമെങ്കിൽ പറയണം
    stock | ഇത് വീണ്ടും സ്റ്റോക്കിൽ വന്നാൽ അറിയിക്കണേ
    stock | വീണ്ടും available ആകുമ്പോൾ പറയണം
    stock | ഈ സാധനം വീണ്ടും ലഭ്യമാകുമ്പോൾ ദയവായി അറിയിക്കുക
    stock M | M സൈസ് വീണ്ടും സ്റ്റോക്കിൽ വരുമ്പോൾ അറിയിക്കുക
    stock 8 | സൈസ് 8 വീണ്ടും വന്നാൽ പറയണേ
    reader | വില കൂടിയാൽ അറിയിക്കുക
    reader | വില 200 രൂപ കുറഞ്ഞാൽ പറയണേ
    reader | വില 5,000 രൂപ കടന്നാൽ അറിയിക്കണം
    reader | സ്റ്റോക്ക് തീർന്നാൽ പറയണേ
    reader | ഈ പേജിൽ പുതിയതായി എന്തുണ്ട്?
    reader | വില 3000-ൽ താഴെ ആവുകയും L സൈസ് ഉണ്ടാവുകയും ചെയ്താൽ മാത്രം അറിയിക്കുക
    reader | ലിസ്റ്റിൽ നീല സൈക്കിൾ വന്നാൽ പറയണേ
    change | ഈ പേജിൽ എന്തെങ്കിലും മാറിയാൽ പറയണേ
    details | ഗേറ്റ് മാറിയാൽ അറിയിക്കണം
    says: അപേക്ഷ ക്ഷണിച്ചു | "അപേക്ഷ ക്ഷണിച്ചു" എന്ന് വന്നാൽ അറിയിക്കുക
    gone: Sold Out | "Sold Out" മാറിയാൽ പറയണേ
    drops | വില കുറഞ്ഞാൽ പറയണേ
    drops | price കുറയുമ്പോൾ അറിയിക്കണം
    drops 30% | വില 30% കുറഞ്ഞാൽ അറിയിക്കുക
    moves | വിലയിൽ മാറ്റം വന്നാൽ അറിയിക്കണം
    under 10000 INR | ₹10,000ൽ താഴെ വന്നാൽ പറയണേ
    under 650 | വില 650ൽ താഴെ ആയാൽ അറിയിക്കുക
    stock | വീണ്ടും സ്റ്റോക്കിൽ വന്നാൽ പറയണേ
    stock XL | XL size വീണ്ടും വന്നാൽ അറിയിക്കണം
    reader | വില കൂടിയാൽ പറയണേ
    reader | വില 200 രൂപ കുറഞ്ഞാൽ അറിയിക്കണം
    reader | പുതിയ ജോലി ഒഴിവ് വന്നാൽ അറിയിക്കുക
    reader | റിസൾട്ട് വന്നാൽ പറയണേ
    reader | കളി തുടങ്ങുമ്പോൾ പറയണേ
    reader | വില ഇനിയും കുറയുമോ?
    reader | ചുവന്ന ഷർട്ടിന്റെ മാത്രം വില കുറഞ്ഞാൽ പറയണേ
    details | ട്രെയിനിന്റെ പ്ലാറ്റ്ഫോം മാറിയാൽ പറ
    details | വിമാനത്തിന്റെ സമയത്തിൽ മാറ്റമുണ്ടായാൽ ദയവായി എന്നെ അറിയിക്കുക.
    says: ഫലം പ്രസിദ്ധീകരിച്ചു | "ഫലം പ്രസിദ്ധീകരിച്ചു" എന്ന് വന്നാൽ അറിയിക്കണം
    gone: ഉടൻ വരുന്നു | "ഉടൻ വരുന്നു" എന്നത് മാറിയാൽ പറയണം
    drops | വില കുറഞ്ഞാ പറയണേ
    drops 30% | വില 30% കുറഞ്ഞാൽ അറിയിക്കൂ
    moves | വില കൂടിയാലും കുറഞ്ഞാലും എന്നെ അറിയിക്കണം
    under 2000 INR | വില 2000 രൂപയിൽ താഴെ ആയാൽ പറയൂ
    stock | ഈ സാധനം വീണ്ടും സ്റ്റോക്കിൽ വരുമ്പോൾ ദയവായി എന്നെ അറിയിക്കാമോ?
    stock XL | XL സൈസ് വീണ്ടും വന്നാൽ പറ
    reader | വില 500 രൂപ കുറഞ്ഞാൽ അറിയിക്കൂ
    reader | എല്ലാം വിറ്റു തീർന്നാൽ പറയണം
    reader | പച്ച നിറമുള്ളത് മാത്രം വീണ്ടും വന്നാൽ പറയൂ
    reader | ഇത് ഇപ്പൊ വാങ്ങുന്നത് നല്ലതാണോ?
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "pa": String.raw`
    change | ਜੇ ਇਸ ਪੇਜ 'ਤੇ ਕੁਝ ਵੀ ਬਦਲੇ ਤਾਂ ਮੈਨੂੰ ਦੱਸਣਾ
    change | ਇਸ page ਤੇ ਕੋਈ update ਆਵੇ ਤਾਂ ਦੱਸ ਦੇਈਂ
    details | ਗੱਡੀ ਦਾ ਟਾਈਮ ਜਾਂ ਪਲੇਟਫਾਰਮ ਬਦਲੇ ਤਾਂ ਤੁਰੰਤ ਦੱਸਣਾ
    details | ਆਰਡਰ ਦਾ ਸਟੇਟਸ ਬਦਲੇ ਤਾਂ ਮੈਨੂੰ ਦੱਸੋ
    says: ਦਾਖਲਾ ਸ਼ੁਰੂ | ਜਦੋਂ ਪੇਜ 'ਤੇ "ਦਾਖਲਾ ਸ਼ੁਰੂ" ਲਿਖਿਆ ਆਵੇ ਤਾਂ ਦੱਸਣਾ
    says: Book Now | “Book Now” ਆਉਂਦੇ ਹੀ ਮੈਨੂੰ ਦੱਸ ਦੇਈਂ
    gone: Sold Out | ਜਦੋਂ "Sold Out" ਹਟ ਜਾਵੇ ਤਾਂ ਦੱਸਣਾ
    gone: ਜਲਦੀ ਆ ਰਿਹਾ ਹੈ | ਪੇਜ ਤੋਂ “ਜਲਦੀ ਆ ਰਿਹਾ ਹੈ” ਹਟ ਜਾਵੇ ਤਾਂ ਮੈਨੂੰ ਦੱਸ ਦਿਓ
    drops | ਕੀਮਤ ਘਟੇ ਤਾਂ ਮੈਨੂੰ ਦੱਸਣਾ
    drops | price ਘੱਟ ਹੋਵੇ ਤਾਂ message ਕਰ ਦੇਈਂ
    drops 20% | ਕੀਮਤ 20% ਘਟ ਜਾਵੇ ਤਾਂ ਦੱਸਣਾ
    drops 15% | ਰੇਟ 15 ਫ਼ੀਸਦੀ ਘੱਟ ਹੋ ਜਾਵੇ ਤਾਂ ਮੈਨੂੰ ਦੱਸੋ
    moves | ਕੀਮਤ ਬਦਲੇ ਤਾਂ ਦੱਸਣਾ
    moves | ਰੇਟ ਵਧੇ ਭਾਵੇਂ ਘਟੇ, ਮੈਨੂੰ ਦੱਸ ਦੇਣਾ
    under 50000 INR | ਕੀਮਤ ₹50,000 ਤੋਂ ਘੱਟ ਹੋਵੇ ਤਾਂ ਦੱਸਣਾ
    under 200000 | ਰੇਟ 2 ਲੱਖ ਤੋਂ ਹੇਠਾਂ ਆਵੇ ਤਾਂ ਦੱਸੋ
    under 999 INR | 999 ਰੁਪਏ ਜਾਂ ਉਸ ਤੋਂ ਘੱਟ 'ਚ ਮਿਲੇ ਤਾਂ ਦੱਸੀਂ
    stock | ਇਹ ਦੁਬਾਰਾ ਸਟਾਕ ਵਿੱਚ ਆਵੇ ਤਾਂ ਦੱਸਣਾ
    stock | ਫਿਰ ਤੋਂ available ਹੋਵੇ ਤਾਂ ਮੈਨੂੰ ਦੱਸੀਂ
    stock | ਜਦੋਂ ਇਹ ਮੁੜ ਉਪਲਬਧ ਹੋਵੇ ਤਾਂ ਕਿਰਪਾ ਕਰਕੇ ਦੱਸੋ
    stock M | ਜਦੋਂ M ਸਾਈਜ਼ ਦੁਬਾਰਾ ਆਵੇ ਤਾਂ ਦੱਸਣਾ
    stock 8 | 8 ਨੰਬਰ ਸਾਈਜ਼ ਫਿਰ ਸਟਾਕ 'ਚ ਆ ਜਾਵੇ ਤਾਂ ਦੱਸ ਦਿਓ
    reader | ਕੀਮਤ ਵਧੇ ਤਾਂ ਮੈਨੂੰ ਦੱਸਣਾ
    reader | ਰੇਟ 200 ਰੁਪਏ ਘਟ ਜਾਵੇ ਤਾਂ ਦੱਸਣਾ
    reader | ਕੀਮਤ 5,000 ਤੋਂ ਉੱਪਰ ਜਾਵੇ ਤਾਂ ਦੱਸੋ
    reader | ਜਦੋਂ ਸਟਾਕ ਖਤਮ ਹੋ ਜਾਵੇ ਤਾਂ ਦੱਸ ਦੇਣਾ
    reader | ਇਸ ਪੇਜ 'ਤੇ ਨਵਾਂ ਕੀ ਹੈ?
    reader | ਕੀਮਤ 3000 ਤੋਂ ਘੱਟ ਹੋਵੇ ਤੇ L ਸਾਈਜ਼ ਵੀ ਹੋਵੇ, ਤਾਂ ਹੀ ਦੱਸਣਾ
    reader | ਲਿਸਟ ਵਿੱਚ ਨੀਲੀ ਸਾਈਕਲ ਆਵੇ ਤਾਂ ਦੱਸਣਾ
    change | ਪੇਜ ਤੇ ਕੁਝ ਵੀ ਬਦਲੇ ਤਾਂ ਦੱਸੀਂ
    details | ਫਲਾਈਟ ਦਾ ਗੇਟ ਬਦਲੇ ਤਾਂ ਦੱਸਣਾ
    says: ਦਾਖਲਾ ਸ਼ੁਰੂ | ਜਦੋਂ "ਦਾਖਲਾ ਸ਼ੁਰੂ" ਲਿਖਿਆ ਆਵੇ ਤਾਂ ਦੱਸਣਾ
    gone: Sold Out | ਜਦੋਂ "Sold Out" ਹਟ ਜਾਵੇ ਤਾਂ ਦੱਸੋ
    drops | ਕੀਮਤ ਘਟੇ ਤਾਂ ਦੱਸਣਾ
    drops | ਸਸਤਾ ਹੋ ਜਾਵੇ ਤਾਂ ਦੱਸ ਦੇਣਾ
    drops 10% | ਕੀਮਤ 10% ਘਟੇ ਤਾਂ ਦੱਸੋ
    moves | price ਬਦਲੇ ਤਾਂ ਦੱਸਣਾ
    under 6000 INR | 6,000 ਰੁਪਏ ਤੋਂ ਘੱਟ ਹੋਵੇ ਤਾਂ ਦੱਸਣਾ
    bare under 1800 | ਜੇ 1800 ਤੋਂ ਥੱਲੇ ਆਵੇ ਤਾਂ ਦੱਸ ਦੇਣਾ
    stock | ਜਦੋਂ ਦੁਬਾਰਾ stock ਵਿੱਚ ਆਵੇ ਤਾਂ ਦੱਸਣਾ
    stock L | L ਸਾਈਜ਼ ਫਿਰ ਮਿਲਣ ਲੱਗੇ ਤਾਂ ਦੱਸਣਾ
    reader | ਕੀਮਤ ਵਧੇ ਤਾਂ ਦੱਸਣਾ
    reader | ਕੀਮਤ 300 ਰੁਪਏ ਘਟ ਜਾਵੇ ਤਾਂ ਦੱਸਣਾ
    reader | ਸਟਾਕ ਖਤਮ ਹੋ ਜਾਵੇ ਤਾਂ ਦੱਸਣਾ
    reader | ਨਵੀਆਂ ਨੌਕਰੀਆਂ ਨਿਕਲਣ ਤਾਂ ਦੱਸਣਾ
    reader | ਜਦੋਂ result ਆ ਜਾਵੇ ਤਾਂ ਦੱਸਣਾ
    reader | ਮੈਚ ਸ਼ੁਰੂ ਹੋਵੇ ਤਾਂ ਦੱਸੀਂ
    reader | ਤਾਪਮਾਨ 10 ਤੋਂ ਥੱਲੇ ਜਾਵੇ ਤਾਂ ਦੱਸਣਾ
    reader | ਕੀ ਕੀਮਤ ਹੋਰ ਘਟੇਗੀ?
    change | ਜੇ ਇਸ ਸਫ਼ੇ ਉੱਤੇ ਕੋਈ ਤਬਦੀਲੀ ਹੋਵੇ ਤਾਂ ਕਿਰਪਾ ਕਰਕੇ ਮੈਨੂੰ ਦੱਸ ਦੇਣਾ ਜੀ।
    details | ਫਲਾਈਟ ਦਾ ਗੇਟ ਬਦਲੇ ਤਾਂ ਦੱਸ ਦਿਓ
    says: ਨਤੀਜਾ ਐਲਾਨਿਆ | ਜਦੋਂ "ਨਤੀਜਾ ਐਲਾਨਿਆ" ਲਿਖਿਆ ਆਵੇ ਤਾਂ ਦੱਸਣਾ
    gone: ਜਲਦੀ ਆ ਰਿਹਾ ਹੈ | "ਜਲਦੀ ਆ ਰਿਹਾ ਹੈ" ਹਟ ਜਾਵੇ ਤਾਂ ਦੱਸੀਂ
    drops | ਸਸਤਾ ਹੋਵੇ ਤਾਂ ਦੱਸੀਂ ਯਾਰ
    drops 20% | ਕੀਮਤ 20% ਘਟੇ ਤਾਂ ਦੱਸੋ
    moves | ਕੀਮਤ ਵਧੇ ਜਾਂ ਘਟੇ, ਮੈਨੂੰ ਹਰ ਵਾਰ ਦੱਸਣਾ
    under 1800 INR | ਜਦੋਂ ਕੀਮਤ 1800 ਰੁਪਏ ਤੋਂ ਘੱਟ ਹੋਵੇ ਦੱਸੀਂ
    stock | ਜਦੋਂ ਇਹ ਚੀਜ਼ ਦੁਬਾਰਾ ਸਟਾਕ ਵਿੱਚ ਆਵੇ ਤਾਂ ਮੈਨੂੰ ਜ਼ਰੂਰ ਦੱਸਣਾ ਜੀ।
    stock L | L ਸਾਈਜ਼ ਵਾਪਸ ਆਵੇ ਤਾਂ ਦੱਸੀਂ
    reader | ਕੀਮਤ ਵਧ ਜਾਵੇ ਤਾਂ ਦੱਸੀਂ
    reader | ਕੀਮਤ 300 ਰੁਪਏ ਘਟੇ ਤਾਂ ਦੱਸੋ
    reader | ਸਾਰੀਆਂ ਟਿਕਟਾਂ ਵਿਕ ਜਾਣ ਤਾਂ ਦੱਸਣਾ
    reader | ਸਿਰਫ਼ ਨੀਲੀ ਪੱਗ ਵਾਪਸ ਆਵੇ ਤਾਂ ਦੱਸੀਂ, ਬਾਕੀ ਨਹੀਂ
    reader | ਜਦੋਂ ਨਵਾਂ ਗਾਣਾ ਆਵੇ ਤਾਂ ਦੱਸੀਂ
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "ur": String.raw`
    change | اگر اس پیج پر کچھ بھی بدلے تو مجھے بتا دینا
    change | براہ کرم اس صفحے پر نظر رکھیں اور کوئی تبدیلی آئے تو مجھے بتائیں
    change | اس پیج پر کوئی نئی اپ ڈیٹ آئے تو بتانا
    details | ٹرین کا وقت یا پلیٹ فارم بدلے تو فوراً بتانا
    details | جب آرڈر کا اسٹیٹس بدلے تو مجھے بتا دیں
    says: داخلے جاری ہیں | جب پیج پر "داخلے جاری ہیں" لکھا آئے تو بتائیں
    says: Book Now | ”Book Now“ نظر آتے ہی مجھے بتا دینا
    gone: Sold Out | جب "Sold Out" ہٹ جائے تو بتانا
    gone: جلد آ رہا ہے | صفحے سے ”جلد آ رہا ہے“ ہٹ جائے تو مجھے اطلاع دیں
    drops | قیمت کم ہو تو بتانا
    drops | جیسے ہی پرائس کم ہو مجھے میسج کر دینا
    drops 20% | قیمت 20 فیصد کم ہو جائے تو مجھے بتا دیں
    drops 15% | قیمت میں ۱۵٪ کمی آئے تو بتائیں
    moves | قیمت بدلے تو مجھے بتانا
    moves | ریٹ بڑھے یا گھٹے، دونوں صورتوں میں بتا دینا
    under 50000 INR | جب قیمت ₹50,000 سے کم ہو جائے تو بتائیں
    under 200000 | ریٹ 2 لاکھ سے نیچے آئے تو بتا دینا
    under 999 | ۹۹۹ یا اس سے کم میں ملے تو بتانا
    stock | یہ دوبارہ اسٹاک میں آئے تو بتا دینا
    stock | جب یہ دوبارہ دستیاب ہو تو براہ کرم مجھے مطلع کریں
    stock | پھر سے available ہو تو مجھے بتانا
    stock M | M سائز واپس آئے تو بتانا
    stock 8 | جب 8 نمبر سائز دوبارہ اسٹاک میں آ جائے تو بتا دیں
    reader | قیمت بڑھ جائے تو بتانا
    reader | قیمت 200 روپے کم ہو جائے تو بتانا
    reader | اگر قیمت 5,000 سے اوپر جائے تو بتا دینا
    reader | جب اسٹاک ختم ہو جائے تو مجھے بتانا
    reader | اس پیج پر نیا کیا ہے؟
    reader | قیمت 3000 سے کم ہو اور L سائز بھی ہو، تبھی بتانا
    reader | لسٹ میں جب نیلی سائیکل آئے تو بتانا
    change | پیج پر کچھ بھی بدلے تو بتا دینا
    details | فلائٹ کا ٹائم بدلے تو بتانا
    says: داخلے جاری ہیں | جب "داخلے جاری ہیں" لکھا آئے تو بتانا
    gone: Sold Out | جب "Sold Out" ہٹ جائے تو بتا دیں
    drops | جب price کم ہو جائے تو بتا دینا
    drops 20% | قیمت 20% کم ہو جائے تو بتائیں
    moves | قیمت بدلے تو بتانا
    under 300 $ | جب 300 ڈالر سے کم ہو جائے تو بتانا
    bare under 4500 | اگر 4,500 سے نیچے آئے تو بتا دینا
    stock | جب دوبارہ اسٹاک میں آئے تو بتانا
    stock M | M سائز دوبارہ available ہو تو بتانا
    reader | قیمت بڑھے تو بتانا
    reader | قیمت 500 روپے کم ہو جائے تو بتانا
    reader | اسٹاک ختم ہو جائے تو بتانا
    reader | نئی نوکریاں آئیں تو بتانا
    reader | جب رزلٹ آ جائے تو بتا دینا
    reader | میچ شروع ہو تو بتانا
    reader | قیمت کب کم ہوگی؟
    reader | مجھے کل یہ خریدنا یاد دلانا
    details | ٹرین کا پلیٹ فارم بدلے تو بتانا
    details | اگر پرواز کے وقت میں کوئی تبدیلی ہو تو براہِ کرم مجھے مطلع فرما دیں۔
    says: نتائج کا اعلان | جب "نتائج کا اعلان" لکھا آئے تو بتانا
    gone: جلد آ رہا ہے | "جلد آ رہا ہے" ہٹ جائے تو بتا دینا
    drops | سستا ہو تو بتا دینا یار
    drops 25% | قیمت 25% کم ہو تو اطلاع دیں
    moves | قیمت بڑھے یا کم ہو، ہر تبدیلی پر مجھے بتائیں
    under 5000 | جب قیمت 5000 سے کم ہو جائے تو بتانا
    stock | جب یہ چیز دوبارہ اسٹاک میں آ جائے تو مہربانی فرما کر مجھے اطلاع دیجیے گا۔
    stock M | M سائز واپس آئے تو بتاؤ
    reader | قیمت 500 روپے کم ہو تو بتا دینا
    reader | جب سب بک جائے تو بتا دینا
    reader | دوبارہ دستیاب ہو اور ڈیلیوری بھی مفت ہو تب بتانا
    reader | یہ ابھی لینا چاہیے یا رک جاؤں؟
  `.split("\n").map((l) => l.trim()).filter(Boolean),
};
