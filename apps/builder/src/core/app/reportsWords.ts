// What the Reports window of a made app says (reports.ts, reportsPanel.ts), in the languages Mini has words for (say.ts, words.ts).
// `{0}` and up are a person's words, a number or a day: a field, what records are called, the workspace. They stand as they were given,
// so a sentence is said in a way that is right beside any of them, however many and of whatever gender. Pure.
import { type SaidList, textsOf } from "./say";

/** What the shared reports say when one cannot be kept (sdk/js/src/teamReports.ts), which reaches the window as a sentence. */
export const REPORT_REFUSALS: readonly string[] = [
  "There is room for 40 shared reports. Remove one nobody needs.", "This report is too large. Take some charts out.", "Someone else changed this report first, so yours was not saved. Look at theirs, then change it again.",
  "You can look at this report but not change it.", "You are offline. Try again when you are connected.", "The shared records are still opening. Try again in a moment.",
];

export const reportsWords: SaidList = {
  english: [...textsOf(`All time|Last 7 days|Last 30 days|This month|Last month|This year|
the 7 days before|the 30 days before|the month before|The same as {0}|{0} higher than {1}|{0} lower than {1}|{0} more than {1}|{0} less than {1}|{0} fewer than {1}|
total {0}|average {0}|Average {0}|How many {0}|Nothing, one figure|Day it was added|Who added it|
Not known|No {0}|No answer|Yes|No|not {0}|Without a name|one that was removed|Person|Other ({0})|date|None|
{0} by {1}|{0} by who added it|{0} by day|{0} by week|{0} by month|{0} by year|{0} by day added|{0}, {1} or not|{0}, {1}|Week of {0}|{0}.|
{0} without a {1} is left out.|{0} without a {1} are left out.|{0} of {1} {2} has no {3}.|{0} of {1} {2} have no {3}.|These are in {0} currencies ({1} and more) and are added up as they are. Split them by {2} to see each.|These are in {0} currencies ({1}) and are added up as they are. Split them by {2} to see each.|
The last {0} days are drawn. The table has all of them.|The last {0} weeks are drawn. The table has all of them.|The last {0} months are drawn. The table has all of them.|The last {0} years are drawn. The table has all of them.|{0} with several counts in each.|The {0} highest are drawn. The table has all of them.|
Day|Week|Month|Year|One figure|Bars|Shares of the whole|Line|Table|
Report|Reports|Overview|Time|New report|Change|Make your own from this|Save the numbers|Print or save as PDF|Close|Hide the numbers|Show the numbers|
That did not work. Try again.|Nothing to show for this time.|The shared reports could not be read.|Your reports could not be read.|That report is no longer here.|There is nothing in this report that the app still keeps.|
Everyone who can see these records|Everyone in {0}|{0} (only you)|Mini makes this one from what {0} keeps.|{0} made it.|Only you see this report.|
Only you see this report until the connection is back. Then everyone who can see these records does.|Only you see this report until the connection is back. Then everyone in {0} does.|Everyone who can see these records sees this report.|Everyone in {0} sees this report.|
The numbers are in your downloads, as a spreadsheet.|The print window did not open here, so the report is in your downloads. Open it in a browser and print it there.|Weekly summary|Name|
Give the report a name.|Add a figure or a chart first.|The shared records are still opening.|There is room for {0} reports of your own. Remove one you do not need.|Saved. Everyone who can see these records sees it.|Saved. Everyone in {0} sees it.|Saved.|Save|
Change the report|Time it starts with|Who sees it|Only me|What it shows|Move up: {0}|Move down: {0}|Change: {0}|Take out: {0}|
Add the figures and charts you want to look at together.|Add a figure or chart|Remove this report|Cancel|
Remove “{0}”?|It goes for everyone who can see these records. The records stay as they are.|It goes for everyone in {0}. The records stay as they are.|The records stay as they are.|Keep it|Remove|“{0}” was removed.|Undo|It is back.|
What fits|Change it|About|Count|Split by|One step is a|Show as|Only those with|Anything|That is|How it looks|Back|Add|Done|
Show the records|Press a number to see its records.|Show {0} more|Select several|Copy the numbers|Copied|Several of them…|
This quarter|Last quarter|Last year|Other dates…|From|To|the quarter before|the year before|the day before|the {0} days before|
And by|Nothing else|All|Total|Archived|With archived ({0})|Without archived|
You were making this report. It is as you left it.`), ...REPORT_REFUSALS],
  said: {
    de: `Gesamter Zeitraum|Letzte 7 Tage|Letzte 30 Tage|Dieser Monat|Letzter Monat|Dieses Jahr|
in den 7 Tagen davor|in den 30 Tagen davor|im Monat davor|Genauso viel wie {0}|{0} höher als {1}|{0} niedriger als {1}|{0} mehr als {1}|{0} weniger als {1}|{0} weniger als {1}|
Summe von {0}|Durchschnitt von {0}|Durchschnitt von {0}|Anzahl {0}|Nichts, nur eine Zahl|Tag des Hinzufügens|Wer es hinzugefügt hat|
Nicht bekannt|Ohne {0}|Ohne Angabe|Ja|Nein|{0}: nein|Ohne Namen|ein entfernter Eintrag|Person|Sonstige ({0})|Datum|Keine Angabe|
{0} nach {1}|{0} nach Person, die sie hinzugefügt hat|{0} nach Tag|{0} nach Woche|{0} nach Monat|{0} nach Jahr|{0} nach Tag des Hinzufügens|{0}, {1}: ja oder nein|{0}, {1}|Woche vom {0}|{0}.|
Ohne {1}, daher nicht dabei: {0}.|Ohne {1}, daher nicht dabei: {0}.|{2} ohne {3}: {0} von {1}.|{2} ohne {3}: {0} von {1}.|Hier stehen {0} Währungen ({1} und weitere), die ohne Umrechnung zusammengezählt sind. Nach {2} aufteilen, um jede einzeln zu sehen.|Hier stehen {0} Währungen ({1}), die ohne Umrechnung zusammengezählt sind. Nach {2} aufteilen, um jede einzeln zu sehen.|
Gezeichnet sind die letzten {0} Tage. In der Tabelle stehen alle.|Gezeichnet sind die letzten {0} Wochen. In der Tabelle stehen alle.|Gezeichnet sind die letzten {0} Monate. In der Tabelle stehen alle.|Gezeichnet sind die letzten {0} Jahre. In der Tabelle stehen alle.|{0} mit mehreren Angaben zählt bei jeder mit.|Gezeichnet sind die {0} höchsten. In der Tabelle stehen alle.|
Tag|Woche|Monat|Jahr|Eine Zahl|Balken|Anteile am Ganzen|Linie|Tabelle|
Bericht|Berichte|Überblick|Zeitraum|Neuer Bericht|Ändern|Eigenen daraus machen|Zahlen speichern|Drucken oder als PDF speichern|Schließen|Zahlen ausblenden|Zahlen anzeigen|
Das hat nicht geklappt. Bitte noch einmal versuchen.|Für diesen Zeitraum gibt es nichts zu zeigen.|Die geteilten Berichte konnten nicht gelesen werden.|Ihre Berichte konnten nicht gelesen werden.|Diesen Bericht gibt es nicht mehr.|Von dem, was dieser Bericht zeigt, führt die App nichts mehr.|
Alle, die diese Einträge sehen|Alle in {0}|{0} (nur Sie)|Diesen Bericht erstellt Mini aus dem, was in {0} steht.|Erstellt von {0}.|Nur Sie sehen diesen Bericht.|
Nur Sie sehen diesen Bericht, bis die Verbindung wieder da ist. Danach sehen ihn alle, die diese Einträge sehen.|Nur Sie sehen diesen Bericht, bis die Verbindung wieder da ist. Danach sehen ihn alle in {0}.|Alle, die diese Einträge sehen, sehen auch diesen Bericht.|Alle in {0} sehen diesen Bericht.|
Die Zahlen liegen als Tabelle in Ihren Downloads.|Das Druckfenster ging hier nicht auf, deshalb liegt der Bericht in Ihren Downloads. Bitte im Browser öffnen und dort drucken.|Wochenübersicht|Name|
Bitte dem Bericht einen Namen geben.|Bitte zuerst eine Zahl oder ein Diagramm hinzufügen.|Die geteilten Einträge werden noch geöffnet.|Es ist Platz für {0} eigene Berichte. Bitte einen entfernen, den Sie nicht brauchen.|Gespeichert. Alle, die diese Einträge sehen, sehen ihn.|Gespeichert. Alle in {0} sehen ihn.|Gespeichert.|Speichern|
Bericht ändern|Zeitraum zu Beginn|Wer ihn sieht|Nur ich|Was er zeigt|Nach oben: {0}|Nach unten: {0}|Ändern: {0}|Herausnehmen: {0}|
Fügen Sie die Zahlen und Diagramme hinzu, die Sie zusammen ansehen möchten.|Zahl oder Diagramm hinzufügen|Diesen Bericht entfernen|Abbrechen|
„{0}“ entfernen?|Er verschwindet für alle, die diese Einträge sehen. Die Einträge bleiben, wie sie sind.|Er verschwindet für alle in {0}. Die Einträge bleiben, wie sie sind.|Die Einträge bleiben, wie sie sind.|Behalten|Entfernen|„{0}“ wurde entfernt.|Rückgängig|Der Bericht ist wieder da.|
Passend zum Zeitraum|Ändern|Worum es geht|Zählen|Aufteilen nach|Ein Schritt ist|Anzeigen als|Nur mit|Beliebig|Und zwar|So sieht es aus|Zurück|Hinzufügen|Fertig|
Einträge anzeigen|Drücken Sie auf eine Zahl, um ihre Einträge zu sehen.|{0} weitere anzeigen|Mehrere auswählen|Zahlen kopieren|Kopiert|Mehrere davon…|
Dieses Quartal|Letztes Quartal|Letztes Jahr|Andere Tage…|Von|Bis|im Quartal davor|im Jahr davor|am Tag davor|in den {0} Tagen davor|
Und nach|Nichts weiter|Alle|Summe|Archiviert|Mit den archivierten ({0})|Ohne die archivierten|
Sie waren gerade bei diesem Bericht. Alles ist, wie Sie es verlassen haben.|
Es ist Platz für 40 geteilte Berichte. Bitte einen entfernen, den niemand braucht.|Dieser Bericht ist zu groß. Bitte einige Diagramme herausnehmen.|Jemand anders hat diesen Bericht zuerst geändert, deshalb wurde Ihre Änderung nicht gespeichert. Bitte ansehen und dann noch einmal ändern.|Sie können diesen Bericht ansehen, aber nicht ändern.|Sie sind offline. Bitte noch einmal versuchen, wenn Sie verbunden sind.|Die geteilten Einträge werden noch geöffnet. Bitte gleich noch einmal versuchen.`,
    fr: `Toute la période|7 derniers jours|30 derniers jours|Ce mois-ci|Le mois dernier|Cette année|
les 7 jours précédents|les 30 jours précédents|le mois précédent|Autant que {0}|{0} au-dessus par rapport à : {1}|{0} au-dessous par rapport à : {1}|{0} de plus que {1}|{0} de moins que {1}|{0} de moins que {1}|
Somme de {0}|Moyenne de {0}|Moyenne de {0}|Nombre : {0}|Rien, un seul chiffre|Jour d’ajout|Auteur de l’ajout|
Inconnu|Sans {0}|Sans réponse|Oui|Non|{0} : non|Sans nom|un élément supprimé|Personne|Autres ({0})|date|Aucun|
{0} par {1}|{0} par auteur de l’ajout|{0} par jour|{0} par semaine|{0} par mois|{0} par année|{0} par jour d’ajout|{0}, {1} : oui ou non|{0}, {1}|Semaine du {0}|{0}.|
Sans {1}, donc non compris : {0}.|Sans {1}, donc non compris : {0}.|{2} sans {3} : {0} sur {1}.|{2} sans {3} : {0} sur {1}.|Il y a ici {0} devises ({1} et d’autres), additionnées telles quelles. Répartissez par {2} pour voir chacune.|Il y a ici {0} devises ({1}), additionnées telles quelles. Répartissez par {2} pour voir chacune.|
Le graphique montre les {0} derniers jours. Le tableau les contient tous.|Le graphique montre les {0} dernières semaines. Le tableau les contient toutes.|Le graphique montre les {0} derniers mois. Le tableau les contient tous.|Le graphique montre les {0} dernières années. Le tableau les contient toutes.|{0} avec plusieurs valeurs : compte dans chacune.|Le graphique montre les {0} plus élevés. Le tableau contient tout.|
Jour|Semaine|Mois|Année|Un seul chiffre|Barres|Parts du total|Courbe|Tableau|
Rapport|Rapports|Vue d’ensemble|Période|Nouveau rapport|Modifier|Créer le vôtre à partir de celui-ci|Enregistrer les chiffres|Imprimer ou enregistrer en PDF|Fermer|Masquer les chiffres|Afficher les chiffres|
Cela n’a pas fonctionné. Réessayez.|Rien à afficher pour cette période.|Les rapports partagés n’ont pas pu être lus.|Vos rapports n’ont pas pu être lus.|Ce rapport n’existe plus.|L’application ne conserve plus rien de ce que montre ce rapport.|
Toute personne qui voit ces données|Tout le monde dans {0}|{0} (vous seulement)|Mini établit ce rapport à partir de ce que contient {0}.|Créé par {0}.|Vous seul voyez ce rapport.|
Vous seul voyez ce rapport jusqu’au retour de la connexion. Ensuite, toute personne qui voit ces données le verra.|Vous seul voyez ce rapport jusqu’au retour de la connexion. Ensuite, tout le monde dans {0} le verra.|Toute personne qui voit ces données voit ce rapport.|Tout le monde dans {0} voit ce rapport.|
Les chiffres sont dans vos téléchargements, sous forme de feuille de calcul.|La fenêtre d’impression ne s’est pas ouverte ici, le rapport est donc dans vos téléchargements. Ouvrez-le dans un navigateur et imprimez-le de là.|Résumé de la semaine|Nom|
Donnez un nom au rapport.|Ajoutez d’abord un chiffre ou un graphique.|Les données partagées sont en cours d’ouverture.|Vous pouvez avoir {0} rapports à vous. Supprimez-en un dont vous n’avez pas besoin.|Enregistré. Toute personne qui voit ces données le voit.|Enregistré. Tout le monde dans {0} le voit.|Enregistré.|Enregistrer|
Modifier le rapport|Période au départ|Qui le voit|Moi uniquement|Ce qu’il montre|Monter : {0}|Descendre : {0}|Modifier : {0}|Retirer : {0}|
Ajoutez les chiffres et les graphiques que vous voulez voir ensemble.|Ajouter un chiffre ou un graphique|Supprimer ce rapport|Annuler|
Supprimer « {0} » ?|Il disparaît pour toute personne qui voit ces données. Les données restent telles quelles.|Il disparaît pour tout le monde dans {0}. Les données restent telles quelles.|Les données restent telles quelles.|Le garder|Supprimer|« {0} » a été supprimé.|Annuler l’action|Le rapport est de retour.|
Selon la période|Modifier|Sujet|Compter|Répartir par|Un pas correspond à|Afficher en|Seulement selon|Tout|Valeur|Aperçu|Retour|Ajouter|Terminé|
Afficher les données|Appuyez sur un chiffre pour voir ses données.|En afficher {0} de plus|En sélectionner plusieurs|Copier les chiffres|Copié|Plusieurs…|
Ce trimestre|Le trimestre dernier|L’année dernière|Autres dates…|Du|Au|le trimestre précédent|l’année précédente|le jour précédent|les {0} jours précédents|
Et par|Rien d’autre|Ensemble|Total|Archivés|Avec les archivés ({0})|Sans les archivés|
Vous étiez en train de créer ce rapport. Il est tel que vous l’avez laissé.|
Il y a de la place pour 40 rapports partagés. Supprimez-en un dont personne n’a besoin.|Ce rapport est trop volumineux. Retirez quelques graphiques.|Quelqu’un d’autre a modifié ce rapport avant vous, votre version n’a donc pas été enregistrée. Regardez la sienne, puis modifiez-le de nouveau.|Vous pouvez voir ce rapport, mais pas le modifier.|Vous êtes hors ligne. Réessayez une fois la connexion rétablie.|Les données partagées sont en cours d’ouverture. Réessayez dans un instant.`,
    es: `Todo el tiempo|Últimos 7 días|Últimos 30 días|Este mes|El mes pasado|Este año|
los 7 días anteriores|los 30 días anteriores|el mes anterior|Lo mismo que {0}|{0} más alto que {1}|{0} más bajo que {1}|{0} más que {1}|{0} menos que {1}|{0} menos que {1}|
Suma de {0}|Promedio de {0}|Promedio de {0}|Cantidad de {0}|Nada, una sola cifra|Día en que se añadió|Quién lo añadió|
No se sabe|Sin {0}|Sin respuesta|Sí|No|{0}: no|Sin nombre|uno que se eliminó|Persona|Otros ({0})|fecha|Ninguno|
{0} por {1}|{0} por quien lo añadió|{0} por día|{0} por semana|{0} por mes|{0} por año|{0} por día en que se añadió|{0}, {1}: sí o no|{0}, {1}|Semana del {0}|{0}.|
Sin {1}, no se incluye: {0}.|Sin {1}, no se incluyen: {0}.|{2} sin {3}: {0} de {1}.|{2} sin {3}: {0} de {1}.|Aquí hay {0} monedas ({1} y más) sumadas tal como están. Divida por {2} para ver cada una.|Aquí hay {0} monedas ({1}) sumadas tal como están. Divida por {2} para ver cada una.|
Se muestran los últimos {0} días. La tabla los tiene todos.|Se muestran las últimas {0} semanas. La tabla las tiene todas.|Se muestran los últimos {0} meses. La tabla los tiene todos.|Se muestran los últimos {0} años. La tabla los tiene todos.|{0} con varios valores: cuenta en cada uno.|Se muestran los {0} más altos. La tabla los tiene todos.|
Día|Semana|Mes|Año|Una sola cifra|Barras|Partes del total|Línea|Tabla|
Informe|Informes|Resumen|Periodo|Informe nuevo|Cambiar|Crear uno propio a partir de este|Guardar las cifras|Imprimir o guardar como PDF|Cerrar|Ocultar las cifras|Mostrar las cifras|
No funcionó. Inténtelo de nuevo.|No hay nada que mostrar en este periodo.|No se pudieron leer los informes compartidos.|No se pudieron leer sus informes.|Ese informe ya no está aquí.|La aplicación ya no guarda nada de lo que muestra este informe.|
Quien pueda ver estos registros|Todos en {0}|{0} (solo usted)|Mini hace este informe con lo que guarda {0}.|Creado por {0}.|Solo usted ve este informe.|
Solo usted ve este informe hasta que vuelva la conexión. Después lo verá quien pueda ver estos registros.|Solo usted ve este informe hasta que vuelva la conexión. Después lo verán todos en {0}.|Quien puede ver estos registros ve este informe.|Todos en {0} ven este informe.|
Las cifras están en sus descargas, como hoja de cálculo.|La ventana de impresión no se abrió aquí, así que el informe está en sus descargas. Ábralo en un navegador e imprímalo allí.|Resumen semanal|Nombre|
Póngale un nombre al informe.|Añada primero una cifra o un gráfico.|Los registros compartidos aún se están abriendo.|Hay sitio para {0} informes propios. Elimine uno que no necesite.|Guardado. Lo ve quien pueda ver estos registros.|Guardado. Todos en {0} lo ven.|Guardado.|Guardar|
Cambiar el informe|Periodo inicial|Quién lo ve|Solo yo|Qué muestra|Subir: {0}|Bajar: {0}|Cambiar: {0}|Quitar: {0}|
Añada las cifras y los gráficos que quiera ver juntos.|Añadir una cifra o un gráfico|Eliminar este informe|Cancelar|
¿Eliminar “{0}”?|Desaparece para quien pueda ver estos registros. Los registros quedan como están.|Desaparece para todos en {0}. Los registros quedan como están.|Los registros quedan como están.|Conservarlo|Eliminar|“{0}” se eliminó.|Deshacer|El informe ha vuelto.|
Lo que convenga|Cambiar|Sobre|Contar|Dividir por|Cada paso es|Mostrar como|Solo los que tengan|Cualquiera|Valor|Vista previa|Atrás|Añadir|Listo|
Mostrar los registros|Pulse una cifra para ver sus registros.|Mostrar {0} más|Seleccionar varios|Copiar las cifras|Copiado|Varios de ellos…|
Este trimestre|El trimestre pasado|El año pasado|Otras fechas…|Desde|Hasta|el trimestre anterior|el año anterior|el día anterior|los {0} días anteriores|
Y por|Nada más|Todo|Total|Archivados|Con los archivados ({0})|Sin los archivados|
Estaba usted haciendo este informe. Está como lo dejó.|
Hay sitio para 40 informes compartidos. Elimine uno que nadie necesite.|Este informe es demasiado grande. Quite algunos gráficos.|Otra persona cambió este informe antes, así que su cambio no se guardó. Mire esa versión y vuelva a cambiarlo.|Puede ver este informe, pero no cambiarlo.|No tiene conexión. Inténtelo de nuevo cuando la tenga.|Los registros compartidos aún se están abriendo. Inténtelo de nuevo en un momento.`,
    pt: `Todo o período|Últimos 7 dias|Últimos 30 dias|Este mês|Mês passado|Este ano|
os 7 dias anteriores|os 30 dias anteriores|o mês anterior|O mesmo que {0}|{0} mais alto que {1}|{0} mais baixo que {1}|{0} a mais que {1}|{0} a menos que {1}|{0} a menos que {1}|
Soma de {0}|Média de {0}|Média de {0}|Quantidade de {0}|Nada, um só número|Dia em que foi adicionado|Quem adicionou|
Não se sabe|Sem {0}|Sem resposta|Sim|Não|{0}: não|Sem nome|um que foi removido|Pessoa|Outros ({0})|data|Nenhum|
{0} por {1}|{0} por quem adicionou|{0} por dia|{0} por semana|{0} por mês|{0} por ano|{0} por dia em que foi adicionado|{0}, {1}: sim ou não|{0}, {1}|Semana de {0}|{0}.|
Sem {1}, fora da conta: {0}.|Sem {1}, fora da conta: {0}.|{2} sem {3}: {0} de {1}.|{2} sem {3}: {0} de {1}.|Aqui há {0} moedas ({1} e outras) somadas como estão. Divida por {2} para ver cada uma.|Aqui há {0} moedas ({1}) somadas como estão. Divida por {2} para ver cada uma.|
O gráfico mostra os últimos {0} dias. A tabela tem todos.|O gráfico mostra as últimas {0} semanas. A tabela tem todas.|O gráfico mostra os últimos {0} meses. A tabela tem todos.|O gráfico mostra os últimos {0} anos. A tabela tem todos.|{0} com vários valores: conta em cada um.|O gráfico mostra os {0} mais altos. A tabela tem todos.|
Dia|Semana|Mês|Ano|Um só número|Barras|Partes do total|Linha|Tabela|
Relatório|Relatórios|Visão geral|Período|Novo relatório|Alterar|Criar o seu a partir deste|Salvar os números|Imprimir ou salvar em PDF|Fechar|Ocultar os números|Mostrar os números|
Não deu certo. Tente de novo.|Nada para mostrar neste período.|Não foi possível ler os relatórios compartilhados.|Não foi possível ler os seus relatórios.|Esse relatório não está mais aqui.|O aplicativo não guarda mais nada do que este relatório mostra.|
Quem pode ver estes registros|Todos em {0}|{0} (só você)|O Mini faz este relatório com o que {0} guarda.|Criado por {0}.|Só você vê este relatório.|
Só você vê este relatório até a conexão voltar. Depois, quem pode ver estes registros também o verá.|Só você vê este relatório até a conexão voltar. Depois, todos em {0} o verão.|Quem pode ver estes registros vê este relatório.|Todos em {0} veem este relatório.|
Os números estão nos seus downloads, como planilha.|A janela de impressão não abriu aqui, por isso o relatório está nos seus downloads. Abra-o em um navegador e imprima de lá.|Resumo da semana|Nome|
Dê um nome ao relatório.|Adicione primeiro um número ou um gráfico.|Os registros compartilhados ainda estão sendo abertos.|Há espaço para {0} relatórios seus. Remova um de que não precise.|Salvo. Quem pode ver estes registros o vê.|Salvo. Todos em {0} o veem.|Salvo.|Salvar|
Alterar o relatório|Período inicial|Quem vê|Só eu|O que mostra|Mover para cima: {0}|Mover para baixo: {0}|Alterar: {0}|Tirar: {0}|
Adicione os números e gráficos que quer ver juntos.|Adicionar um número ou gráfico|Remover este relatório|Cancelar|
Remover “{0}”?|Ele some para quem pode ver estes registros. Os registros ficam como estão.|Ele some para todos em {0}. Os registros ficam como estão.|Os registros ficam como estão.|Manter|Remover|“{0}” foi removido.|Desfazer|O relatório voltou.|
O que couber|Alterar|Sobre|Contar|Dividir por|Cada passo é|Mostrar como|Só os que têm|Qualquer um|Valor|Prévia|Voltar|Adicionar|Concluir|
Mostrar os registros|Toque em um número para ver os registros dele.|Mostrar mais {0}|Selecionar vários|Copiar os números|Copiado|Vários deles…|
Este trimestre|Trimestre passado|Ano passado|Outras datas…|De|Até|o trimestre anterior|o ano anterior|o dia anterior|os {0} dias anteriores|
E por|Mais nada|Tudo|Total|Arquivados|Com os arquivados ({0})|Sem os arquivados|
Você estava fazendo este relatório. Ele está como você deixou.|
Há espaço para 40 relatórios compartilhados. Remova um de que ninguém precise.|Este relatório é grande demais. Tire alguns gráficos.|Outra pessoa alterou este relatório antes, por isso o seu não foi salvo. Veja o dela e altere de novo.|Você pode ver este relatório, mas não alterá-lo.|Você está sem conexão. Tente de novo quando ela voltar.|Os registros compartilhados ainda estão sendo abertos. Tente de novo em um instante.`,
    it: `Tutto il periodo|Ultimi 7 giorni|Ultimi 30 giorni|Questo mese|Mese scorso|Quest’anno|
i 7 giorni precedenti|i 30 giorni precedenti|il mese precedente|Come {0}|{0} in più rispetto a: {1}|{0} in meno rispetto a: {1}|{0} in più rispetto a: {1}|{0} in meno rispetto a: {1}|{0} in meno rispetto a: {1}|
Somma di {0}|Media di {0}|Media di {0}|Numero di {0}|Niente, una sola cifra|Giorno dell’aggiunta|Chi l’ha aggiunto|
Non noto|Senza {0}|Senza risposta|Sì|No|{0}: no|Senza nome|un elemento rimosso|Persona|Altro ({0})|data|Nessuno|
{0} per {1}|{0} per autore dell’aggiunta|{0} per giorno|{0} per settimana|{0} per mese|{0} per anno|{0} per giorno dell’aggiunta|{0}, {1}: sì o no|{0}, {1}|Settimana del {0}|{0}.|
Senza {1}, quindi fuori dal conto: {0}.|Senza {1}, quindi fuori dal conto: {0}.|{2} senza {3}: {0} su {1}.|{2} senza {3}: {0} su {1}.|Qui ci sono {0} valute ({1} e altre) sommate così come sono. Suddividi per {2} per vederle una a una.|Qui ci sono {0} valute ({1}) sommate così come sono. Suddividi per {2} per vederle una a una.|
Il grafico mostra gli ultimi {0} giorni. La tabella li contiene tutti.|Il grafico mostra le ultime {0} settimane. La tabella le contiene tutte.|Il grafico mostra gli ultimi {0} mesi. La tabella li contiene tutti.|Il grafico mostra gli ultimi {0} anni. La tabella li contiene tutti.|{0} con più valori: conta in ognuno.|Il grafico mostra i {0} più alti. La tabella li contiene tutti.|
Giorno|Settimana|Mese|Anno|Una sola cifra|Barre|Parti del totale|Linea|Tabella|
Report|Report|Panoramica|Periodo|Nuovo report|Modifica|Crea il tuo da questo|Salva i numeri|Stampa o salva in PDF|Chiudi|Nascondi i numeri|Mostra i numeri|
Non ha funzionato. Riprova.|Niente da mostrare per questo periodo.|Non è stato possibile leggere i report condivisi.|Non è stato possibile leggere i tuoi report.|Quel report non è più qui.|L’app non conserva più nulla di ciò che questo report mostra.|
Chi può vedere questi dati|Tutti in {0}|{0} (solo tu)|Mini crea questo report da ciò che contiene {0}.|Creato da {0}.|Solo tu vedi questo report.|
Solo tu vedi questo report finché non torna la connessione. Poi lo vedrà chi può vedere questi dati.|Solo tu vedi questo report finché non torna la connessione. Poi lo vedranno tutti in {0}.|Chi può vedere questi dati vede questo report.|Tutti in {0} vedono questo report.|
I numeri sono nei tuoi download, come foglio di calcolo.|La finestra di stampa qui non si è aperta, quindi il report è nei tuoi download. Aprilo in un browser e stampalo da lì.|Riepilogo settimanale|Nome|
Dai un nome al report.|Aggiungi prima una cifra o un grafico.|I dati condivisi si stanno ancora aprendo.|C’è posto per {0} report tuoi. Rimuovine uno che non ti serve.|Salvato. Lo vede chi può vedere questi dati.|Salvato. Lo vedono tutti in {0}.|Salvato.|Salva|
Modifica il report|Periodo iniziale|Chi lo vede|Solo io|Cosa mostra|Sposta su: {0}|Sposta giù: {0}|Modifica: {0}|Togli: {0}|
Aggiungi le cifre e i grafici che vuoi guardare insieme.|Aggiungi una cifra o un grafico|Rimuovi questo report|Annulla|
Rimuovere “{0}”?|Scompare per chi può vedere questi dati. I dati restano come sono.|Scompare per tutti in {0}. I dati restano come sono.|I dati restano come sono.|Tienilo|Rimuovi|“{0}” è stato rimosso.|Annulla azione|Il report è di nuovo qui.|
Quello che va bene|Modifica|Argomento|Conta|Suddividi per|Ogni passo è|Mostra come|Solo quelli con|Qualsiasi|Valore|Anteprima|Indietro|Aggiungi|Fatto|
Mostra i dati|Premi un numero per vedere i suoi dati.|Mostrane altri {0}|Seleziona più dati|Copia i numeri|Copiato|Più di uno…|
Questo trimestre|Trimestre scorso|Anno scorso|Altre date…|Dal|Al|il trimestre precedente|l’anno precedente|il giorno precedente|i {0} giorni precedenti|
E per|Nient’altro|Tutti|Totale|Archiviati|Con gli archiviati ({0})|Senza gli archiviati|
Stavi creando questo report. È come l’avevi lasciato.|
C’è posto per 40 report condivisi. Rimuovine uno che non serve a nessuno.|Questo report è troppo grande. Togli qualche grafico.|Qualcun altro ha modificato questo report prima di te, quindi il tuo non è stato salvato. Guarda il suo e poi modificalo di nuovo.|Puoi guardare questo report, ma non modificarlo.|Non c’è connessione. Riprova quando sarà tornata.|I dati condivisi si stanno ancora aprendo. Riprova tra un momento.`,
    nl: `Hele periode|Laatste 7 dagen|Laatste 30 dagen|Deze maand|Vorige maand|Dit jaar|
de 7 dagen ervoor|de 30 dagen ervoor|de maand ervoor|Hetzelfde als {0}|{0} hoger dan {1}|{0} lager dan {1}|{0} meer dan {1}|{0} minder dan {1}|{0} minder dan {1}|
Som van {0}|Gemiddelde van {0}|Gemiddelde van {0}|Aantal {0}|Niets, één cijfer|Dag van toevoegen|Wie het toevoegde|
Niet bekend|Geen {0}|Geen antwoord|Ja|Nee|{0}: nee|Zonder naam|een verwijderd item|Persoon|Overig ({0})|datum|Geen|
{0} per {1}|{0} per persoon die toevoegde|{0} per dag|{0} per week|{0} per maand|{0} per jaar|{0} per dag van toevoegen|{0}, {1}: ja of nee|{0}, {1}|Week van {0}|{0}.|
Zonder {1}, dus niet meegeteld: {0}.|Zonder {1}, dus niet meegeteld: {0}.|{2} zonder {3}: {0} van {1}.|{2} zonder {3}: {0} van {1}.|Hier staan {0} valuta’s ({1} en meer), zonder omrekenen opgeteld. Splits op {2} om ze apart te zien.|Hier staan {0} valuta’s ({1}), zonder omrekenen opgeteld. Splits op {2} om ze apart te zien.|
De grafiek toont de laatste {0} dagen. In de tabel staan ze allemaal.|De grafiek toont de laatste {0} weken. In de tabel staan ze allemaal.|De grafiek toont de laatste {0} maanden. In de tabel staan ze allemaal.|De grafiek toont de laatste {0} jaren. In de tabel staan ze allemaal.|{0} met meerdere waarden telt bij elk mee.|De grafiek toont de {0} hoogste. In de tabel staan ze allemaal.|
Dag|Week|Maand|Jaar|Eén cijfer|Balken|Delen van het geheel|Lijn|Tabel|
Rapport|Rapporten|Overzicht|Periode|Nieuw rapport|Wijzigen|Maak er een eigen van|Cijfers opslaan|Afdrukken of opslaan als pdf|Sluiten|Cijfers verbergen|Cijfers tonen|
Dat is niet gelukt. Probeer het opnieuw.|Niets te tonen voor deze periode.|De gedeelde rapporten konden niet worden gelezen.|Uw rapporten konden niet worden gelezen.|Dat rapport is er niet meer.|De app bewaart niets meer van wat dit rapport laat zien.|
Iedereen die deze items ziet|Iedereen in {0}|{0} (alleen u)|Mini maakt dit rapport van wat {0} bewaart.|Gemaakt door {0}.|Alleen u ziet dit rapport.|
Alleen u ziet dit rapport tot de verbinding terug is. Daarna ziet iedereen die deze items ziet het ook.|Alleen u ziet dit rapport tot de verbinding terug is. Daarna ziet iedereen in {0} het.|Iedereen die deze items ziet, ziet dit rapport.|Iedereen in {0} ziet dit rapport.|
De cijfers staan in uw downloads, als spreadsheet.|Het afdrukvenster ging hier niet open, dus het rapport staat in uw downloads. Open het in een browser en druk het daar af.|Weekoverzicht|Naam|
Geef het rapport een naam.|Voeg eerst een cijfer of grafiek toe.|De gedeelde items worden nog geopend.|Er is ruimte voor {0} eigen rapporten. Verwijder er een die u niet nodig hebt.|Opgeslagen. Iedereen die deze items ziet, ziet het.|Opgeslagen. Iedereen in {0} ziet het.|Opgeslagen.|Opslaan|
Rapport wijzigen|Periode bij openen|Wie het ziet|Alleen ik|Wat het laat zien|Omhoog: {0}|Omlaag: {0}|Wijzigen: {0}|Eruit halen: {0}|
Voeg de cijfers en grafieken toe die u samen wilt bekijken.|Cijfer of grafiek toevoegen|Dit rapport verwijderen|Annuleren|
“{0}” verwijderen?|Het verdwijnt voor iedereen die deze items ziet. De items blijven zoals ze zijn.|Het verdwijnt voor iedereen in {0}. De items blijven zoals ze zijn.|De items blijven zoals ze zijn.|Behouden|Verwijderen|“{0}” is verwijderd.|Ongedaan maken|Het rapport is terug.|
Wat past|Wijzigen|Onderwerp|Tellen|Splitsen op|Eén stap is een|Tonen als|Alleen met|Alles|Waarde|Zo ziet het eruit|Terug|Toevoegen|Klaar|
Items tonen|Druk op een cijfer om de items te zien.|Nog {0} tonen|Meerdere selecteren|Cijfers kopiëren|Gekopieerd|Meerdere hiervan…|
Dit kwartaal|Vorig kwartaal|Vorig jaar|Andere data…|Van|Tot en met|het kwartaal ervoor|het jaar ervoor|de dag ervoor|de {0} dagen ervoor|
En op|Niets meer|Alles|Totaal|Gearchiveerd|Met wat gearchiveerd is ({0})|Zonder wat gearchiveerd is|
U was dit rapport aan het maken. Het is zoals u het achterliet.|
Er is ruimte voor 40 gedeelde rapporten. Verwijder er een die niemand nodig heeft.|Dit rapport is te groot. Haal er wat grafieken uit.|Iemand anders wijzigde dit rapport eerst, dus uw wijziging is niet opgeslagen. Bekijk die versie en wijzig het dan opnieuw.|U kunt dit rapport bekijken, maar niet wijzigen.|U bent offline. Probeer het opnieuw als u verbinding hebt.|De gedeelde items worden nog geopend. Probeer het zo opnieuw.`,
    sv: `Hela perioden|Senaste 7 dagarna|Senaste 30 dagarna|Den här månaden|Förra månaden|I år|
de 7 dagarna innan|de 30 dagarna innan|månaden innan|Samma som {0}|{0} högre än {1}|{0} lägre än {1}|{0} mer än {1}|{0} mindre än {1}|{0} färre än {1}|
Summa av {0}|Medelvärde av {0}|Medelvärde av {0}|Antal {0}|Inget, en siffra|Dagen den lades till|Vem som lade till|
Okänt|Utan {0}|Inget svar|Ja|Nej|{0}: nej|Utan namn|en som har tagits bort|Person|Övrigt ({0})|datum|Inget|
{0} per {1}|{0} per person som lade till|{0} per dag|{0} per vecka|{0} per månad|{0} per år|{0} per dag de lades till|{0}, {1}: ja eller nej|{0}, {1}|Veckan från {0}|{0}.|
Utan {1} och därför inte med: {0}.|Utan {1} och därför inte med: {0}.|{2} utan {3}: {0} av {1}.|{2} utan {3}: {0} av {1}.|Här finns {0} valutor ({1} med flera) som är summerade som de är. Dela upp efter {2} för att se var och en.|Här finns {0} valutor ({1}) som är summerade som de är. Dela upp efter {2} för att se var och en.|
Diagrammet visar de senaste {0} dagarna. Tabellen har alla.|Diagrammet visar de senaste {0} veckorna. Tabellen har alla.|Diagrammet visar de senaste {0} månaderna. Tabellen har alla.|Diagrammet visar de senaste {0} åren. Tabellen har alla.|{0} med flera värden räknas i varje.|Diagrammet visar de {0} högsta. Tabellen har alla.|
Dag|Vecka|Månad|År|En siffra|Staplar|Andelar av helheten|Linje|Tabell|
Rapport|Rapporter|Översikt|Period|Ny rapport|Ändra|Gör en egen av den här|Spara siffrorna|Skriv ut eller spara som PDF|Stäng|Dölj siffrorna|Visa siffrorna|
Det gick inte. Försök igen.|Inget att visa för den här perioden.|De delade rapporterna kunde inte läsas.|Dina rapporter kunde inte läsas.|Den rapporten finns inte längre.|Appen har inget kvar av det som rapporten visar.|
Alla som ser de här posterna|Alla i {0}|{0} (bara du)|Mini gör den här rapporten av det som finns i {0}.|Skapad av {0}.|Bara du ser den här rapporten.|
Bara du ser rapporten tills anslutningen är tillbaka. Sedan ser alla som ser de här posterna den.|Bara du ser rapporten tills anslutningen är tillbaka. Sedan ser alla i {0} den.|Alla som ser de här posterna ser rapporten.|Alla i {0} ser rapporten.|
Siffrorna finns bland dina hämtade filer, som ett kalkylblad.|Utskriftsfönstret öppnades inte här, så rapporten finns bland dina hämtade filer. Öppna den i en webbläsare och skriv ut den där.|Veckosammanfattning|Namn|
Ge rapporten ett namn.|Lägg till en siffra eller ett diagram först.|De delade posterna öppnas fortfarande.|Det finns plats för {0} egna rapporter. Ta bort en som du inte behöver.|Sparad. Alla som ser de här posterna ser den.|Sparad. Alla i {0} ser den.|Sparad.|Spara|
Ändra rapporten|Period från början|Vem som ser den|Bara jag|Vad den visar|Flytta upp: {0}|Flytta ned: {0}|Ändra: {0}|Plocka bort: {0}|
Lägg till de siffror och diagram som du vill se tillsammans.|Lägg till en siffra eller ett diagram|Ta bort rapporten|Avbryt|
Ta bort ”{0}”?|Den försvinner för alla som ser de här posterna. Posterna är kvar som de är.|Den försvinner för alla i {0}. Posterna är kvar som de är.|Posterna är kvar som de är.|Behåll|Ta bort|”{0}” togs bort.|Ångra|Rapporten är tillbaka.|
Det som passar|Ändra|Vad det gäller|Räkna|Dela upp efter|Ett steg är|Visa som|Bara de med|Vad som helst|Värde|Så ser det ut|Tillbaka|Lägg till|Klar|
Visa posterna|Tryck på en siffra för att se dess poster.|Visa {0} till|Välj flera|Kopiera siffrorna|Kopierat|Flera av dem…|
Det här kvartalet|Förra kvartalet|Förra året|Andra datum…|Från|Till|kvartalet innan|året innan|dagen innan|de {0} dagarna innan|
Och efter|Inget mer|Alla|Summa|Arkiverade|Med de arkiverade ({0})|Utan de arkiverade|
Du höll på med den här rapporten. Den är som du lämnade den.|
Det finns plats för 40 delade rapporter. Ta bort en som ingen behöver.|Rapporten är för stor. Plocka bort några diagram.|Någon annan ändrade rapporten först, så din sparades inte. Titta på den versionen och ändra sedan igen.|Du kan se rapporten men inte ändra den.|Du är offline. Försök igen när du är ansluten.|De delade posterna öppnas fortfarande. Försök igen om en stund.`,
    pl: `Cały okres|Ostatnie 7 dni|Ostatnie 30 dni|Ten miesiąc|Poprzedni miesiąc|Ten rok|
w poprzednich 7 dniach|w poprzednich 30 dniach|w poprzednim miesiącu|Tyle samo co {0}|O {0} wyżej niż {1}|O {0} niżej niż {1}|O {0} więcej niż {1}|O {0} mniej niż {1}|O {0} mniej niż {1}|
suma: {0}|średnia: {0}|Średnia: {0}|Liczba: {0}|Bez podziału, jedna liczba|Dzień dodania|Kto dodał|
Nie wiadomo|{0}: brak|Brak odpowiedzi|Tak|Nie|{0}: nie|Bez nazwy|usunięta pozycja|Osoba|Inne ({0})|data|Brak|
{0} według: {1}|{0} według osoby, która dodała|{0} według dni|{0} według tygodni|{0} według miesięcy|{0} według lat|{0} według dnia dodania|{0}, {1}: tak lub nie|{0}, {1}|Tydzień od {0}|{0}.|
Pominięto, bo pole „{1}” jest puste: {0}.|Pominięto, bo pole „{1}” jest puste: {0}.|{2}, puste pole „{3}”: {0} z {1}.|{2}, puste pole „{3}”: {0} z {1}.|Różne waluty: {0} ({1} i inne). Zsumowano je bez przeliczania. Aby zobaczyć każdą osobno, podziel według pola „{2}”.|Różne waluty: {0} ({1}). Zsumowano je bez przeliczania. Aby zobaczyć każdą osobno, podziel według pola „{2}”.|
Wykres pokazuje ostatnie dni: {0}. W tabeli są wszystkie.|Wykres pokazuje ostatnie tygodnie: {0}. W tabeli są wszystkie.|Wykres pokazuje ostatnie miesiące: {0}. W tabeli są wszystkie.|Wykres pokazuje ostatnie lata: {0}. W tabeli są wszystkie.|{0} z kilkoma wartościami liczy się w każdej z nich.|Wykres pokazuje najwyższe wartości: {0}. W tabeli są wszystkie.|
Dzień|Tydzień|Miesiąc|Rok|Jedna liczba|Słupki|Udział w całości|Linia|Tabela|
Raport|Raporty|Przegląd|Okres|Nowy raport|Zmień|Zrób własny na podstawie tego|Zapisz liczby|Drukuj lub zapisz jako PDF|Zamknij|Ukryj liczby|Pokaż liczby|
To się nie udało. Spróbuj ponownie.|W tym okresie nie ma czego pokazać.|Nie udało się odczytać udostępnionych raportów.|Nie udało się odczytać Twoich raportów.|Tego raportu już tu nie ma.|Aplikacja nie przechowuje już niczego, co pokazuje ten raport.|
Każdy, kto widzi te dane|Wszyscy w {0}|{0} (tylko Ty)|Mini tworzy ten raport z tego, co przechowuje {0}.|Autor: {0}.|Tylko Ty widzisz ten raport.|
Tylko Ty widzisz ten raport, dopóki nie wróci połączenie. Potem zobaczy go każdy, kto widzi te dane.|Tylko Ty widzisz ten raport, dopóki nie wróci połączenie. Potem zobaczą go wszyscy w {0}.|Każdy, kto widzi te dane, widzi ten raport.|Wszyscy w {0} widzą ten raport.|
Liczby są w pobranych plikach jako arkusz.|Okno drukowania się tu nie otworzyło, więc raport jest w pobranych plikach. Otwórz go w przeglądarce i wydrukuj stamtąd.|Podsumowanie tygodnia|Nazwa|
Nadaj raportowi nazwę.|Najpierw dodaj liczbę lub wykres.|Udostępnione dane jeszcze się otwierają.|Limit własnych raportów: {0}. Usuń ten, którego nie potrzebujesz.|Zapisano. Widzi go każdy, kto widzi te dane.|Zapisano. Widzą go wszyscy w {0}.|Zapisano.|Zapisz|
Zmień raport|Okres na początek|Kto go widzi|Tylko ja|Co pokazuje|Przesuń w górę: {0}|Przesuń w dół: {0}|Zmień: {0}|Wyjmij: {0}|
Dodaj liczby i wykresy, które chcesz oglądać razem.|Dodaj liczbę lub wykres|Usuń ten raport|Anuluj|
Usunąć „{0}”?|Zniknie dla każdego, kto widzi te dane. Dane pozostaną bez zmian.|Zniknie dla wszystkich w {0}. Dane pozostaną bez zmian.|Dane pozostaną bez zmian.|Zostaw|Usuń|Usunięto „{0}”.|Cofnij|Raport wrócił.|
Dopasuj|Zmień|Czego dotyczy|Co liczyć|Podziel według|Jeden krok to|Pokaż jako|Tylko z polem|Dowolne|Wartość|Tak to wygląda|Wstecz|Dodaj|Gotowe|
Pokaż dane|Naciśnij liczbę, aby zobaczyć jej dane.|Pokaż więcej: {0}|Zaznacz kilka|Kopiuj liczby|Skopiowano|Kilka z nich…|
Ten kwartał|Poprzedni kwartał|Poprzedni rok|Inne daty…|Od|Do|w poprzednim kwartale|w poprzednim roku|w poprzednim dniu|w poprzednich {0} dniach|
I według|Nic więcej|Wszystko|Suma|W archiwum|Z tymi w archiwum ({0})|Bez tych w archiwum|
Ten raport był w trakcie tworzenia. Wszystko jest tak, jak zostało.|
Limit udostępnionych raportów to 40. Usuń ten, którego nikt nie potrzebuje.|Ten raport jest za duży. Wyjmij kilka wykresów.|Ktoś inny wcześniej zmienił ten raport, więc Twoja wersja nie została zapisana. Obejrzyj tamtą i zmień ponownie.|Możesz oglądać ten raport, ale nie możesz go zmienić.|Brak połączenia. Spróbuj ponownie, gdy wróci.|Udostępnione dane jeszcze się otwierają. Spróbuj ponownie za chwilę.`,
    tr: `Tüm zamanlar|Son 7 gün|Son 30 gün|Bu ay|Geçen ay|Bu yıl|
Önceki 7 güne göre|Önceki 30 güne göre|Önceki aya göre|{0} aynı|{1} {0} daha yüksek|{1} {0} daha düşük|{1} {0} daha fazla|{1} {0} daha az|{1} {0} daha az|
Toplam {0}|Ortalama {0}|Ortalama {0}|{0} sayısı|Hiçbiri, tek sayı|Eklendiği gün|Ekleyen kişi|
Bilinmiyor|{0} yok|Yanıt yok|Evet|Hayır|{0}: hayır|Adsız|kaldırılmış bir kayıt|Kişi|Diğer ({0})|tarih|Yok|
{1} bazında {0}|Ekleyen kişi bazında {0}|Gün bazında {0}|Hafta bazında {0}|Ay bazında {0}|Yıl bazında {0}|Eklendiği gün bazında {0}|{0}, {1}: evet veya hayır|{0}, {1}|{0} haftası|{0}.|
{1} bilgisi olmadığı için sayılmayan: {0}.|{1} bilgisi olmadığı için sayılmayan: {0}.|{2}, {3} bilgisi olmayan: {0} / {1}.|{2}, {3} bilgisi olmayan: {0} / {1}.|Burada {0} para birimi var ({1} ve diğerleri) ve çevrilmeden toplandılar. Her birini görmek için {2} bazında ayırın.|Burada {0} para birimi var ({1}) ve çevrilmeden toplandılar. Her birini görmek için {2} bazında ayırın.|
Grafikte son {0} gün var. Tümü tabloda.|Grafikte son {0} hafta var. Tümü tabloda.|Grafikte son {0} ay var. Tümü tabloda.|Grafikte son {0} yıl var. Tümü tabloda.|Birden çok değeri olan {0} her birinde sayılır.|Grafikte en yüksek {0} değer var. Tümü tabloda.|
Gün|Hafta|Ay|Yıl|Tek sayı|Çubuklar|Bütünün payları|Çizgi|Tablo|
Rapor|Raporlar|Genel bakış|Zaman|Yeni rapor|Değiştir|Bundan kendinizinkini yapın|Sayıları kaydet|Yazdır veya PDF olarak kaydet|Kapat|Sayıları gizle|Sayıları göster|
Olmadı. Tekrar deneyin.|Bu zaman için gösterilecek bir şey yok.|Paylaşılan raporlar okunamadı.|Raporlarınız okunamadı.|O rapor artık burada değil.|Uygulama, bu raporun gösterdiği hiçbir şeyi artık tutmuyor.|
Bu kayıtları görebilen herkes|Herkes: {0}|{0} (yalnızca siz)|Mini bu raporu {0} uygulamasındaki kayıtlardan yapar.|Oluşturan: {0}.|Bu raporu yalnızca siz görüyorsunuz.|
Bağlantı geri gelene kadar bu raporu yalnızca siz görüyorsunuz. Sonra bu kayıtları görebilen herkes görür.|Bağlantı geri gelene kadar bu raporu yalnızca siz görüyorsunuz. Sonra {0} içindeki herkes görür.|Bu kayıtları görebilen herkes bu raporu görür.|{0} içindeki herkes bu raporu görür.|
Sayılar, hesap tablosu olarak indirilenlerinizde.|Yazdırma penceresi burada açılmadı, bu yüzden rapor indirilenlerinizde. Bir tarayıcıda açıp oradan yazdırın.|Haftalık özet|Ad|
Rapora bir ad verin.|Önce bir sayı veya grafik ekleyin.|Paylaşılan kayıtlar hâlâ açılıyor.|Kendi raporlarınız için {0} yer var. Gerekmeyen birini kaldırın.|Kaydedildi. Bu kayıtları görebilen herkes görür.|Kaydedildi. {0} içindeki herkes görür.|Kaydedildi.|Kaydet|
Raporu değiştir|Başlangıçtaki zaman|Kim görür|Yalnızca ben|Ne gösterir|Yukarı taşı: {0}|Aşağı taşı: {0}|Değiştir: {0}|Çıkar: {0}|
Birlikte görmek istediğiniz sayıları ve grafikleri ekleyin.|Sayı veya grafik ekle|Bu raporu kaldır|Vazgeç|
“{0}” kaldırılsın mı?|Bu kayıtları görebilen herkes için kaybolur. Kayıtlar olduğu gibi kalır.|{0} içindeki herkes için kaybolur. Kayıtlar olduğu gibi kalır.|Kayıtlar olduğu gibi kalır.|Kalsın|Kaldır|“{0}” kaldırıldı.|Geri al|Rapor geri geldi.|
Uygun olan|Değiştir|Konu|Say|Şuna göre ayır|Bir adım|Gösterim|Yalnızca şu alan|Hepsi|Değer|Görünümü|Geri|Ekle|Bitti|
Kayıtları göster|Kayıtlarını görmek için bir sayıya basın.|{0} tane daha göster|Birden fazla seç|Sayıları kopyala|Kopyalandı|Birden fazlası…|
Bu çeyrek|Geçen çeyrek|Geçen yıl|Başka tarihler…|Başlangıç|Bitiş|Önceki çeyreğe göre|Önceki yıla göre|Önceki güne göre|Önceki {0} güne göre|
Ve şuna göre|Başka yok|Hepsi|Toplam|Arşivlenenler|Arşivlenenlerle birlikte ({0})|Arşivlenenler olmadan|
Bu raporu hazırlıyordunuz. Bıraktığınız gibi duruyor.|
Paylaşılan raporlar için 40 yer var. Kimseye gerekmeyen birini kaldırın.|Bu rapor çok büyük. Birkaç grafiği çıkarın.|Bu raporu önce başkası değiştirdi, bu yüzden sizinki kaydedilmedi. Onunkine bakıp yeniden değiştirin.|Bu rapora bakabilirsiniz ama değiştiremezsiniz.|Çevrimdışısınız. Bağlandığınızda tekrar deneyin.|Paylaşılan kayıtlar hâlâ açılıyor. Birazdan tekrar deneyin.`,
    ru: `Всё время|Последние 7 дней|Последние 30 дней|Этот месяц|Прошлый месяц|Этот год|
за предыдущие 7 дней|за предыдущие 30 дней|за предыдущий месяц|Столько же, сколько {0}|На {0} выше, чем {1}|На {0} ниже, чем {1}|На {0} больше, чем {1}|На {0} меньше, чем {1}|На {0} меньше, чем {1}|
сумма: {0}|среднее: {0}|Среднее: {0}|Количество: {0}|Без разбивки, одно число|День добавления|Кто добавил|
Неизвестно|{0}: не указано|Без ответа|Да|Нет|{0}: нет|Без названия|удалённая запись|Человек|Другое ({0})|дата|Нет|
{0} по полю «{1}»|{0} по тем, кто добавил|{0} по дням|{0} по неделям|{0} по месяцам|{0} по годам|{0} по дню добавления|{0}, {1}: да или нет|{0}, {1}|Неделя с {0}|{0}.|
Не учтено, так как не заполнено поле «{1}»: {0}.|Не учтено, так как не заполнено поле «{1}»: {0}.|{2}, не заполнено поле «{3}»: {0} из {1}.|{2}, не заполнено поле «{3}»: {0} из {1}.|Разных валют: {0} ({1} и другие). Они сложены без пересчёта. Чтобы видеть каждую отдельно, разбейте по полю «{2}».|Разных валют: {0} ({1}). Они сложены без пересчёта. Чтобы видеть каждую отдельно, разбейте по полю «{2}».|
На графике последние дни: {0}. В таблице есть все.|На графике последние недели: {0}. В таблице есть все.|На графике последние месяцы: {0}. В таблице есть все.|На графике последние годы: {0}. В таблице есть все.|{0}, где значений несколько: учтено в каждом.|На графике самые высокие: {0}. В таблице есть все.|
День|Неделя|Месяц|Год|Одно число|Столбцы|Доли целого|Линия|Таблица|
Отчёт|Отчёты|Обзор|Период|Новый отчёт|Изменить|Сделать свой на его основе|Сохранить числа|Напечатать или сохранить в PDF|Закрыть|Скрыть числа|Показать числа|
Не получилось. Попробуйте ещё раз.|За этот период показать нечего.|Не удалось прочитать общие отчёты.|Не удалось прочитать ваши отчёты.|Этого отчёта здесь больше нет.|Приложение больше не хранит ничего из того, что показывает этот отчёт.|
Каждый, кто видит эти записи|Все в {0}|{0} (только вы)|Mini составляет этот отчёт из того, что хранит {0}.|Автор: {0}.|Этот отчёт видите только вы.|
Пока нет связи, этот отчёт видите только вы. Потом его увидит каждый, кто видит эти записи.|Пока нет связи, этот отчёт видите только вы. Потом его увидят все в {0}.|Этот отчёт видит каждый, кто видит эти записи.|Этот отчёт видят все в {0}.|
Числа лежат в загрузках, в виде таблицы.|Окно печати здесь не открылось, поэтому отчёт лежит в загрузках. Откройте его в браузере и напечатайте оттуда.|Итоги недели|Название|
Дайте отчёту название.|Сначала добавьте число или график.|Общие записи ещё открываются.|Своих отчётов может быть не больше {0}. Удалите ненужный.|Сохранено. Отчёт видит каждый, кто видит эти записи.|Сохранено. Отчёт видят все в {0}.|Сохранено.|Сохранить|
Изменить отчёт|Период в начале|Кто его видит|Только я|Что он показывает|Выше: {0}|Ниже: {0}|Изменить: {0}|Убрать: {0}|
Добавьте числа и графики, которые хотите видеть вместе.|Добавить число или график|Удалить этот отчёт|Отмена|
Удалить «{0}»?|Он исчезнет у каждого, кто видит эти записи. Сами записи останутся как есть.|Он исчезнет у всех в {0}. Сами записи останутся как есть.|Записи останутся как есть.|Оставить|Удалить|Удалено: «{0}».|Отменить|Отчёт снова здесь.|
По длине периода|Изменить|О чём|Что считать|Разбить по|Один шаг|Показать как|Только с полем|Любые|Значение|Как это выглядит|Назад|Добавить|Готово|
Показать записи|Нажмите на число, чтобы увидеть его записи.|Показать ещё {0}|Выбрать несколько|Копировать числа|Скопировано|Несколько из них…|
Этот квартал|Прошлый квартал|Прошлый год|Другие даты…|С|По|за предыдущий квартал|за предыдущий год|за предыдущий день|за предыдущие {0} дн.|
И ещё по полю|Больше ничего|Все|Итого|В архиве|С архивными ({0})|Без архивных|
Вы составляли этот отчёт. Всё осталось как было.|
Общих отчётов может быть не больше 40. Удалите тот, что никому не нужен.|Этот отчёт слишком большой. Уберите несколько графиков.|Кто-то другой изменил этот отчёт раньше, поэтому ваш вариант не сохранён. Посмотрите чужой и измените ещё раз.|Этот отчёт можно смотреть, но не менять.|Нет связи. Попробуйте ещё раз, когда она появится.|Общие записи ещё открываются. Попробуйте чуть позже.`,
    id: `Sepanjang waktu|7 hari terakhir|30 hari terakhir|Bulan ini|Bulan lalu|Tahun ini|
7 hari sebelumnya|30 hari sebelumnya|bulan sebelumnya|Sama dengan {0}|{0} lebih tinggi dari {1}|{0} lebih rendah dari {1}|{0} lebih banyak dari {1}|{0} lebih sedikit dari {1}|{0} lebih sedikit dari {1}|
Total {0}|Rata-rata {0}|Rata-rata {0}|Jumlah {0}|Tidak dibagi, satu angka|Hari ditambahkan|Siapa yang menambahkan|
Tidak diketahui|Tanpa {0}|Tanpa jawaban|Ya|Tidak|{0}: tidak|Tanpa nama|yang sudah dihapus|Orang|Lainnya ({0})|tanggal|Tidak ada|
{0} menurut {1}|{0} menurut yang menambahkan|{0} per hari|{0} per minggu|{0} per bulan|{0} per tahun|{0} menurut hari ditambahkan|{0}, {1}: ya atau tidak|{0}, {1}|Minggu mulai {0}|{0}.|
Tanpa {1}, jadi tidak dihitung: {0}.|Tanpa {1}, jadi tidak dihitung: {0}.|{2} tanpa {3}: {0} dari {1}.|{2} tanpa {3}: {0} dari {1}.|Di sini ada {0} mata uang ({1} dan lainnya) yang dijumlahkan apa adanya. Bagi menurut {2} untuk melihat masing-masing.|Di sini ada {0} mata uang ({1}) yang dijumlahkan apa adanya. Bagi menurut {2} untuk melihat masing-masing.|
Grafik menunjukkan {0} hari terakhir. Semuanya ada di tabel.|Grafik menunjukkan {0} minggu terakhir. Semuanya ada di tabel.|Grafik menunjukkan {0} bulan terakhir. Semuanya ada di tabel.|Grafik menunjukkan {0} tahun terakhir. Semuanya ada di tabel.|{0} dengan beberapa nilai dihitung di masing-masing.|Grafik menunjukkan {0} yang tertinggi. Semuanya ada di tabel.|
Hari|Minggu|Bulan|Tahun|Satu angka|Batang|Bagian dari keseluruhan|Garis|Tabel|
Laporan|Laporan|Ringkasan|Waktu|Laporan baru|Ubah|Buat milik Anda dari ini|Simpan angkanya|Cetak atau simpan sebagai PDF|Tutup|Sembunyikan angkanya|Tampilkan angkanya|
Tidak berhasil. Coba lagi.|Tidak ada yang bisa ditampilkan untuk waktu ini.|Laporan bersama tidak dapat dibaca.|Laporan Anda tidak dapat dibaca.|Laporan itu sudah tidak ada di sini.|Aplikasi tidak lagi menyimpan apa pun yang ditampilkan laporan ini.|
Semua yang bisa melihat catatan ini|Semua orang di {0}|{0} (hanya Anda)|Mini membuat laporan ini dari yang disimpan {0}.|Dibuat oleh {0}.|Hanya Anda yang melihat laporan ini.|
Hanya Anda yang melihat laporan ini sampai koneksi kembali. Setelah itu, semua yang bisa melihat catatan ini juga melihatnya.|Hanya Anda yang melihat laporan ini sampai koneksi kembali. Setelah itu, semua orang di {0} juga melihatnya.|Semua yang bisa melihat catatan ini melihat laporan ini.|Semua orang di {0} melihat laporan ini.|
Angkanya ada di unduhan Anda, sebagai lembar kerja.|Jendela cetak tidak terbuka di sini, jadi laporannya ada di unduhan Anda. Buka di peramban dan cetak dari sana.|Ringkasan mingguan|Nama|
Beri nama laporan ini.|Tambahkan angka atau grafik dulu.|Catatan bersama masih dibuka.|Ada tempat untuk {0} laporan milik sendiri. Hapus satu yang tidak diperlukan.|Tersimpan. Semua yang bisa melihat catatan ini melihatnya.|Tersimpan. Semua orang di {0} melihatnya.|Tersimpan.|Simpan|
Ubah laporan|Waktu awalnya|Siapa yang melihat|Hanya saya|Yang ditampilkan|Naikkan: {0}|Turunkan: {0}|Ubah: {0}|Keluarkan: {0}|
Tambahkan angka dan grafik yang ingin Anda lihat bersama.|Tambah angka atau grafik|Hapus laporan ini|Batal|
Hapus “{0}”?|Laporan ini hilang bagi semua yang bisa melihat catatan ini. Catatannya tetap seperti semula.|Laporan ini hilang bagi semua orang di {0}. Catatannya tetap seperti semula.|Catatannya tetap seperti semula.|Simpan saja|Hapus|“{0}” sudah dihapus.|Urungkan|Laporannya kembali.|
Yang sesuai|Ubah|Tentang|Hitung|Bagi menurut|Satu langkah adalah|Tampilkan sebagai|Hanya yang punya|Apa saja|Nilainya|Tampilannya|Kembali|Tambah|Selesai|
Tampilkan catatannya|Tekan sebuah angka untuk melihat catatannya.|Tampilkan {0} lagi|Pilih beberapa|Salin angkanya|Tersalin|Beberapa di antaranya…|
Kuartal ini|Kuartal lalu|Tahun lalu|Tanggal lain…|Dari|Sampai|kuartal sebelumnya|tahun sebelumnya|hari sebelumnya|{0} hari sebelumnya|
Dan menurut|Tidak ada lagi|Semua|Total|Diarsipkan|Dengan yang diarsipkan ({0})|Tanpa yang diarsipkan|
Anda sedang membuat laporan ini. Semuanya masih seperti saat ditinggalkan.|
Ada tempat untuk 40 laporan bersama. Hapus satu yang tidak diperlukan siapa pun.|Laporan ini terlalu besar. Keluarkan beberapa grafik.|Orang lain lebih dulu mengubah laporan ini, jadi milik Anda tidak disimpan. Lihat versinya, lalu ubah lagi.|Anda bisa melihat laporan ini, tetapi tidak bisa mengubahnya.|Anda sedang offline. Coba lagi saat sudah terhubung.|Catatan bersama masih dibuka. Coba lagi sebentar lagi.`,
    vi: `Toàn bộ thời gian|7 ngày qua|30 ngày qua|Tháng này|Tháng trước|Năm nay|
7 ngày trước đó|30 ngày trước đó|tháng trước đó|Bằng với {0}|Cao hơn {1}: {0}|Thấp hơn {1}: {0}|Nhiều hơn {1}: {0}|Ít hơn {1}: {0}|Ít hơn {1}: {0}|
Tổng {0}|Trung bình {0}|Trung bình {0}|Số lượng {0}|Không chia, một con số|Ngày thêm|Người thêm|
Không rõ|Không có {0}|Không có câu trả lời|Có|Không|{0}: không|Chưa có tên|một mục đã bị xóa|Người|Khác ({0})|ngày|Không có|
{0} theo {1}|{0} theo người thêm|{0} theo ngày|{0} theo tuần|{0} theo tháng|{0} theo năm|{0} theo ngày thêm|{0}, {1}: có hoặc không|{0}, {1}|Tuần từ {0}|{0}.|
Không có {1} nên không tính: {0}.|Không có {1} nên không tính: {0}.|{2} không có {3}: {0} trên {1}.|{2} không có {3}: {0} trên {1}.|Ở đây có {0} loại tiền ({1} và loại khác), được cộng nguyên như vậy. Hãy chia theo {2} để xem từng loại.|Ở đây có {0} loại tiền ({1}), được cộng nguyên như vậy. Hãy chia theo {2} để xem từng loại.|
Biểu đồ cho thấy {0} ngày gần nhất. Bảng có tất cả.|Biểu đồ cho thấy {0} tuần gần nhất. Bảng có tất cả.|Biểu đồ cho thấy {0} tháng gần nhất. Bảng có tất cả.|Biểu đồ cho thấy {0} năm gần nhất. Bảng có tất cả.|{0} có nhiều giá trị được tính ở từng giá trị.|Biểu đồ cho thấy {0} mục cao nhất. Bảng có tất cả.|
Ngày|Tuần|Tháng|Năm|Một con số|Thanh|Phần trong tổng thể|Đường|Bảng|
Báo cáo|Báo cáo|Tổng quan|Thời gian|Báo cáo mới|Thay đổi|Tạo báo cáo của bạn từ đây|Lưu các con số|In hoặc lưu thành PDF|Đóng|Ẩn các con số|Hiện các con số|
Chưa được. Hãy thử lại.|Không có gì để hiển thị cho thời gian này.|Không đọc được các báo cáo dùng chung.|Không đọc được các báo cáo của bạn.|Báo cáo đó không còn ở đây.|Ứng dụng không còn lưu gì trong những thứ báo cáo này hiển thị.|
Ai xem được các mục này|Mọi người trong {0}|{0} (chỉ mình bạn)|Mini tạo báo cáo này từ những gì {0} lưu giữ.|Tạo bởi {0}.|Chỉ mình bạn thấy báo cáo này.|
Chỉ mình bạn thấy báo cáo này cho đến khi có lại kết nối. Sau đó, ai xem được các mục này đều thấy.|Chỉ mình bạn thấy báo cáo này cho đến khi có lại kết nối. Sau đó, mọi người trong {0} đều thấy.|Ai xem được các mục này đều thấy báo cáo này.|Mọi người trong {0} đều thấy báo cáo này.|
Các con số nằm trong mục tải xuống của bạn, dưới dạng bảng tính.|Cửa sổ in không mở được ở đây, nên báo cáo nằm trong mục tải xuống của bạn. Hãy mở trong trình duyệt rồi in từ đó.|Tóm tắt tuần|Tên|
Hãy đặt tên cho báo cáo.|Hãy thêm một con số hoặc biểu đồ trước.|Các mục dùng chung vẫn đang mở.|Có chỗ cho {0} báo cáo của riêng bạn. Hãy xóa một báo cáo không cần.|Đã lưu. Ai xem được các mục này đều thấy.|Đã lưu. Mọi người trong {0} đều thấy.|Đã lưu.|Lưu|
Thay đổi báo cáo|Thời gian ban đầu|Ai thấy|Chỉ mình tôi|Nội dung hiển thị|Đưa lên: {0}|Đưa xuống: {0}|Thay đổi: {0}|Bỏ ra: {0}|
Hãy thêm các con số và biểu đồ bạn muốn xem cùng nhau.|Thêm con số hoặc biểu đồ|Xóa báo cáo này|Hủy|
Xóa “{0}”?|Báo cáo sẽ mất với mọi người xem được các mục này. Các mục vẫn giữ nguyên.|Báo cáo sẽ mất với mọi người trong {0}. Các mục vẫn giữ nguyên.|Các mục vẫn giữ nguyên.|Giữ lại|Xóa|Đã xóa “{0}”.|Hoàn tác|Báo cáo đã trở lại.|
Tự chọn cho phù hợp|Thay đổi|Về|Đếm|Chia theo|Mỗi bước là một|Hiển thị dạng|Chỉ những mục có|Bất kỳ|Giá trị|Hình thức|Quay lại|Thêm|Xong|
Hiện các mục|Nhấn vào một con số để xem các mục của nó.|Hiện thêm {0}|Chọn nhiều mục|Sao chép các con số|Đã sao chép|Nhiều mục trong số đó…|
Quý này|Quý trước|Năm trước|Ngày khác…|Từ|Đến|quý trước đó|năm trước đó|ngày trước đó|{0} ngày trước đó|
Và theo|Không thêm gì|Tất cả|Tổng|Đã lưu trữ|Gồm cả mục đã lưu trữ ({0})|Không gồm mục đã lưu trữ|
Bạn đang tạo báo cáo này. Mọi thứ vẫn như lúc bạn rời đi.|
Có chỗ cho 40 báo cáo dùng chung. Hãy xóa một báo cáo không ai cần.|Báo cáo này quá lớn. Hãy bỏ bớt vài biểu đồ.|Người khác đã thay đổi báo cáo này trước, nên bản của bạn chưa được lưu. Hãy xem bản của họ rồi thay đổi lại.|Bạn có thể xem báo cáo này nhưng không thể thay đổi.|Bạn đang ngoại tuyến. Hãy thử lại khi có kết nối.|Các mục dùng chung vẫn đang mở. Hãy thử lại sau giây lát.`,
    hi: `पूरा समय|पिछले 7 दिन|पिछले 30 दिन|इस महीने|पिछला महीना|इस साल|
उससे पहले के 7 दिनों|उससे पहले के 30 दिनों|उससे पहले के महीने|{0} के बराबर|{1} की तुलना में {0} ऊपर|{1} की तुलना में {0} नीचे|{1} की तुलना में {0} ज़्यादा|{1} की तुलना में {0} कम|{1} की तुलना में {0} कम|
कुल {0}|औसत {0}|औसत {0}|संख्या: {0}|कुछ नहीं, एक ही आँकड़ा|जोड़ने का दिन|किसने जोड़ा|
पता नहीं|{0} नहीं|कोई जवाब नहीं|हाँ|नहीं|{0}: नहीं|बिना नाम|हटाई गई प्रविष्टि|व्यक्ति|अन्य ({0})|तारीख|कोई नहीं|
{1} के अनुसार {0}|जोड़ने वाले के अनुसार {0}|दिन के अनुसार {0}|सप्ताह के अनुसार {0}|महीने के अनुसार {0}|साल के अनुसार {0}|जोड़ने के दिन के अनुसार {0}|{0}, {1}: हाँ या नहीं|{0}, {1}|{0} से शुरू सप्ताह|{0}।|
{1} न होने से छोड़े गए: {0}।|{1} न होने से छोड़े गए: {0}।|{2}, जिनमें {3} नहीं: {1} में से {0}।|{2}, जिनमें {3} नहीं: {1} में से {0}।|यहाँ {0} मुद्राएँ हैं ({1} और अन्य) और इन्हें बिना बदले जोड़ा गया है। हर एक को देखने के लिए {2} के अनुसार बाँटें।|यहाँ {0} मुद्राएँ हैं ({1}) और इन्हें बिना बदले जोड़ा गया है। हर एक को देखने के लिए {2} के अनुसार बाँटें।|
चार्ट में पिछले {0} दिन हैं। तालिका में सभी हैं।|चार्ट में पिछले {0} सप्ताह हैं। तालिका में सभी हैं।|चार्ट में पिछले {0} महीने हैं। तालिका में सभी हैं।|चार्ट में पिछले {0} साल हैं। तालिका में सभी हैं।|कई मान वाले {0} की गिनती हर मान में है।|चार्ट में सबसे ऊँचे {0} हैं। तालिका में सभी हैं।|
दिन|सप्ताह|महीना|साल|एक आँकड़ा|पट्टियाँ|पूरे में हिस्सा|रेखा|तालिका|
रिपोर्ट|रिपोर्टें|सारांश|समय|नई रिपोर्ट|बदलें|इससे अपनी रिपोर्ट बनाएँ|आँकड़े सहेजें|प्रिंट करें या PDF में सहेजें|बंद करें|आँकड़े छिपाएँ|आँकड़े दिखाएँ|
यह नहीं हो सका। फिर कोशिश करें।|इस समय के लिए दिखाने को कुछ नहीं है।|साझा रिपोर्टें पढ़ी नहीं जा सकीं।|आपकी रिपोर्टें पढ़ी नहीं जा सकीं।|वह रिपोर्ट अब यहाँ नहीं है।|इस रिपोर्ट में जो दिखता है, ऐप अब उसमें से कुछ नहीं रखता।|
जो भी ये रिकॉर्ड देख सकता है|सभी लोग: {0}|{0} (सिर्फ़ आप)|Mini यह रिपोर्ट {0} में रखे रिकॉर्ड से बनाता है।|बनाने वाले: {0}।|यह रिपोर्ट सिर्फ़ आपको दिखती है।|
कनेक्शन लौटने तक यह रिपोर्ट सिर्फ़ आपको दिखती है। फिर यह उन सबको दिखेगी जो ये रिकॉर्ड देख सकते हैं।|कनेक्शन लौटने तक यह रिपोर्ट सिर्फ़ आपको दिखती है। फिर यह {0} में सभी लोगों को दिखेगी।|यह रिपोर्ट उन सबको दिखती है जो ये रिकॉर्ड देख सकते हैं।|यह रिपोर्ट {0} में सभी लोगों को दिखती है।|
आँकड़े आपके डाउनलोड में स्प्रेडशीट के रूप में हैं।|यहाँ प्रिंट की विंडो नहीं खुली, इसलिए रिपोर्ट आपके डाउनलोड में है। उसे ब्राउज़र में खोलकर वहाँ से प्रिंट करें।|साप्ताहिक सारांश|नाम|
रिपोर्ट को नाम दें।|पहले कोई आँकड़ा या चार्ट जोड़ें।|साझा रिकॉर्ड अभी खुल रहे हैं।|आपकी अपनी {0} रिपोर्टों के लिए जगह है। जिसकी ज़रूरत न हो, उसे हटाएँ।|सहेजी गई। यह उन सबको दिखती है जो ये रिकॉर्ड देख सकते हैं।|सहेजी गई। यह {0} में सभी लोगों को दिखती है।|सहेजी गई।|सहेजें|
रिपोर्ट बदलें|शुरू का समय|किसे दिखती है|सिर्फ़ मैं|यह क्या दिखाती है|ऊपर ले जाएँ: {0}|नीचे ले जाएँ: {0}|बदलें: {0}|निकालें: {0}|
वे आँकड़े और चार्ट जोड़ें जिन्हें आप साथ में देखना चाहते हैं।|आँकड़ा या चार्ट जोड़ें|यह रिपोर्ट हटाएँ|रद्द करें|
“{0}” हटाएँ?|यह उन सबके लिए हट जाएगी जो ये रिकॉर्ड देख सकते हैं। रिकॉर्ड जैसे हैं वैसे रहेंगे।|यह {0} में सभी लोगों के लिए हट जाएगी। रिकॉर्ड जैसे हैं वैसे रहेंगे।|रिकॉर्ड जैसे हैं वैसे रहेंगे।|रहने दें|हटाएँ|“{0}” हटाई गई।|वापस लाएँ|रिपोर्ट वापस आ गई है।|
जो ठीक बैठे|बदलें|किसके बारे में|क्या गिनें|किसके अनुसार बाँटें|एक चरण|कैसे दिखाएँ|सिर्फ़ वे जिनमें|कुछ भी|मान|यह ऐसा दिखता है|वापस|जोड़ें|हो गया|
रिकॉर्ड दिखाएँ|किसी आँकड़े के रिकॉर्ड देखने के लिए उसे दबाएँ।|{0} और दिखाएँ|कई चुनें|आँकड़े कॉपी करें|कॉपी हो गया|इनमें से कई…|
इस तिमाही|पिछली तिमाही|पिछले साल|दूसरी तारीखें…|से|तक|उससे पहले की तिमाही|उससे पहले के साल|उससे पहले के दिन|उससे पहले के {0} दिनों|
और इसके अनुसार|और कुछ नहीं|सभी|कुल|संग्रहित|संग्रहित के साथ ({0})|संग्रहित के बिना|
आप यह रिपोर्ट बना रहे थे। यह वैसी ही है जैसी आपने छोड़ी थी।|
40 साझा रिपोर्टों के लिए जगह है। जिसकी किसी को ज़रूरत न हो, उसे हटाएँ।|यह रिपोर्ट बहुत बड़ी है। कुछ चार्ट निकालें।|किसी और ने यह रिपोर्ट पहले बदल दी, इसलिए आपका बदलाव सहेजा नहीं गया। उनका देखें, फिर दोबारा बदलें।|आप यह रिपोर्ट देख सकते हैं, पर बदल नहीं सकते।|आप ऑफ़लाइन हैं। कनेक्शन होने पर फिर कोशिश करें।|साझा रिकॉर्ड अभी खुल रहे हैं। थोड़ी देर में फिर कोशिश करें।`,
    ta: `எல்லா நாட்களும்|கடந்த 7 நாட்கள்|கடந்த 30 நாட்கள்|இந்த மாதம்|கடந்த மாதம்|இந்த ஆண்டு|
அதற்கு முந்தைய 7 நாட்களுடன்|அதற்கு முந்தைய 30 நாட்களுடன்|அதற்கு முந்தைய மாதத்துடன்|{0} ஒப்பிட்டால் அதே அளவு|{1} ஒப்பிட்டால் {0} உயர்வு|{1} ஒப்பிட்டால் {0} குறைவு|{1} ஒப்பிட்டால் {0} அதிகம்|{1} ஒப்பிட்டால் {0} குறைவு|{1} ஒப்பிட்டால் {0} குறைவு|
மொத்த {0}|சராசரி {0}|சராசரி {0}|எண்ணிக்கை: {0}|எதுவுமில்லை, ஒரே எண்|சேர்க்கப்பட்ட நாள்|சேர்த்தவர்|
தெரியவில்லை|{0} இல்லை|பதில் இல்லை|ஆம்|இல்லை|{0}: இல்லை|பெயரில்லை|நீக்கப்பட்ட ஒன்று|நபர்|மற்றவை ({0})|தேதி|எதுவுமில்லை|
{1} வாரியாக {0}|சேர்த்தவர் வாரியாக {0}|நாள் வாரியாக {0}|வாரம் வாரியாக {0}|மாதம் வாரியாக {0}|ஆண்டு வாரியாக {0}|சேர்க்கப்பட்ட நாள் வாரியாக {0}|{0}, {1}: ஆம் அல்லது இல்லை|{0}, {1}|{0} தொடங்கும் வாரம்|{0}.|
{1} இல்லாததால் சேர்க்கப்படாதவை: {0}.|{1} இல்லாததால் சேர்க்கப்படாதவை: {0}.|{2}, {3} இல்லாதவை: {1} இல் {0}.|{2}, {3} இல்லாதவை: {1} இல் {0}.|இங்கே {0} நாணயங்கள் உள்ளன ({1} மற்றும் பிற); அவை மாற்றாமல் கூட்டப்பட்டுள்ளன. ஒவ்வொன்றையும் பார்க்க {2} வாரியாகப் பிரிக்கவும்.|இங்கே {0} நாணயங்கள் உள்ளன ({1}); அவை மாற்றாமல் கூட்டப்பட்டுள்ளன. ஒவ்வொன்றையும் பார்க்க {2} வாரியாகப் பிரிக்கவும்.|
கடைசி {0} நாட்கள் வரையப்பட்டுள்ளன. அட்டவணையில் அனைத்தும் உள்ளன.|கடைசி {0} வாரங்கள் வரையப்பட்டுள்ளன. அட்டவணையில் அனைத்தும் உள்ளன.|கடைசி {0} மாதங்கள் வரையப்பட்டுள்ளன. அட்டவணையில் அனைத்தும் உள்ளன.|கடைசி {0} ஆண்டுகள் வரையப்பட்டுள்ளன. அட்டவணையில் அனைத்தும் உள்ளன.|பல மதிப்புகள் உள்ள {0} ஒவ்வொன்றிலும் எண்ணப்படும்.|மிக உயர்ந்த {0} வரையப்பட்டுள்ளன. அட்டவணையில் அனைத்தும் உள்ளன.|
நாள்|வாரம்|மாதம்|ஆண்டு|ஒரே எண்|பட்டைகள்|மொத்தத்தில் பங்கு|கோடு|அட்டவணை|
அறிக்கை|அறிக்கைகள்|மேலோட்டம்|காலம்|புதிய அறிக்கை|மாற்று|இதிலிருந்து உங்களுடையதை உருவாக்கு|எண்களைச் சேமி|அச்சிடு அல்லது PDF ஆகச் சேமி|மூடு|எண்களை மறை|எண்களைக் காட்டு|
அது நடக்கவில்லை. மீண்டும் முயலவும்.|இந்தக் காலத்திற்குக் காட்ட எதுவும் இல்லை.|பகிர்ந்த அறிக்கைகளைப் படிக்க முடியவில்லை.|உங்கள் அறிக்கைகளைப் படிக்க முடியவில்லை.|அந்த அறிக்கை இப்போது இங்கே இல்லை.|இந்த அறிக்கை காட்டும் எதையும் செயலி இப்போது வைத்திருக்கவில்லை.|
இந்தப் பதிவுகளைப் பார்க்கக்கூடிய அனைவரும்|அனைவரும்: {0}|{0} (நீங்கள் மட்டும்)|{0} வைத்திருப்பவற்றிலிருந்து Mini இதை உருவாக்குகிறது.|உருவாக்கியவர்: {0}.|இந்த அறிக்கையை நீங்கள் மட்டுமே பார்க்கிறீர்கள்.|
இணைப்பு திரும்பும் வரை இந்த அறிக்கையை நீங்கள் மட்டுமே பார்க்கிறீர்கள். பிறகு இந்தப் பதிவுகளைப் பார்க்கக்கூடிய அனைவரும் பார்ப்பார்கள்.|இணைப்பு திரும்பும் வரை இந்த அறிக்கையை நீங்கள் மட்டுமே பார்க்கிறீர்கள். பிறகு {0} குழுவில் உள்ள அனைவரும் பார்ப்பார்கள்.|இந்தப் பதிவுகளைப் பார்க்கக்கூடிய அனைவரும் இந்த அறிக்கையைப் பார்க்கிறார்கள்.|{0} குழுவில் உள்ள அனைவரும் இந்த அறிக்கையைப் பார்க்கிறார்கள்.|
எண்கள் விரிதாளாக உங்கள் பதிவிறக்கங்களில் உள்ளன.|அச்சு சாளரம் இங்கே திறக்கவில்லை, எனவே அறிக்கை உங்கள் பதிவிறக்கங்களில் உள்ளது. அதை உலாவியில் திறந்து அங்கிருந்து அச்சிடவும்.|வாராந்திரச் சுருக்கம்|பெயர்|
அறிக்கைக்குப் பெயரிடவும்.|முதலில் ஓர் எண்ணை அல்லது வரைபடத்தைச் சேர்க்கவும்.|பகிர்ந்த பதிவுகள் இன்னும் திறக்கப்படுகின்றன.|உங்களுக்கென {0} அறிக்கைகளுக்கு இடம் உண்டு. தேவையில்லாத ஒன்றை நீக்கவும்.|சேமிக்கப்பட்டது. இந்தப் பதிவுகளைப் பார்க்கக்கூடிய அனைவரும் இதைப் பார்க்கிறார்கள்.|சேமிக்கப்பட்டது. {0} குழுவில் உள்ள அனைவரும் இதைப் பார்க்கிறார்கள்.|சேமிக்கப்பட்டது.|சேமி|
அறிக்கையை மாற்று|தொடக்கக் காலம்|யார் பார்க்கலாம்|நான் மட்டும்|இது காட்டுபவை|மேலே நகர்த்து: {0}|கீழே நகர்த்து: {0}|மாற்று: {0}|எடுத்துவிடு: {0}|
நீங்கள் ஒன்றாகப் பார்க்க விரும்பும் எண்களையும் வரைபடங்களையும் சேர்க்கவும்.|எண் அல்லது வரைபடம் சேர்|இந்த அறிக்கையை நீக்கு|ரத்து செய்|
“{0}” நீக்கவா?|இந்தப் பதிவுகளைப் பார்க்கக்கூடிய அனைவருக்கும் இது மறைந்துவிடும். பதிவுகள் அப்படியே இருக்கும்.|{0} குழுவில் உள்ள அனைவருக்கும் இது மறைந்துவிடும். பதிவுகள் அப்படியே இருக்கும்.|பதிவுகள் அப்படியே இருக்கும்.|வைத்திரு|நீக்கு|“{0}” நீக்கப்பட்டது.|செயல்தவிர்|அறிக்கை திரும்பிவிட்டது.|
பொருத்தமானது|இதை மாற்று|எதைப் பற்றி|எதை எண்ணுவது|பிரிக்கும் முறை|ஒரு படி|காட்டும் வடிவம்|இது உள்ளவை மட்டும்|எதுவும்|மதிப்பு|இதன் தோற்றம்|பின்செல்|சேர்|முடிந்தது|
பதிவுகளைக் காட்டு|ஒரு எண்ணின் பதிவுகளைப் பார்க்க அதை அழுத்தவும்.|மேலும் {0} காட்டு|பலவற்றைத் தேர்ந்தெடு|எண்களை நகலெடு|நகலெடுக்கப்பட்டது|இவற்றில் பல…|
இந்தக் காலாண்டு|கடந்த காலாண்டு|கடந்த ஆண்டு|வேறு தேதிகள்…|முதல்|வரை|அதற்கு முந்தைய காலாண்டுடன்|அதற்கு முந்தைய ஆண்டுடன்|அதற்கு முந்தைய நாளுடன்|அதற்கு முந்தைய {0} நாட்களுடன்|
மேலும் இதன்படி|வேறு எதுவும் இல்லை|அனைத்தும்|மொத்தம்|காப்பகத்தில்|காப்பகத்தில் உள்ளவற்றுடன் ({0})|காப்பகத்தில் உள்ளவை இல்லாமல்|
இந்த அறிக்கையை உருவாக்கிக் கொண்டிருந்தீர்கள். நீங்கள் விட்டபடியே உள்ளது.|
40 பகிர்ந்த அறிக்கைகளுக்கு இடம் உண்டு. யாருக்கும் தேவையில்லாத ஒன்றை நீக்கவும்.|இந்த அறிக்கை மிகப் பெரியது. சில வரைபடங்களை எடுத்துவிடவும்.|வேறொருவர் இந்த அறிக்கையை முதலில் மாற்றிவிட்டார், எனவே உங்களுடையது சேமிக்கப்படவில்லை. அவருடையதைப் பார்த்துவிட்டு மீண்டும் மாற்றவும்.|இந்த அறிக்கையைப் பார்க்கலாம், ஆனால் மாற்ற முடியாது.|நீங்கள் இணைப்பில் இல்லை. இணைந்ததும் மீண்டும் முயலவும்.|பகிர்ந்த பதிவுகள் இன்னும் திறக்கப்படுகின்றன. சற்று நேரத்தில் மீண்டும் முயலவும்.`,
    te: `మొత్తం కాలం|గత 7 రోజులు|గత 30 రోజులు|ఈ నెల|గత నెల|ఈ సంవత్సరం|
అంతకుముందు 7 రోజులతో|అంతకుముందు 30 రోజులతో|అంతకుముందు నెలతో|{0} పోలిస్తే అంతే|{1} పోలిస్తే {0} పెరిగింది|{1} పోలిస్తే {0} తగ్గింది|{1} పోలిస్తే {0} ఎక్కువ|{1} పోలిస్తే {0} తక్కువ|{1} పోలిస్తే {0} తక్కువ|
మొత్తం {0}|సగటు {0}|సగటు {0}|సంఖ్య: {0}|ఏదీ కాదు, ఒకే అంకె|జోడించిన రోజు|జోడించినవారు|
తెలియదు|{0} లేదు|సమాధానం లేదు|అవును|కాదు|{0}: కాదు|పేరు లేదు|తొలగించినది|వ్యక్తి|ఇతరాలు ({0})|తేదీ|ఏదీ లేదు|
{1} వారీగా {0}|జోడించినవారి వారీగా {0}|రోజు వారీగా {0}|వారం వారీగా {0}|నెల వారీగా {0}|సంవత్సరం వారీగా {0}|జోడించిన రోజు వారీగా {0}|{0}, {1}: అవును లేదా కాదు|{0}, {1}|{0}తో మొదలయ్యే వారం|{0}.|
{1} లేనందున లెక్కించనివి: {0}.|{1} లేనందున లెక్కించనివి: {0}.|{2}, {3} లేనివి: {1} లో {0}.|{2}, {3} లేనివి: {1} లో {0}.|ఇక్కడ {0} కరెన్సీలు ఉన్నాయి ({1} మరియు ఇతరాలు); వాటిని మార్చకుండా కూడారు. ఒక్కొక్కటి చూడటానికి {2} వారీగా విభజించండి.|ఇక్కడ {0} కరెన్సీలు ఉన్నాయి ({1}); వాటిని మార్చకుండా కూడారు. ఒక్కొక్కటి చూడటానికి {2} వారీగా విభజించండి.|
చార్ట్‌లో చివరి {0} రోజులు ఉన్నాయి. పట్టికలో అన్నీ ఉన్నాయి.|చార్ట్‌లో చివరి {0} వారాలు ఉన్నాయి. పట్టికలో అన్నీ ఉన్నాయి.|చార్ట్‌లో చివరి {0} నెలలు ఉన్నాయి. పట్టికలో అన్నీ ఉన్నాయి.|చార్ట్‌లో చివరి {0} సంవత్సరాలు ఉన్నాయి. పట్టికలో అన్నీ ఉన్నాయి.|పలు విలువలు ఉన్న {0} ఒక్కొక్క దానిలో లెక్కించబడుతుంది.|చార్ట్‌లో అత్యధికమైన {0} ఉన్నాయి. పట్టికలో అన్నీ ఉన్నాయి.|
రోజు|వారం|నెల|సంవత్సరం|ఒకే అంకె|పట్టీలు|మొత్తంలో వాటా|గీత|పట్టిక|
నివేదిక|నివేదికలు|అవలోకనం|కాలం|కొత్త నివేదిక|మార్చు|దీని నుండి మీది తయారు చేయండి|అంకెలను సేవ్ చేయి|ముద్రించు లేదా PDFగా సేవ్ చేయి|మూసివేయి|అంకెలను దాచు|అంకెలను చూపించు|
అది కుదరలేదు. మళ్లీ ప్రయత్నించండి.|ఈ కాలానికి చూపించడానికి ఏమీ లేదు.|పంచుకున్న నివేదికలను చదవడం కుదరలేదు.|మీ నివేదికలను చదవడం కుదరలేదు.|ఆ నివేదిక ఇప్పుడు ఇక్కడ లేదు.|ఈ నివేదిక చూపేది ఏదీ యాప్ ఇప్పుడు ఉంచడం లేదు.|
ఈ రికార్డులను చూడగలిగే అందరూ|అందరూ: {0}|{0} (మీరు మాత్రమే)|{0}లో ఉన్నవాటి నుండి Mini దీన్ని తయారు చేస్తుంది.|రూపొందించినవారు: {0}.|ఈ నివేదిక మీకు మాత్రమే కనిపిస్తుంది.|
కనెక్షన్ తిరిగి వచ్చే వరకు ఈ నివేదిక మీకు మాత్రమే కనిపిస్తుంది. ఆ తర్వాత ఈ రికార్డులను చూడగలిగే అందరికీ కనిపిస్తుంది.|కనెక్షన్ తిరిగి వచ్చే వరకు ఈ నివేదిక మీకు మాత్రమే కనిపిస్తుంది. ఆ తర్వాత {0} బృందంలోని అందరికీ కనిపిస్తుంది.|ఈ రికార్డులను చూడగలిగే అందరికీ ఈ నివేదిక కనిపిస్తుంది.|{0} బృందంలోని అందరికీ ఈ నివేదిక కనిపిస్తుంది.|
అంకెలు స్ప్రెడ్‌షీట్‌గా మీ డౌన్‌లోడ్‌లలో ఉన్నాయి.|ముద్రణ విండో ఇక్కడ తెరుచుకోలేదు, కాబట్టి నివేదిక మీ డౌన్‌లోడ్‌లలో ఉంది. దాన్ని బ్రౌజర్‌లో తెరిచి అక్కడి నుండి ముద్రించండి.|వారపు సారాంశం|పేరు|
నివేదికకు పేరు పెట్టండి.|ముందుగా ఒక అంకెను లేదా చార్ట్‌ను జోడించండి.|పంచుకున్న రికార్డులు ఇంకా తెరుచుకుంటున్నాయి.|మీ సొంత నివేదికలు {0} వరకు ఉంచవచ్చు. అవసరం లేనిదాన్ని తీసివేయండి.|సేవ్ అయింది. ఈ రికార్డులను చూడగలిగే అందరికీ ఇది కనిపిస్తుంది.|సేవ్ అయింది. {0} బృందంలోని అందరికీ ఇది కనిపిస్తుంది.|సేవ్ అయింది.|సేవ్ చేయి|
నివేదికను మార్చు|మొదట చూపే కాలం|ఎవరికి కనిపిస్తుంది|నేను మాత్రమే|ఇది చూపేవి|పైకి తరలించు: {0}|కిందికి తరలించు: {0}|మార్చు: {0}|బయటకు తీయి: {0}|
మీరు కలిపి చూడాలనుకునే అంకెలను, చార్ట్‌లను జోడించండి.|అంకె లేదా చార్ట్ జోడించు|ఈ నివేదికను తీసివేయి|రద్దు చేయి|
“{0}” తీసివేయాలా?|ఈ రికార్డులను చూడగలిగే అందరికీ ఇది కనిపించకుండా పోతుంది. రికార్డులు అలాగే ఉంటాయి.|{0} బృందంలోని అందరికీ ఇది కనిపించకుండా పోతుంది. రికార్డులు అలాగే ఉంటాయి.|రికార్డులు అలాగే ఉంటాయి.|ఉంచు|తీసివేయి|“{0}” తీసివేయబడింది.|చర్యరద్దు|నివేదిక తిరిగి వచ్చింది.|
సరిపోయేది|దీన్ని మార్చు|దేని గురించి|ఏది లెక్కించాలి|దేని వారీగా విభజించాలి|ఒక్కో అడుగు|చూపే తీరు|ఇది ఉన్నవి మాత్రమే|ఏదైనా|విలువ|ఇది కనిపించే తీరు|వెనుకకు|జోడించు|పూర్తయింది|
రికార్డులను చూపించు|ఒక అంకె రికార్డులను చూడటానికి దాన్ని నొక్కండి.|మరో {0} చూపించు|అనేకం ఎంచుకో|అంకెలను కాపీ చేయి|కాపీ అయింది|వీటిలో అనేకం…|
ఈ త్రైమాసికం|గత త్రైమాసికం|గత సంవత్సరం|వేరే తేదీలు…|నుండి|వరకు|అంతకుముందు త్రైమాసికంతో|అంతకుముందు సంవత్సరంతో|అంతకుముందు రోజుతో|అంతకుముందు {0} రోజులతో|
ఇంకా దీని ప్రకారం|ఇంకేమీ లేదు|అన్నీ|మొత్తం|ఆర్కైవ్‌లో|ఆర్కైవ్‌లో ఉన్నవాటితో ({0})|ఆర్కైవ్‌లో ఉన్నవి లేకుండా|
మీరు ఈ నివేదికను తయారు చేస్తున్నారు. మీరు వదిలినట్టే ఉంది.|
పంచుకున్న నివేదికలు 40 వరకు ఉంచవచ్చు. ఎవరికీ అవసరం లేనిదాన్ని తీసివేయండి.|ఈ నివేదిక చాలా పెద్దది. కొన్ని చార్ట్‌లను బయటకు తీయండి.|వేరొకరు ఈ నివేదికను ముందుగా మార్చారు, కాబట్టి మీది సేవ్ కాలేదు. వారిది చూసి, మళ్లీ మార్చండి.|మీరు ఈ నివేదికను చూడవచ్చు, కానీ మార్చలేరు.|మీరు ఆఫ్‌లైన్‌లో ఉన్నారు. కనెక్ట్ అయ్యాక మళ్లీ ప్రయత్నించండి.|పంచుకున్న రికార్డులు ఇంకా తెరుచుకుంటున్నాయి. కాసేపటిలో మళ్లీ ప్రయత్నించండి.`,
    ar: `كل الوقت|آخر 7 أيام|آخر 30 يومًا|هذا الشهر|الشهر الماضي|هذا العام|
الأيام السبعة السابقة|الأيام الثلاثين السابقة|الشهر السابق|مساوٍ لما في {0}|أعلى من {1} بمقدار {0}|أدنى من {1} بمقدار {0}|أكثر من {1} بمقدار {0}|أقل من {1} بمقدار {0}|أقل من {1} بمقدار {0}|
إجمالي {0}|متوسط {0}|متوسط {0}|العدد: {0}|بلا تقسيم، رقم واحد|يوم الإضافة|من أضافه|
غير معروف|بلا {0}|بلا إجابة|نعم|لا|{0}: لا|بلا اسم|عنصر محذوف|الشخص|أخرى ({0})|تاريخ|لا شيء|
{0} حسب {1}|{0} حسب من أضافه|{0} حسب اليوم|{0} حسب الأسبوع|{0} حسب الشهر|{0} حسب السنة|{0} حسب يوم الإضافة|{0}، {1}: نعم أو لا|{0}، {1}|أسبوع {0}|{0}.|
لم يُحتسب لعدم وجود {1}: {0}.|لم يُحتسب لعدم وجود {1}: {0}.|{2} بلا {3}: {0} من {1}.|{2} بلا {3}: {0} من {1}.|عدد العملات هنا {0} ({1} وغيرها)، وقد جُمعت كما هي دون تحويل. قسّمها حسب {2} لرؤية كل منها.|عدد العملات هنا {0} ({1})، وقد جُمعت كما هي دون تحويل. قسّمها حسب {2} لرؤية كل منها.|
يعرض الرسم آخر الأيام: {0}. وفي الجدول كلها.|يعرض الرسم آخر الأسابيع: {0}. وفي الجدول كلها.|يعرض الرسم آخر الأشهر: {0}. وفي الجدول كلها.|يعرض الرسم آخر السنوات: {0}. وفي الجدول كلها.|{0} بأكثر من قيمة: يُحتسب في كل منها.|يعرض الرسم أعلى القيم: {0}. وفي الجدول كلها.|
يوم|أسبوع|شهر|سنة|رقم واحد|أعمدة|حصص من الكل|خط|جدول|
تقرير|التقارير|نظرة عامة|الفترة|تقرير جديد|تغيير|أنشئ تقريرك من هذا|حفظ الأرقام|طباعة أو حفظ بصيغة PDF|إغلاق|إخفاء الأرقام|عرض الأرقام|
لم ينجح ذلك. حاول مرة أخرى.|لا شيء لعرضه في هذه الفترة.|تعذّرت قراءة التقارير المشتركة.|تعذّرت قراءة تقاريرك.|لم يعد ذلك التقرير موجودًا هنا.|لم يعد التطبيق يحتفظ بأي مما يعرضه هذا التقرير.|
كل من يرى هذه السجلات|الجميع في {0}|{0} (أنت فقط)|يُعدّ Mini هذا التقرير مما يحتفظ به {0}.|أنشأه: {0}.|أنت فقط ترى هذا التقرير.|
أنت فقط ترى هذا التقرير حتى يعود الاتصال. بعد ذلك يراه كل من يرى هذه السجلات.|أنت فقط ترى هذا التقرير حتى يعود الاتصال. بعد ذلك يراه الجميع في {0}.|يرى هذا التقرير كل من يرى هذه السجلات.|يرى الجميع في {0} هذا التقرير.|
الأرقام في تنزيلاتك على هيئة جدول بيانات.|لم تُفتح نافذة الطباعة هنا، لذلك تجد التقرير في تنزيلاتك. افتحه في متصفح واطبعه من هناك.|ملخص الأسبوع|الاسم|
أعطِ التقرير اسمًا.|أضف رقمًا أو رسمًا بيانيًا أولًا.|ما زالت السجلات المشتركة قيد الفتح.|الحد الأقصى لتقاريرك الخاصة: {0}. أزل تقريرًا لا تحتاج إليه.|تم الحفظ. يراه كل من يرى هذه السجلات.|تم الحفظ. يراه الجميع في {0}.|تم الحفظ.|حفظ|
تغيير التقرير|الفترة عند البدء|من يراه|أنا فقط|ما يعرضه|نقل لأعلى: {0}|نقل لأسفل: {0}|تغيير: {0}|إخراج: {0}|
أضف الأرقام والرسوم التي تريد رؤيتها معًا.|إضافة رقم أو رسم بياني|إزالة هذا التقرير|إلغاء|
إزالة “{0}”؟|سيختفي لدى كل من يرى هذه السجلات. وتبقى السجلات كما هي.|سيختفي لدى الجميع في {0}. وتبقى السجلات كما هي.|تبقى السجلات كما هي.|الاحتفاظ به|إزالة|تمت إزالة “{0}”.|تراجع|عاد التقرير.|
ما يناسب|تغيير|الموضوع|ما يُحسب|التقسيم حسب|كل خطوة هي|العرض على هيئة|فقط ما فيه|أي شيء|القيمة|شكله|رجوع|إضافة|تم|
عرض السجلات|اضغط على رقم لرؤية سجلاته.|عرض {0} أخرى|تحديد عدة سجلات|نسخ الأرقام|تم النسخ|عدة منها…|
هذا الربع|الربع الماضي|العام الماضي|تواريخ أخرى…|من|إلى|الربع السابق|العام السابق|اليوم السابق|الأيام السابقة ({0})|
وأيضًا حسب|لا شيء آخر|الكل|المجموع|في الأرشيف|مع ما في الأرشيف ({0})|بدون ما في الأرشيف|
كنت تُعدّ هذا التقرير. وهو كما تركته.|
الحد الأقصى للتقارير المشتركة 40. أزل تقريرًا لا يحتاج إليه أحد.|هذا التقرير كبير جدًا. أخرج منه بعض الرسوم.|غيّر شخص آخر هذا التقرير قبلك، لذلك لم تُحفظ نسختك. اطّلع على نسخته ثم غيّره مرة أخرى.|يمكنك رؤية هذا التقرير، لكن لا يمكنك تغييره.|أنت غير متصل. حاول مرة أخرى عند عودة الاتصال.|ما زالت السجلات المشتركة قيد الفتح. حاول مرة أخرى بعد لحظات.`,
    ja: `全期間|過去 7 日間|過去 30 日間|今月|先月|今年|
その前の 7 日間|その前の 30 日間|その前の月|{0}と同じ|{1}より {0} 高い|{1}より {0} 低い|{1}より {0} 多い|{1}より {0} 少ない|{1}より {0} 少ない|
{0}の合計|{0}の平均|{0}の平均|{0}の件数|分けない（数字ひとつ）|追加した日|追加した人|
不明|{0}なし|回答なし|はい|いいえ|{0}：いいえ|名前なし|削除された項目|人|その他（{0}）|日付|なし|
{1}別の{0}|追加した人別の{0}|日別の{0}|週別の{0}|月別の{0}|年別の{0}|追加した日別の{0}|{0}、{1}：はい・いいえ|{0}、{1}|{0}からの週|{0}。|
{1}がないため含まれていません：{0} 件。|{1}がないため含まれていません：{0} 件。|{3}がない{2}：{1} 件中 {0} 件。|{3}がない{2}：{1} 件中 {0} 件。|{0} 種類の通貨（{1} など）が、換算せずにそのまま合計されています。それぞれを見るには、{2}で分けてください。|{0} 種類の通貨（{1}）が、換算せずにそのまま合計されています。それぞれを見るには、{2}で分けてください。|
グラフは直近の {0} 日分です。表にはすべてあります。|グラフは直近の {0} 週分です。表にはすべてあります。|グラフは直近の {0} か月分です。表にはすべてあります。|グラフは直近の {0} 年分です。表にはすべてあります。|複数の値がある{0}は、それぞれで数えています。|グラフは高い順に {0} 件です。表にはすべてあります。|
日|週|月|年|数字ひとつ|棒|全体に占める割合|折れ線|表|
レポート|レポート|概要|期間|新しいレポート|変更|これをもとに自分用を作る|数字を保存|印刷または PDF で保存|閉じる|数字を隠す|数字を表示|
うまくいきませんでした。もう一度お試しください。|この期間に表示するものはありません。|共有レポートを読み込めませんでした。|自分のレポートを読み込めませんでした。|そのレポートはもうありません。|このレポートが表示する内容は、もうアプリに残っていません。|
この記録を見られる人全員|全員：{0}|{0}（自分だけ）|このレポートは、{0} にある記録から Mini が作っています。|作成者：{0}。|このレポートが見えるのは自分だけです。|
接続が戻るまで、このレポートが見えるのは自分だけです。戻ると、この記録を見られる人全員に見えます。|接続が戻るまで、このレポートが見えるのは自分だけです。戻ると、{0} の全員に見えます。|このレポートは、この記録を見られる人全員に見えます。|このレポートは {0} の全員に見えます。|
数字は表計算ファイルとしてダウンロードに保存されました。|印刷画面を開けなかったため、レポートをダウンロードに保存しました。ブラウザーで開いて印刷してください。|今週のまとめ|名前|
レポートに名前を付けてください。|先に数字かグラフを追加してください。|共有の記録を開いています。|自分のレポートは {0} 件まで保存できます。不要なものを削除してください。|保存しました。この記録を見られる人全員に見えます。|保存しました。{0} の全員に見えます。|保存しました。|保存|
レポートを変更|最初に表示する期間|見られる人|自分だけ|表示する内容|上へ移動：{0}|下へ移動：{0}|変更：{0}|外す：{0}|
まとめて見たい数字やグラフを追加してください。|数字かグラフを追加|このレポートを削除|キャンセル|
「{0}」を削除しますか？|この記録を見られる人全員から見えなくなります。記録はそのまま残ります。|{0} の全員から見えなくなります。記録はそのまま残ります。|記録はそのまま残ります。|残す|削除|「{0}」を削除しました。|元に戻す|レポートが元に戻りました。|
期間に合わせる|これを変更|対象|数えるもの|分け方|1 目盛り|表示形式|絞り込む項目|すべて|値|表示イメージ|戻る|追加|完了|
記録を表示|数字を押すと、その記録が見られます。|さらに {0} 件を表示|複数を選択|数字をコピー|コピーしました|複数を選ぶ…|
今四半期|前四半期|昨年|ほかの日付…|開始日|終了日|その前の四半期|その前の年|その前の日|その前の {0} 日間|
さらに分ける項目|これだけ|すべて|合計|アーカイブ済み|アーカイブ済みも含める ({0})|アーカイブ済みを含めない|
このレポートを作成中でした。前回のまま残っています。|
共有レポートは 40 件までです。だれも使わないものを削除してください。|このレポートは大きすぎます。グラフをいくつか外してください。|ほかの人が先にこのレポートを変更したため、保存されませんでした。相手の内容を確認してから、もう一度変更してください。|このレポートは見るだけで、変更はできません。|オフラインです。接続したらもう一度お試しください。|共有の記録を開いています。少し待ってからもう一度お試しください。`,
    ko: `전체 기간|지난 7일|지난 30일|이번 달|지난달|올해|
그 전 7일|그 전 30일|그 전달|{0}과(와) 같음|{1}보다 {0} 높음|{1}보다 {0} 낮음|{1}보다 {0} 많음|{1}보다 {0} 적음|{1}보다 {0} 적음|
{0} 합계|{0} 평균|{0} 평균|{0} 수|나누지 않음, 숫자 하나|추가한 날|추가한 사람|
알 수 없음|{0} 없음|답변 없음|예|아니요|{0}: 아니요|이름 없음|삭제된 항목|사람|기타({0})|날짜|없음|
{1}별 {0}|추가한 사람별 {0}|일별 {0}|주별 {0}|월별 {0}|연도별 {0}|추가한 날별 {0}|{0}, {1}: 예 또는 아니요|{0}, {1}|{0}부터 한 주|{0}.|
{1} 없음, 제외된 항목: {0}개.|{1} 없음, 제외된 항목: {0}개.|{3} 없는 {2}: {1}개 중 {0}개.|{3} 없는 {2}: {1}개 중 {0}개.|통화가 {0}가지({1} 등)이며 환산하지 않고 그대로 더했습니다. 각각 보려면 {2}별로 나누세요.|통화가 {0}가지({1})이며 환산하지 않고 그대로 더했습니다. 각각 보려면 {2}별로 나누세요.|
차트에는 최근 {0}일이 있습니다. 표에는 모두 있습니다.|차트에는 최근 {0}주가 있습니다. 표에는 모두 있습니다.|차트에는 최근 {0}개월이 있습니다. 표에는 모두 있습니다.|차트에는 최근 {0}년이 있습니다. 표에는 모두 있습니다.|값이 여러 개인 {0} 항목은 각 값에서 셉니다.|차트에는 가장 높은 {0}개가 있습니다. 표에는 모두 있습니다.|
일|주|월|연도|숫자 하나|막대|전체에서 차지하는 비율|선|표|
보고서|보고서|개요|기간|새 보고서|변경|이것으로 내 보고서 만들기|숫자 저장|인쇄 또는 PDF로 저장|닫기|숫자 숨기기|숫자 보기|
잘되지 않았습니다. 다시 시도해 주세요.|이 기간에는 표시할 내용이 없습니다.|공유 보고서를 읽지 못했습니다.|내 보고서를 읽지 못했습니다.|그 보고서는 더 이상 없습니다.|이 보고서가 보여 주는 내용이 앱에 더 이상 남아 있지 않습니다.|
이 기록을 볼 수 있는 모든 사람|모두: {0}|{0}(나만)|Mini가 {0}에 있는 기록으로 이 보고서를 만듭니다.|만든 사람: {0}.|이 보고서는 나에게만 보입니다.|
연결이 돌아올 때까지 이 보고서는 나에게만 보입니다. 그 뒤에는 이 기록을 볼 수 있는 모든 사람에게 보입니다.|연결이 돌아올 때까지 이 보고서는 나에게만 보입니다. 그 뒤에는 {0}의 모든 사람에게 보입니다.|이 보고서는 이 기록을 볼 수 있는 모든 사람에게 보입니다.|이 보고서는 {0}의 모든 사람에게 보입니다.|
숫자를 스프레드시트로 다운로드 폴더에 저장했습니다.|여기에서 인쇄 창이 열리지 않아 보고서를 다운로드 폴더에 저장했습니다. 브라우저에서 열어 인쇄하세요.|주간 요약|이름|
보고서 이름을 입력하세요.|먼저 숫자나 차트를 추가하세요.|공유 기록을 아직 여는 중입니다.|내 보고서는 {0}개까지 둘 수 있습니다. 필요 없는 것을 삭제하세요.|저장했습니다. 이 기록을 볼 수 있는 모든 사람에게 보입니다.|저장했습니다. {0}의 모든 사람에게 보입니다.|저장했습니다.|저장|
보고서 변경|처음 기간|볼 수 있는 사람|나만|보여 줄 내용|위로 이동: {0}|아래로 이동: {0}|변경: {0}|빼기: {0}|
함께 보고 싶은 숫자와 차트를 추가하세요.|숫자나 차트 추가|이 보고서 삭제|취소|
“{0}” 삭제할까요?|이 기록을 볼 수 있는 모든 사람에게서 사라집니다. 기록은 그대로 남습니다.|{0}의 모든 사람에게서 사라집니다. 기록은 그대로 남습니다.|기록은 그대로 남습니다.|그대로 두기|삭제|“{0}” 삭제됨.|실행 취소|보고서가 돌아왔습니다.|
기간에 맞게|변경하기|대상|셀 항목|나누는 기준|한 칸|표시 방식|다음 항목만|모두|값|미리 보기|뒤로|추가|완료|
기록 보기|숫자를 누르면 해당 기록을 볼 수 있습니다.|{0}개 더 보기|여러 개 선택|숫자 복사|복사했습니다|여러 개 고르기…|
이번 분기|지난 분기|작년|다른 날짜…|시작일|종료일|그 전 분기|그 전해|그 전날|그 전 {0}일|
추가로 나눌 기준|더 나누지 않음|전체|합계|보관됨|보관된 항목 포함 ({0})|보관된 항목 제외|
이 보고서를 만드는 중이었습니다. 그대로 남아 있습니다.|
공유 보고서는 40개까지 둘 수 있습니다. 아무도 쓰지 않는 것을 삭제하세요.|이 보고서는 너무 큽니다. 차트를 몇 개 빼세요.|다른 사람이 이 보고서를 먼저 변경해 저장되지 않았습니다. 그 내용을 확인한 뒤 다시 변경하세요.|이 보고서는 볼 수만 있고 변경할 수 없습니다.|오프라인 상태입니다. 연결되면 다시 시도하세요.|공유 기록을 아직 여는 중입니다. 잠시 후 다시 시도하세요.`,
    zh: `全部时间|最近 7 天|最近 30 天|本月|上个月|今年|
之前的 7 天|之前的 30 天|之前的一个月|与{0}相同|比{1}高 {0}|比{1}低 {0}|比{1}多 {0}|比{1}少 {0}|比{1}少 {0}|
{0}合计|{0}平均值|{0}平均值|{0}数量|不拆分，只看一个数字|添加日期|添加人|
未知|无{0}|未回答|是|否|{0}：否|未命名|已移除的一项|人员|其他（{0}）|日期|无|
{0}（按{1}）|{0}（按添加人）|{0}（按天）|{0}（按周）|{0}（按月）|{0}（按年）|{0}（按添加日期）|{0}，{1}：是或否|{0}，{1}|{0}起的一周|{0}。|
因没有{1}而未计入：{0} 条。|因没有{1}而未计入：{0} 条。|没有{3}的{2}：{1} 条中有 {0} 条。|没有{3}的{2}：{1} 条中有 {0} 条。|这里有 {0} 种货币（{1} 等），未经换算直接相加。按{2}拆分即可分别查看。|这里有 {0} 种货币（{1}），未经换算直接相加。按{2}拆分即可分别查看。|
图表显示最近 {0} 天，表格中有全部内容。|图表显示最近 {0} 周，表格中有全部内容。|图表显示最近 {0} 个月，表格中有全部内容。|图表显示最近 {0} 年，表格中有全部内容。|有多个值的{0}会在每个值中各计一次。|图表显示最高的 {0} 项，表格中有全部内容。|
日|周|月|年|一个数字|条形图|占整体的比例|折线图|表格|
报告|报告|概览|时间|新建报告|更改|以此创建自己的报告|保存数字|打印或另存为 PDF|关闭|隐藏数字|显示数字|
操作未成功，请重试。|这段时间没有可显示的内容。|无法读取共享报告。|无法读取您的报告。|该报告已不在这里。|应用已不再保存此报告所显示的内容。|
能看到这些记录的所有人|所有人：{0}|{0}（仅自己）|此报告由 Mini 根据 {0} 中的记录生成。|创建者：{0}。|只有您能看到此报告。|
恢复连接之前，只有您能看到此报告。之后，能看到这些记录的人都能看到。|恢复连接之前，只有您能看到此报告。之后，{0} 中的所有人都能看到。|能看到这些记录的人都能看到此报告。|{0} 中的所有人都能看到此报告。|
数字已作为电子表格保存在您的下载中。|此处无法打开打印窗口，因此报告已保存在您的下载中。请在浏览器中打开并打印。|每周摘要|名称|
请为报告命名。|请先添加一个数字或图表。|共享记录仍在打开。|最多可保存 {0} 份自己的报告。请移除一份不需要的。|已保存。能看到这些记录的人都能看到。|已保存。{0} 中的所有人都能看到。|已保存。|保存|
更改报告|起始时间范围|谁能看到|仅自己|显示内容|上移：{0}|下移：{0}|更改：{0}|取出：{0}|
添加您想放在一起查看的数字和图表。|添加数字或图表|移除此报告|取消|
要移除“{0}”吗？|能看到这些记录的人都将不再看到它。记录保持不变。|{0} 中的所有人都将不再看到它。记录保持不变。|记录保持不变。|保留|移除|“{0}”已移除。|撤销|报告已恢复。|
自动选择|更改此项|关于|统计|拆分依据|每一步为|显示为|仅限含有|任意|值|外观|返回|添加|完成|
显示记录|按一个数字即可查看它的记录。|再显示 {0} 条|选择多条|复制数字|已复制|选择其中多个…|
本季度|上季度|去年|其他日期…|从|到|之前的一个季度|之前的一年|之前的一天|之前的 {0} 天|
再按|不再拆分|全部|合计|已归档|包含已归档 ({0})|不含已归档|
您之前正在制作此报告，内容保持原样。|
最多可共享 40 份报告。请移除一份没人需要的。|此报告过大，请取出一些图表。|其他人先更改了此报告，因此您的更改未保存。请查看对方的版本，然后再次更改。|您可以查看此报告，但不能更改。|您已离线，请在连接后重试。|共享记录仍在打开，请稍后重试。`,
  },
};
