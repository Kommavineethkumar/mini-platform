// The few words of Mini's own that a made app shows (its form, search, board, calendar, views and Undo, blocks.ts), in the languages an
// app is written in besides English (language.ts). The blocks are written in English and `translate` puts the other words in as the
// page is put together, so an app carries only its own language, and one in a language that is not here keeps the English.
//
// Never a word of the person's: only a whole text of the blocks' own source is ever changed, so what a record says stays as it was typed.
// A text that is joined with a name ("Edit " + the word for a record) is said so that it is right beside any word, whatever its gender.
// Pure: no DOM, no Preact.

/** The English texts, exactly as the blocks have them between their quotes. One that changes there shows in English until it changes here. */
export const KIT_WORDS: readonly string[] = `Separate with commas|Untitled|None yet|Choose one|None|Not there any more| (required)|Choose|none chosen|
Remove|Remove the |Choose a file or drop it here|Adding the file|Wait a moment: the | is still being added.|
 moved to |Not set|Move | to|Move|Nothing here|
Show fewer| more|Today|Previous month|Next month|, today|Nothing this month|Hold | and press an arrow key to move this to another day.|
nothing|Nothing to show yet|Other|Chart|
Undo|Cancel|Save|Edit |New |Closed without saving|1 record in | records in | still belongs to this. Move or remove it first.| still belong to this. Move or remove them first.| removed|
Search|Search |Newest first|Oldest first|, A to Z|In order|, soonest first|, lowest first|, latest first|, highest first|Not |
All|: all|: not here any more|Sort|Clear| of |Nothing matches|Show all |Show all|
View|Name|Made by |Edit view|Save view|Only me|Everyone in |Everyone who can see these records can use this view.|It goes away for everyone else.|Nobody else sees this view.|Who it is for|
View: |Everything|Views|Yours|The team's|Save for everyone|Save changes|Save as new view|Open |
Yes|No|See its details|
List|Show as|Go to |No date:|
Heading|Numbered list|Link|Name a teammate|Paste a web address|Add|Text style|
Add more|Choose files or drop them here|file | added|The | can hold up to | files, so not all of them were added.|Adding file |
Finish the |, or clear it.|Changed meanwhile|. It is empty there|. Saving puts yours back.| to |Start over|Your draft from |yesterday, | is back. Only you see it.|The draft is gone.|Look at the | fields marked above.|Your draft is kept until you come back|
Show | more of |Board|Calendar|Total | empty|Archived|Archive|Bring back|
Does not repeat|Every day|Every weekday|Every week|Every 2 weeks|Every month|Every 3 months|Every year|In your own time|
Start from|Blank|Fills in: |What it fills in|Save as template|Edit template|Fill in something first.|Tick at least one field.|Everyone who can add records here can start from it.|Nobody else can start from it then.|Nobody else sees this template.|Saved. A new one can start from it.|
Some of this does not fit what is asked for now. It can stay as it is.| It was “|” before.|
By hand|Pin|Pinned|Unpin|Pin to the top|Move up|Move down|Move to the top|Move to the bottom|Drag to move, or press| pinned| unpinned| moved, |. Everyone in | sees this order.|
Labels|Any label|Add a label|Add label |Take off label |Take one off to add another.`.split(/\|\n?/);

/** What a table says when it cannot keep something (records.ts, views.ts), as the start of a pattern. `$1` and `$2` are the person's words. */
export const KIT_ERRORS: readonly string[] = [
  "^Give the (.+) of the .+\\.$", "^Write what the (.+) is\\.$", '^There is already an? .+ with the (.+?) "([\\s\\S]*?)"(?:[:,] [\\s\\S]*)?\\.$',
  "^The (.+) must be a number\\.$", "^The (.+) must be a date like .+\\.$", "^The (.+) must be a date and time like .+\\.$", "^The (.+) must be an email address\\b",
  "^This (.+) is too long to keep\\.$", "^Changed since you opened this: (.+)\\. Save again to use yours instead\\.$", "^This (.+) is not there any more\\.$",
  "^This app can keep (\\d+) (.+)\\. Remove some first\\.$", '^There is a view called "(.+)" already\\.$', "^Give the view a name\\.$",
  // What the checks of a field say (records.ts `check`).
  "^The (.+) must be from (.+) to (.+)\\.$", "^The (.+) cannot be less than (?:the )?(.+)\\.$", "^The (.+) must be (.+) or more\\.$",
  "^The (.+) must be more than (?:the )?(.+)\\.$", "^The (.+) cannot be more than (?:the )?(.+)\\.$", "^The (.+) must be (.+) or less\\.$",
  "^The (.+) must be less than (?:the )?(.+)\\.$", "^The (.+) cannot be before (?:today|now)\\.$", "^The (.+) must be after (?:today|now)\\.$",
  "^The (.+) cannot be after (?:today|now)\\.$", "^The (.+) must be before (?:today|now)\\.$", "^The (.+) cannot be before (?:the )?(.+)\\.$",
  "^The (.+) must be after (?:the )?(.+)\\.$", "^The (.+) cannot be after (?:the )?(.+)\\.$", "^The (.+) must be before (?:the )?(.+)\\.$",
  "^The (.+) takes (\\S+) to (\\S+) characters\\. This has (\\S+)\\.$", "^The (.+) takes at least (\\S+) characters\\. This has (\\S+)\\.$", "^The (.+) takes more than (\\S+) characters\\. This has (\\S+)\\.$",
  "^The (.+) takes at most (\\S+) characters\\. This has (\\S+)\\.$", "^The (.+) takes fewer than (\\S+) characters\\. This has (\\S+)\\.$",
  // What a new record starts from (starts.ts, kept by views.ts).
  '^There is a template called "(.+)" already\\.$', "^Give the template a name\\.$",
  // From before a rule (records.ts `older`), and what a value must be.
  '^"([\\s\\S]*)" is not an? (.+?)\\. Use [\\s\\S]+\\.$', "^The (.+) must be yes or no\\.$", '^There is no (.+?) called "([\\s\\S]*)"\\.$',
  "^Still to do before this (.+) is finished: ([\\s\\S]+)\\.$",
];

// Each in the order of KIT_WORDS, then KIT_ERRORS.
const SAID: Readonly<Record<string, string>> = {
  de: `Mit Kommas trennen|Ohne Titel|Noch keine|Bitte wählen|Keine Angabe|Nicht mehr vorhanden| (Pflichtfeld)|Auswählen|nichts ausgewählt|
Entfernen|Entfernen: |Datei auswählen oder hierher ziehen|Datei wird hinzugefügt|Einen Moment: | wird noch hinzugefügt.|
 → |Nicht festgelegt|Verschieben: ||Verschieben|Hier ist nichts|
Weniger anzeigen| weitere|Heute|Voriger Monat|Nächster Monat|, heute|Nichts in diesem Monat|Mit | und einer Pfeiltaste auf einen anderen Tag verschieben.|
nichts|Noch nichts zu zeigen|Sonstige|Diagramm|
Rückgängig|Abbrechen|Speichern|Bearbeiten: |Neu: |Ohne Speichern geschlossen|1 Eintrag in | Einträge in | gehört noch hierzu. Bitte zuerst verschieben oder entfernen.| gehören noch hierzu. Bitte zuerst verschieben oder entfernen.| entfernt|
Suchen|Suchen: |Neueste zuerst|Älteste zuerst|, A bis Z|Der Reihe nach|, früheste zuerst|, niedrigste zuerst|, späteste zuerst|, höchste zuerst|Nicht: |
Alle|: alle|: nicht mehr vorhanden|Sortieren|Zurücksetzen| von |Keine Treffer|Alle anzeigen: |Alle anzeigen|
Ansicht|Name|Erstellt von |Ansicht bearbeiten|Ansicht speichern|Nur ich|Alle in |Alle, die diese Einträge sehen, können diese Ansicht nutzen.|Für alle anderen verschwindet sie.|Sonst sieht niemand diese Ansicht.|Für wen sie ist|
Ansicht: |Alles|Ansichten|Eigene|Vom Team|Für alle speichern|Änderungen speichern|Als neue Ansicht speichern|Öffnen: |
Ja|Nein|Details ansehen|
Liste|Anzeigen als|Zu |Ohne Datum:|
Überschrift|Nummerierte Liste|Link|Jemanden aus dem Team nennen|Webadresse einfügen|Hinzufügen|Textformat|
Weitere hinzufügen|Dateien auswählen oder hierher ziehen|| hinzugefügt||: höchstens | Dateien, deshalb wurden nicht alle hinzugefügt.|Datei wird hinzugefügt: |
Bitte zu Ende ausfüllen oder leeren: |.|Inzwischen geändert|. Dort ist es jetzt leer|. Beim Speichern gilt wieder Ihre Angabe.| in |Von vorn beginnen|Ihr Entwurf (|gestern, |) ist wieder da. Nur Sie sehen ihn.|Der Entwurf ist gelöscht.|Bitte ansehen: | oben markierte Felder.|Ihr Entwurf bleibt gespeichert, bis Sie wiederkommen|
Mehr anzeigen: | von |Tafel|Kalender|Summe: | leer|Archiviert|Archivieren|Zurückholen|
Wiederholt sich nicht|Jeden Tag|Jeden Werktag|Jede Woche|Alle 2 Wochen|Jeden Monat|Alle 3 Monate|Jedes Jahr|In Ihrer eigenen Zeit|
Beginnen mit|Leer|Füllt aus: |Was sie ausfüllt|Als Vorlage speichern|Vorlage bearbeiten|Bitte zuerst etwas ausfüllen.|Bitte mindestens ein Feld ankreuzen.|Alle, die hier Einträge hinzufügen können, können damit beginnen.|Für alle anderen gibt es sie dann nicht mehr.|Sonst sieht niemand diese Vorlage.|Gespeichert. Ein neuer Eintrag kann damit beginnen.|
Einiges davon passt nicht zu dem, was jetzt verlangt wird. Es kann so bleiben.| Vorher: „|“.|
Von Hand|Anheften|Angeheftet|Lösen|Oben anheften|Nach oben|Nach unten|Ganz nach oben|Ganz nach unten|Zum Verschieben ziehen oder drücken| angeheftet| gelöst| verschoben, |. Alle in | sehen diese Reihenfolge.|
Labels|Jedes Label|Label hinzufügen|Label hinzufügen: |Label entfernen: |Entfernen Sie eines, um ein anderes hinzuzufügen.|
$1: bitte ausfüllen.|$1: bitte ausfüllen.|$1: „$2“ gibt es schon.|$1: bitte eine Zahl eingeben.|$1: bitte ein Datum eingeben.|$1: bitte Datum und Uhrzeit eingeben.|$1: bitte eine E-Mail-Adresse eingeben.|$1: zu lang zum Speichern.|Seit dem Öffnen geändert: $1. Noch einmal speichern, um stattdessen Ihre Angaben zu nehmen.|$1: nicht mehr vorhanden.|Mehr als $1 passen nicht hinein ($2). Bitte zuerst einige entfernen.|Eine Ansicht namens „$1“ gibt es schon.|Bitte der Ansicht einen Namen geben.|
$1: von $2 bis $3.|$1: mindestens $2.|$1: mindestens $2.|$1: mehr als $2.|$1: höchstens $2.|$1: höchstens $2.|$1: weniger als $2.|$1: darf nicht in der Vergangenheit liegen.|$1: muss in der Zukunft liegen.|$1: darf nicht in der Zukunft liegen.|$1: muss in der Vergangenheit liegen.|$1: nicht vor „$2“.|$1: nach „$2“.|$1: nicht nach „$2“.|$1: vor „$2“.|$1: von $2 bis $3 Zeichen (jetzt: $4).|$1: mindestens $2 Zeichen (jetzt: $3).|$1: mehr als $2 Zeichen (jetzt: $3).|$1: höchstens $2 Zeichen (jetzt: $3).|$1: weniger als $2 Zeichen (jetzt: $3).|Eine Vorlage „$1“ gibt es schon.|Bitte der Vorlage einen Namen geben.|
$2: „$1“ steht nicht mehr zur Auswahl.|$1: bitte Ja oder Nein.|$1: „$2“ gibt es nicht.|
Vor dem Abschluss noch zu tun ($1): $2.`,
  fr: `Séparez par des virgules|Sans titre|Aucun pour le moment|Choisissez|Aucun|N’existe plus| (obligatoire)|Choisir|aucun choix|
Supprimer|Supprimer : |Choisissez un fichier ou déposez-le ici|Ajout du fichier|Un instant : | est en cours d’ajout.|
 → |Non défini|Déplacer : ||Déplacer|Rien ici|
Afficher moins| de plus|Aujourd’hui|Mois précédent|Mois suivant|, aujourd’hui|Rien ce mois-ci|Maintenez | et appuyez sur une flèche pour changer de jour.|
rien|Rien à afficher pour le moment|Autres|Graphique|
Annuler l’action|Annuler|Enregistrer|Modifier : |Nouveau : |Fermé sans enregistrer|1 élément dans | éléments dans | y est encore lié. Déplacez-le ou supprimez-le d’abord.| y sont encore liés. Déplacez-les ou supprimez-les d’abord.| : supprimé|
Rechercher|Rechercher : |Plus récents d’abord|Plus anciens d’abord|, de A à Z|Dans l’ordre|, plus proche d’abord|, croissant|, plus tardif d’abord|, décroissant|Non : |
Tout| : tout| : n’existe plus|Trier|Effacer| sur |Aucun résultat|Tout afficher: |Tout afficher|
Vue|Nom|Créée par |Modifier la vue|Enregistrer la vue|Moi uniquement|Tout le monde dans |Toute personne qui voit ces données peut utiliser cette vue.|Elle disparaît pour les autres.|Personne d’autre ne voit cette vue.|Pour qui|
Vue : |Tout|Vues|Les vôtres|Celles de l’équipe|Enregistrer pour tous|Enregistrer les modifications|Enregistrer comme nouvelle vue|Ouvrir : |
Oui|Non|Voir les détails|
Liste|Afficher comme|Aller à |Sans date :|
Titre|Liste numérotée|Lien|Mentionner un collègue|Collez une adresse web|Ajouter|Style du texte|
En ajouter|Choisir des fichiers ou les déposer ici|| : ajouté|| : | fichiers au plus, ils n’ont donc pas tous été ajoutés.|Ajout du fichier |
À terminer ou à effacer : |.|Modifié entre-temps|. Ce champ est maintenant vide|. Enregistrer remet votre valeur.| en |Recommencer|Votre brouillon (|hier, |) est de retour. Vous seul le voyez.|Le brouillon est supprimé.|À vérifier : | champs signalés ci-dessus.|Votre brouillon est conservé jusqu’à votre retour|
Afficher la suite : | sur |Tableau|Calendrier|Total : | sans valeur|Archivés|Archiver|Remettre dans la liste|
Ne se répète pas|Tous les jours|Du lundi au vendredi|Toutes les semaines|Toutes les 2 semaines|Tous les mois|Tous les 3 mois|Tous les ans|À votre heure|
Partir de|Vide|Remplit : |Ce qu’il remplit|Enregistrer comme modèle|Modifier le modèle|Remplissez d’abord quelque chose.|Cochez au moins un champ.|Toute personne qui peut ajouter ici peut partir de ce modèle.|Les autres ne pourront plus s’en servir.|Personne d’autre ne voit ce modèle.|Enregistré. Un nouvel élément peut partir de ce modèle.|
Une partie ne correspond pas à ce qui est demandé maintenant. Vous pouvez la laisser ainsi.| Avant : « | ».|
À la main|Épingler|Épinglé|Détacher|Épingler en haut|Monter|Descendre|Tout en haut|Tout en bas|Faites glisser pour déplacer, ou appuyez| : épinglé| : détaché| : déplacé, |. Tout le monde dans | voit cet ordre.|
Étiquettes|Toutes les étiquettes|Ajouter une étiquette|Ajouter l'étiquette |Retirer l'étiquette |Retirez-en une pour en ajouter une autre.|
$1 : à remplir.|$1 : à remplir.|$1 : « $2 » existe déjà.|$1 : saisissez un nombre.|$1 : saisissez une date.|$1 : saisissez une date et une heure.|$1 : saisissez une adresse e-mail.|$1 : trop long pour être enregistré.|Modifié depuis l’ouverture : $1. Enregistrez de nouveau pour garder votre version.|$1 : n’existe plus.|Cette application peut contenir $1 éléments ($2). Supprimez-en d’abord.|Une vue nommée « $1 » existe déjà.|Donnez un nom à la vue.|
$1 : de $2 à $3.|$1 : au moins $2.|$1 : au moins $2.|$1 : plus de $2.|$1 : au plus $2.|$1 : au plus $2.|$1 : moins de $2.|$1 : pas dans le passé.|$1 : doit être dans le futur.|$1 : pas dans le futur.|$1 : doit être dans le passé.|$1 : pas avant « $2 ».|$1 : après « $2 ».|$1 : pas après « $2 ».|$1 : avant « $2 ».|$1 : de $2 à $3 caractères (actuellement: $4).|$1 : au moins $2 caractères (actuellement: $3).|$1 : plus de $2 caractères (actuellement: $3).|$1 : au plus $2 caractères (actuellement: $3).|$1 : moins de $2 caractères (actuellement: $3).|Il y a déjà un modèle « $1 ».|Donnez un nom au modèle.|
$2 : « $1 » ne fait pas partie des choix.|$1 : répondez par oui ou non.|$1 : « $2 » n’existe pas.|
Reste à faire avant de terminer ($1) : $2.`,
  es: `Sepáralos con comas|Sin título|Todavía no hay|Elige una opción|Ninguno|Ya no existe| (obligatorio)|Elegir|nada elegido|
Eliminar|Eliminar: |Elige un archivo o suéltalo aquí|Añadiendo el archivo|Un momento: | todavía se está añadiendo.|
 → |Sin definir|Mover: ||Mover|No hay nada aquí|
Mostrar menos| más|Hoy|Mes anterior|Mes siguiente|, hoy|Nada este mes|Mantén pulsada | y pulsa una flecha para moverlo a otro día.|
nada|Todavía no hay nada que mostrar|Otros|Gráfico|
Deshacer|Cancelar|Guardar|Editar: |Añadir: |Cerrado sin guardar|1 registro en | registros en | todavía depende de esto. Muévelo o elimínalo primero.| todavía dependen de esto. Muévelos o elimínalos primero.|: eliminado|
Buscar|Buscar: |Más recientes primero|Más antiguos primero|, de la A a la Z|En orden|, más próximo primero|, de menor a mayor|, más lejano primero|, de mayor a menor|No: |
Todo|: todo|: ya no existe|Ordenar|Borrar| de |Sin resultados|Mostrar todo: |Mostrar todo|
Vista|Nombre|Creada por |Editar vista|Guardar vista|Solo yo|Todos en |Quien pueda ver estos registros puede usar esta vista.|Desaparece para los demás.|Nadie más ve esta vista.|Para quién es|
Vista: |Todo|Vistas|Tuyas|Del equipo|Guardar para todos|Guardar cambios|Guardar como vista nueva|Abrir: |
Sí|No|Ver los detalles|
Lista|Mostrar como|Ir a |Sin fecha:|
Título|Lista numerada|Enlace|Mencionar a un compañero|Pega una dirección web|Añadir|Estilo del texto|
Añadir más|Elija archivos o suéltelos aquí||: añadido||: como máximo | archivos, por eso no se añadieron todos.|Añadiendo el archivo |
Complete o borre: |.|Cambiado mientras tanto|. Ahora está vacío|. Al guardar vuelve a valer lo suyo.| a |Empezar de nuevo|Su borrador (|ayer, |) está de vuelta. Solo usted lo ve.|El borrador se ha eliminado.|Revise | campos marcados arriba.|Su borrador se conserva hasta que vuelva|
Mostrar más: | de |Tablero|Calendario|Total: | sin valor|Archivados|Archivar|Traer de vuelta|
No se repite|Todos los días|De lunes a viernes|Todas las semanas|Cada 2 semanas|Todos los meses|Cada 3 meses|Todos los años|En tu hora local|
Empezar con|En blanco|Rellena: |Lo que rellena|Guardar como plantilla|Editar plantilla|Rellena algo primero.|Marca al menos un campo.|Quien pueda añadir registros aquí puede empezar con ella.|Los demás ya no podrán usarla.|Nadie más ve esta plantilla.|Guardada. Un registro nuevo puede empezar con ella.|
Algo de esto no se ajusta a lo que se pide ahora. Puede quedarse así.| Antes: «|».|
A mano|Fijar|Fijado|Quitar la fijación|Fijar arriba|Subir|Bajar|Mover al principio|Mover al final|Arrastra para mover o pulsa|: fijado|: ya no está fijado|: movido, |. Todos en | ven este orden.|
Etiquetas|Cualquier etiqueta|Añadir una etiqueta|Añadir la etiqueta |Quitar la etiqueta |Quita una para añadir otra.|
$1: falta rellenarlo.|$1: falta rellenarlo.|$1: ya existe «$2».|$1: escribe un número.|$1: escribe una fecha.|$1: escribe una fecha y una hora.|$1: escribe un correo electrónico.|$1: demasiado largo para guardarlo.|Ha cambiado desde que lo abriste: $1. Guarda otra vez para usar tu versión.|$1: ya no existe.|Esta aplicación puede guardar $1 ($2). Elimina algunos primero.|Ya hay una vista llamada «$1».|Ponle un nombre a la vista.|
$1: de $2 a $3.|$1: al menos $2.|$1: al menos $2.|$1: más de $2.|$1: como máximo $2.|$1: como máximo $2.|$1: menos de $2.|$1: no puede estar en el pasado.|$1: debe estar en el futuro.|$1: no puede estar en el futuro.|$1: debe estar en el pasado.|$1: no antes de «$2».|$1: después de «$2».|$1: no después de «$2».|$1: antes de «$2».|$1: de $2 a $3 caracteres (ahora: $4).|$1: al menos $2 caracteres (ahora: $3).|$1: más de $2 caracteres (ahora: $3).|$1: como máximo $2 caracteres (ahora: $3).|$1: menos de $2 caracteres (ahora: $3).|Ya hay una plantilla llamada «$1».|Ponle un nombre a la plantilla.|
$2: «$1» no está entre las opciones.|$1: responde sí o no.|$1: no existe «$2».|
Falta por hacer antes de terminar ($1): $2.`,
  pt: `Separe com vírgulas|Sem título|Ainda não há|Escolha uma opção|Nenhum|Não existe mais| (obrigatório)|Escolher|nada escolhido|
Remover|Remover: |Escolha um arquivo ou solte aqui|Adicionando o arquivo|Um momento: | ainda está sendo adicionado.|
 → |Não definido|Mover: ||Mover|Nada aqui|
Mostrar menos| a mais|Hoje|Mês anterior|Próximo mês|, hoje|Nada neste mês|Segure | e pressione uma seta para mover para outro dia.|
nada|Ainda não há nada para mostrar|Outros|Gráfico|
Desfazer|Cancelar|Salvar|Editar: |Adicionar: |Fechado sem salvar|1 registro em | registros em | ainda depende disto. Mova ou remova primeiro.| ainda dependem disto. Mova ou remova primeiro.|: removido|
Buscar|Buscar: |Mais recentes primeiro|Mais antigos primeiro|, de A a Z|Em ordem|, mais próximo primeiro|, do menor ao maior|, mais distante primeiro|, do maior ao menor|Não: |
Tudo|: tudo|: não existe mais|Ordenar|Limpar| de |Nenhum resultado|Mostrar tudo: |Mostrar tudo|
Visão|Nome|Criada por |Editar visão|Salvar visão|Só eu|Todos em |Quem pode ver estes registros pode usar esta visão.|Ela some para os outros.|Ninguém mais vê esta visão.|Para quem é|
Visão: |Tudo|Visões|Suas|Da equipe|Salvar para todos|Salvar alterações|Salvar como nova visão|Abrir: |
Sim|Não|Ver os detalhes|
Lista|Mostrar como|Ir para |Sem data:|
Título|Lista numerada|Link|Mencionar um colega|Cole um endereço da web|Adicionar|Estilo do texto|
Adicionar mais|Escolha arquivos ou solte-os aqui||: adicionado||: no máximo | arquivos, por isso nem todos foram adicionados.|Adicionando o arquivo |
Complete ou limpe: |.|Alterado enquanto isso|. Agora está vazio|. Ao salvar, volta a valer o seu.| para |Começar de novo|Seu rascunho (|ontem, |) está de volta. Só você o vê.|O rascunho foi apagado.|Verifique | campos marcados acima.|Seu rascunho fica guardado até você voltar|
Mostrar mais: | de |Quadro|Calendário|Total: | sem valor|Arquivados|Arquivar|Trazer de volta|
Não se repete|Todos os dias|De segunda a sexta|Toda semana|A cada 2 semanas|Todo mês|A cada 3 meses|Todo ano|No seu horário|
Começar com|Em branco|Preenche: |O que preenche|Salvar como modelo|Editar modelo|Preencha algo primeiro.|Marque pelo menos um campo.|Quem pode adicionar registros aqui pode começar com ele.|As outras pessoas não poderão mais usá-lo.|Ninguém mais vê este modelo.|Salvo. Um novo registro pode começar com ele.|
Parte disto não corresponde ao que é pedido agora. Pode ficar assim.| Antes: “|”.|
À mão|Fixar|Fixado|Desafixar|Fixar no topo|Mover para cima|Mover para baixo|Mover para o início|Mover para o fim|Arraste para mover ou pressione|: fixado|: desafixado|: movido, |. Todos em | veem esta ordem.|
Etiquetas|Qualquer etiqueta|Adicionar etiqueta|Adicionar a etiqueta |Tirar a etiqueta |Tire uma para adicionar outra.|
$1: falta preencher.|$1: falta preencher.|$1: já existe “$2”.|$1: digite um número.|$1: digite uma data.|$1: digite data e hora.|$1: digite um e-mail.|$1: longo demais para salvar.|Mudou desde que você abriu: $1. Salve de novo para usar a sua versão.|$1: não existe mais.|Este app guarda até $1 ($2). Remova alguns primeiro.|Já existe uma visão chamada “$1”.|Dê um nome à visão.|
$1: de $2 a $3.|$1: pelo menos $2.|$1: pelo menos $2.|$1: mais de $2.|$1: no máximo $2.|$1: no máximo $2.|$1: menos de $2.|$1: não pode estar no passado.|$1: deve estar no futuro.|$1: não pode estar no futuro.|$1: deve estar no passado.|$1: não antes de “$2”.|$1: depois de “$2”.|$1: não depois de “$2”.|$1: antes de “$2”.|$1: de $2 a $3 caracteres (agora: $4).|$1: pelo menos $2 caracteres (agora: $3).|$1: mais de $2 caracteres (agora: $3).|$1: no máximo $2 caracteres (agora: $3).|$1: menos de $2 caracteres (agora: $3).|Já existe um modelo chamado “$1”.|Dê um nome ao modelo.|
$2: “$1” não está entre as opções.|$1: responda sim ou não.|$1: não existe “$2”.|
Falta fazer antes de concluir ($1): $2.`,
  it: `Separa con virgole|Senza titolo|Ancora nessuno|Scegli|Nessuno|Non esiste più| (obbligatorio)|Scegli|nessuna scelta|
Rimuovi|Rimuovi: |Scegli un file o trascinalo qui|Aggiunta del file in corso|Un momento: | si sta ancora aggiungendo.|
 → |Non impostato|Sposta: ||Sposta|Niente qui|
Mostra meno| in più|Oggi|Mese precedente|Mese successivo|, oggi|Niente questo mese|Tieni premuto | e premi una freccia per spostarlo a un altro giorno.|
niente|Ancora niente da mostrare|Altro|Grafico|
Annulla azione|Annulla|Salva|Modifica: |Aggiungi: |Chiuso senza salvare|1 elemento in | elementi in | dipende ancora da questo. Prima spostalo o rimuovilo.| dipendono ancora da questo. Prima spostali o rimuovili.|: rimosso|
Cerca|Cerca: |Prima i più recenti|Prima i più vecchi|, dalla A alla Z|In ordine|, prima il più vicino|, dal più basso|, prima il più lontano|, dal più alto|Non: |
Tutto|: tutto|: non esiste più|Ordina|Azzera| di |Nessun risultato|Mostra tutto: |Mostra tutto|
Vista|Nome|Creata da |Modifica vista|Salva vista|Solo io|Tutti in |Chi può vedere questi dati può usare questa vista.|Sparisce per gli altri.|Nessun altro vede questa vista.|Per chi è|
Vista: |Tutto|Viste|Le tue|Del team|Salva per tutti|Salva modifiche|Salva come nuova vista|Apri: |
Sì|No|Vedi i dettagli|
Elenco|Mostra come|Vai a |Senza data:|
Titolo|Elenco numerato|Link|Menziona un collega|Incolla un indirizzo web|Aggiungi|Stile del testo|
Aggiungi altri|Scegli i file o trascinali qui||: aggiunto||: al massimo | file, quindi non sono stati aggiunti tutti.|Aggiunta del file |
Completa o svuota: |.|Modificato nel frattempo|. Ora è vuoto|. Salvando torna il tuo valore.| in |Ricomincia|La tua bozza (|ieri, |) è di nuovo qui. La vedi solo tu.|La bozza è stata eliminata.|Controlla | campi segnalati sopra.|La tua bozza resta salvata finché non torni|
Mostra altri: | di |Bacheca|Calendario|Totale: | senza valore|Archiviati|Archivia|Riporta nella lista|
Non si ripete|Ogni giorno|Dal lunedì al venerdì|Ogni settimana|Ogni 2 settimane|Ogni mese|Ogni 3 mesi|Ogni anno|Nel tuo orario|
Parti da|Vuoto|Compila: |Cosa compila|Salva come modello|Modifica modello|Prima compila qualcosa.|Seleziona almeno un campo.|Chi può aggiungere elementi qui può partire da questo modello.|Gli altri non potranno più usarlo.|Nessun altro vede questo modello.|Salvato. Un nuovo elemento può partire da qui.|
Qualcosa qui non corrisponde a ciò che viene chiesto ora. Può restare così.| Prima: «|».|
A mano|Fissa|Fissato|Non fissare più|Fissa in alto|Sposta su|Sposta giù|Sposta in cima|Sposta in fondo|Trascina per spostare o premi|: fissato|: non più fissato|: spostato, |. Tutti in | vedono questo ordine.|
Etichette|Qualsiasi etichetta|Aggiungi un'etichetta|Aggiungi l'etichetta |Togli l'etichetta |Togline una per aggiungerne un'altra.|
$1: da compilare.|$1: da compilare.|$1: “$2” esiste già.|$1: inserisci un numero.|$1: inserisci una data.|$1: inserisci data e ora.|$1: inserisci un indirizzo e-mail.|$1: troppo lungo da salvare.|Modificato da quando l’hai aperto: $1. Salva di nuovo per usare la tua versione.|$1: non esiste più.|Questa app può contenere $1 elementi ($2). Prima rimuovine alcuni.|C’è già una vista chiamata “$1”.|Dai un nome alla vista.|
$1: da $2 a $3.|$1: almeno $2.|$1: almeno $2.|$1: più di $2.|$1: al massimo $2.|$1: al massimo $2.|$1: meno di $2.|$1: non può essere nel passato.|$1: deve essere nel futuro.|$1: non può essere nel futuro.|$1: deve essere nel passato.|$1: non prima di «$2».|$1: dopo «$2».|$1: non dopo «$2».|$1: prima di «$2».|$1: da $2 a $3 caratteri (ora: $4).|$1: almeno $2 caratteri (ora: $3).|$1: più di $2 caratteri (ora: $3).|$1: al massimo $2 caratteri (ora: $3).|$1: meno di $2 caratteri (ora: $3).|Esiste già un modello “$1”.|Dai un nome al modello.|
$2: “$1” non è tra le scelte.|$1: rispondi sì o no.|$1: “$2” non esiste.|
Da fare prima di completare ($1): $2.`,
  nl: `Scheid met komma’s|Zonder titel|Nog geen|Kies er een|Geen|Bestaat niet meer| (verplicht)|Kiezen|niets gekozen|
Verwijderen|Verwijderen: |Kies een bestand of sleep het hierheen|Bestand wordt toegevoegd|Een moment: | wordt nog toegevoegd.|
 → |Niet ingesteld|Verplaatsen: ||Verplaatsen|Hier staat niets|
Minder tonen| meer|Vandaag|Vorige maand|Volgende maand|, vandaag|Niets deze maand|Houd | ingedrukt en druk op een pijltoets om dit naar een andere dag te verplaatsen.|
niets|Nog niets te tonen|Overig|Grafiek|
Ongedaan maken|Annuleren|Opslaan|Bewerken: |Nieuw: |Gesloten zonder opslaan|1 item in | items in | hoort hier nog bij. Verplaats of verwijder het eerst.| horen hier nog bij. Verplaats of verwijder ze eerst.| verwijderd|
Zoeken|Zoeken: |Nieuwste eerst|Oudste eerst|, A tot Z|Op volgorde|, vroegste eerst|, laagste eerst|, laatste eerst|, hoogste eerst|Niet: |
Alles|: alles|: bestaat niet meer|Sorteren|Wissen| van |Niets gevonden|Alles tonen: |Alles tonen|
Weergave|Naam|Gemaakt door |Weergave bewerken|Weergave opslaan|Alleen ik|Iedereen in |Iedereen die deze items ziet, kan deze weergave gebruiken.|Voor de anderen verdwijnt hij.|Niemand anders ziet deze weergave.|Voor wie|
Weergave: |Alles|Weergaven|Van jou|Van het team|Opslaan voor iedereen|Wijzigingen opslaan|Opslaan als nieuwe weergave|Openen: |
Ja|Nee|Details bekijken|
Lijst|Tonen als|Ga naar |Zonder datum:|
Kop|Genummerde lijst|Link|Een teamlid noemen|Plak een webadres|Toevoegen|Tekststijl|
Meer toevoegen|Kies bestanden of sleep ze hierheen|| toegevoegd||: hoogstens | bestanden, dus niet alles is toegevoegd.|Bestand toevoegen: |
Maak af of maak leeg: |.|Intussen gewijzigd|. Daar is het nu leeg|. Bij opslaan geldt weer jouw invoer.| in |Opnieuw beginnen|Je concept (|gisteren, |) is terug. Alleen jij ziet het.|Het concept is verwijderd.|Kijk naar | velden die hierboven gemarkeerd zijn.|Je concept blijft bewaard tot je terugkomt|
Meer tonen: | van |Bord|Kalender|Totaal: | leeg|Gearchiveerd|Archiveren|Terughalen|
Herhaalt niet|Elke dag|Elke werkdag|Elke week|Elke 2 weken|Elke maand|Elke 3 maanden|Elk jaar|In je eigen tijd|
Beginnen met|Leeg|Vult in: |Wat het invult|Opslaan als sjabloon|Sjabloon bewerken|Vul eerst iets in.|Vink minstens één veld aan.|Iedereen die hier items kan toevoegen, kan ermee beginnen.|Anderen kunnen er dan niet meer mee beginnen.|Niemand anders ziet dit sjabloon.|Opgeslagen. Een nieuw item kan ermee beginnen.|
Een deel hiervan past niet bij wat nu wordt gevraagd. Het mag zo blijven.| Eerst: “|”.|
Met de hand|Vastzetten|Vastgezet|Losmaken|Bovenaan vastzetten|Omhoog|Omlaag|Helemaal naar boven|Helemaal naar onder|Sleep om te verplaatsen of druk| vastgezet| losgemaakt| verplaatst, |. Iedereen in | ziet deze volgorde.|
Labels|Elk label|Label toevoegen|Label toevoegen: |Label weghalen: |Haal er een weg om een ander toe te voegen.|
$1: vul dit in.|$1: vul dit in.|$1: “$2” bestaat al.|$1: vul een getal in.|$1: vul een datum in.|$1: vul een datum en tijd in.|$1: vul een e-mailadres in.|$1: te lang om te bewaren.|Gewijzigd sinds je dit opende: $1. Sla nog een keer op om jouw versie te gebruiken.|$1: bestaat niet meer.|Deze app kan $1 items bewaren ($2). Verwijder er eerst een paar.|Er is al een weergave met de naam “$1”.|Geef de weergave een naam.|
$1: van $2 tot en met $3.|$1: minstens $2.|$1: minstens $2.|$1: meer dan $2.|$1: hoogstens $2.|$1: hoogstens $2.|$1: minder dan $2.|$1: mag niet in het verleden liggen.|$1: moet in de toekomst liggen.|$1: mag niet in de toekomst liggen.|$1: moet in het verleden liggen.|$1: niet vóór ‘$2’.|$1: na ‘$2’.|$1: niet na ‘$2’.|$1: vóór ‘$2’.|$1: van $2 tot en met $3 tekens (nu: $4).|$1: minstens $2 tekens (nu: $3).|$1: meer dan $2 tekens (nu: $3).|$1: hoogstens $2 tekens (nu: $3).|$1: minder dan $2 tekens (nu: $3).|Er is al een sjabloon met de naam “$1”.|Geef het sjabloon een naam.|
$2: “$1” staat niet bij de keuzes.|$1: ja of nee.|$1: “$2” bestaat niet.|
Nog te doen voor het afronden ($1): $2.`,
  sv: `Skilj åt med kommatecken|Utan namn|Inga än|Välj|Ingen|Finns inte längre| (krävs)|Välj|inget valt|
Ta bort|Ta bort: |Välj en fil eller släpp den här|Lägger till filen|Ett ögonblick: | läggs fortfarande till.|
 → |Inte angivet|Flytta: ||Flytta|Inget här|
Visa färre| till|I dag|Föregående månad|Nästa månad|, i dag|Inget den här månaden|Håll ned | och tryck på en piltangent för att flytta till en annan dag.|
inget|Inget att visa än|Övrigt|Diagram|
Ångra|Avbryt|Spara|Redigera: |Ny: |Stängdes utan att spara|1 post i | poster i | hör fortfarande hit. Flytta eller ta bort den först.| hör fortfarande hit. Flytta eller ta bort dem först.| togs bort|
Sök|Sök: |Nyast först|Äldst först|, A till Ö|I ordning|, tidigast först|, lägst först|, senast först|, högst först|Inte: |
Alla|: alla|: finns inte längre|Sortera|Rensa| av |Inga träffar|Visa alla: |Visa alla|
Vy|Namn|Skapad av |Redigera vy|Spara vy|Bara jag|Alla i |Alla som ser de här posterna kan använda vyn.|Den försvinner för alla andra.|Ingen annan ser den här vyn.|Vem den är för|
Vy: |Allt|Vyer|Dina|Teamets|Spara för alla|Spara ändringar|Spara som ny vy|Öppna: |
Ja|Nej|Visa detaljer|
Lista|Visa som|Gå till |Utan datum:|
Rubrik|Numrerad lista|Länk|Nämn en kollega|Klistra in en webbadress|Lägg till|Textstil|
Lägg till fler|Välj filer eller dra dem hit|| har lagts till||: högst | filer, så alla lades inte till.|Lägger till fil |
Fyll i klart eller töm: |.|Ändrat under tiden|. Där är det nu tomt|. När du sparar gäller ditt igen.| till |Börja om|Ditt utkast (|i går, |) är tillbaka. Bara du ser det.|Utkastet är borta.|Titta på | fält som är markerade ovan.|Ditt utkast finns kvar tills du kommer tillbaka|
Visa fler: | av |Tavla|Kalender|Summa: | utan värde|Arkiverade|Arkivera|Ta tillbaka|
Upprepas inte|Varje dag|Varje vardag|Varje vecka|Varannan vecka|Varje månad|Var tredje månad|Varje år|I din egen tid|
Börja med|Tom|Fyller i: |Vad den fyller i|Spara som mall|Redigera mall|Fyll i något först.|Markera minst ett fält.|Alla som kan lägga till poster här kan börja med den.|Då kan ingen annan börja med den längre.|Ingen annan ser den här mallen.|Sparad. En ny post kan börja med den.|
En del av detta stämmer inte med det som efterfrågas nu. Det kan vara kvar som det är.| Tidigare: ”|”.|
För hand|Fäst|Fäst överst i listan|Lossa|Fäst överst|Flytta upp|Flytta ned|Flytta överst|Flytta nederst|Dra för att flytta, eller tryck| fästes| lossades| flyttades, |. Alla i | ser den här ordningen.|
Etiketter|Alla etiketter|Lägg till en etikett|Lägg till etiketten |Ta bort etiketten |Ta bort en för att lägga till en annan.|
$1: måste fyllas i.|$1: måste fyllas i.|$1: ”$2” finns redan.|$1: skriv ett tal.|$1: skriv ett datum.|$1: skriv datum och tid.|$1: skriv en e-postadress.|$1: för långt att spara.|Ändrat sedan du öppnade: $1. Spara igen för att använda din version.|$1: finns inte längre.|Appen rymmer $1 poster ($2). Ta bort några först.|Det finns redan en vy som heter ”$1”.|Ge vyn ett namn.|
$1: från $2 till $3.|$1: minst $2.|$1: minst $2.|$1: mer än $2.|$1: högst $2.|$1: högst $2.|$1: mindre än $2.|$1: får inte ligga i det förflutna.|$1: måste ligga i framtiden.|$1: får inte ligga i framtiden.|$1: måste ligga i det förflutna.|$1: inte före ”$2”.|$1: efter ”$2”.|$1: inte efter ”$2”.|$1: före ”$2”.|$1: från $2 till $3 tecken (nu: $4).|$1: minst $2 tecken (nu: $3).|$1: mer än $2 tecken (nu: $3).|$1: högst $2 tecken (nu: $3).|$1: mindre än $2 tecken (nu: $3).|Det finns redan en mall som heter ”$1”.|Ge mallen ett namn.|
$2: ”$1” finns inte bland valen.|$1: svara ja eller nej.|$1: ”$2” finns inte.|
Kvar att göra innan det är klart ($1): $2.`,
  pl: `Rozdziel przecinkami|Bez nazwy|Jeszcze nic|Wybierz|Brak|Już nie istnieje| (wymagane)|Wybierz|nic nie wybrano|
Usuń|Usuń: |Wybierz plik lub upuść go tutaj|Dodawanie pliku|Chwileczkę: | – trwa dodawanie.|
 → |Nie ustawiono|Przenieś: ||Przenieś|Nic tu nie ma|
Pokaż mniej| więcej|Dzisiaj|Poprzedni miesiąc|Następny miesiąc|, dzisiaj|Nic w tym miesiącu|Przytrzymaj | i naciśnij strzałkę, aby przenieść na inny dzień.|
nic|Nie ma jeszcze czego pokazać|Inne|Wykres|
Cofnij|Anuluj|Zapisz|Edytuj: |Dodaj: |Zamknięto bez zapisywania|1 × | × | – nadal z tym powiązane. Najpierw przenieś lub usuń.| – nadal z tym powiązane. Najpierw przenieś lub usuń.| – usunięto|
Szukaj|Szukaj: |Od najnowszych|Od najstarszych|, od A do Z|Po kolei|, od najwcześniejszych|, od najniższych|, od najpóźniejszych|, od najwyższych|Nie: |
Wszystko|: wszystko|: już nie istnieje|Sortuj|Wyczyść| z |Brak wyników|Pokaż wszystko: |Pokaż wszystko|
Widok|Nazwa|Autor: |Edytuj widok|Zapisz widok|Tylko ja|Wszyscy w |Każdy, kto widzi te dane, może użyć tego widoku.|Zniknie dla pozostałych.|Nikt inny nie widzi tego widoku.|Dla kogo|
Widok: |Wszystko|Widoki|Twoje|Zespołu|Zapisz dla wszystkich|Zapisz zmiany|Zapisz jako nowy widok|Otwórz: |
Tak|Nie|Zobacz szczegóły|
Lista|Pokaż jako|Przejdź: |Bez daty:|
Nagłówek|Lista numerowana|Link|Wspomnij osobę z zespołu|Wklej adres strony|Dodaj|Styl tekstu|
Dodaj więcej|Wybierz pliki lub upuść je tutaj||: dodano||: najwyżej | plików, więc nie dodano wszystkich.|Dodawanie pliku |
Dokończ lub wyczyść: |.|W międzyczasie zmieniono|. Teraz jest tam pusto|. Zapisanie przywróci Twoją wartość.| na |Zacznij od nowa|Twój szkic (|wczoraj, |) wrócił. Widzisz go tylko Ty.|Szkic usunięto.|Sprawdź zaznaczone wyżej pola: |.|Twój szkic poczeka, aż wrócisz|
Pokaż więcej: | z |Tablica|Kalendarz|Suma: | bez wartości|W archiwum|Archiwizuj|Przywróć z archiwum|
Nie powtarza się|Codziennie|W dni robocze|Co tydzień|Co 2 tygodnie|Co miesiąc|Co 3 miesiące|Co rok|Według Twojego czasu|
Zacznij od|Puste|Wypełnia: |Co wypełnia|Zapisz jako szablon|Edytuj szablon|Najpierw coś wypełnij.|Zaznacz co najmniej jedno pole.|Każdy, kto może tu dodawać wpisy, może od niego zacząć.|Inni nie będą już mogli z niego korzystać.|Nikt inny nie widzi tego szablonu.|Zapisano. Nowy wpis może się od niego zaczynać.|
Część z tego nie pasuje do tego, co jest teraz wymagane. Może tak zostać.| Wcześniej: „|”.|
Ręcznie|Przypnij|Przypięte|Odepnij|Przypnij na górze|W górę|W dół|Na samą górę|Na sam dół|Przeciągnij, aby przenieść, lub naciśnij|: przypięto|: odpięto|: przeniesiono, |. Wszyscy w | widzą tę kolejność.|
Etykiety|Dowolna etykieta|Dodaj etykietę|Dodaj etykietę |Usuń etykietę |Usuń jedną, aby dodać inną.|
$1: uzupełnij to pole.|$1: uzupełnij to pole.|$1: „$2” już istnieje.|$1: wpisz liczbę.|$1: wpisz datę.|$1: wpisz datę i godzinę.|$1: wpisz adres e-mail.|$1: za długie, aby zapisać.|Zmieniono od otwarcia: $1. Zapisz ponownie, aby użyć swojej wersji.|$1: już nie istnieje.|Aplikacja mieści $1 pozycji ($2). Najpierw usuń kilka.|Widok o nazwie „$1” już istnieje.|Nadaj widokowi nazwę.|
$1: od $2 do $3.|$1: co najmniej $2.|$1: co najmniej $2.|$1: więcej niż $2.|$1: najwyżej $2.|$1: najwyżej $2.|$1: mniej niż $2.|$1: nie może być w przeszłości.|$1: musi być w przyszłości.|$1: nie może być w przyszłości.|$1: musi być w przeszłości.|$1: nie wcześniej niż „$2”.|$1: później niż „$2”.|$1: nie później niż „$2”.|$1: wcześniej niż „$2”.|$1: od $2 do $3 zn. (teraz: $4).|$1: co najmniej $2 zn. (teraz: $3).|$1: więcej niż $2 zn. (teraz: $3).|$1: najwyżej $2 zn. (teraz: $3).|$1: mniej niż $2 zn. (teraz: $3).|Szablon „$1” już istnieje.|Nadaj szablonowi nazwę.|
$2: „$1” nie ma na liście do wyboru.|$1: wybierz tak lub nie.|$1: „$2” nie istnieje.|
Do zrobienia przed zakończeniem ($1): $2.`,
  tr: `Virgülle ayırın|Adsız|Henüz yok|Seçin|Yok|Artık yok| (zorunlu)|Seç|seçilmedi|
Kaldır|Kaldır: |Dosya seçin veya buraya bırakın|Dosya ekleniyor|Bir dakika: | hâlâ ekleniyor.|
 → |Ayarlanmadı|Taşı: ||Taşı|Burada bir şey yok|
Daha az göster| tane daha|Bugün|Önceki ay|Sonraki ay|, bugün|Bu ay bir şey yok|Başka bir güne taşımak için | tuşunu basılı tutup bir ok tuşuna basın.|
yok|Henüz gösterilecek bir şey yok|Diğer|Grafik|
Geri al|Vazgeç|Kaydet|Düzenle: |Ekle: |Kaydedilmeden kapatıldı|1 × | × | hâlâ buna bağlı. Önce taşıyın veya kaldırın.| hâlâ buna bağlı. Önce taşıyın veya kaldırın.| kaldırıldı|
Ara|Ara: |Önce en yeni|Önce en eski|, A’dan Z’ye|Sırayla|, önce en erken|, önce en düşük|, önce en geç|, önce en yüksek|Değil: |
Tümü|: tümü|: artık yok|Sırala|Temizle| / |Sonuç yok|Tümünü göster: |Tümünü göster|
Görünüm|Ad|Oluşturan: |Görünümü düzenle|Görünümü kaydet|Yalnızca ben|Herkes: |Bu kayıtları görebilen herkes bu görünümü kullanabilir.|Diğer herkes için kaybolur.|Bu görünümü başka kimse görmez.|Kimin için|
Görünüm: |Hepsi|Görünümler|Sizinkiler|Ekibin|Herkes için kaydet|Değişiklikleri kaydet|Yeni görünüm olarak kaydet|Aç: |
Evet|Hayır|Ayrıntıları gör|
Liste|Gösterim|Git: |Tarihsiz:|
Başlık|Numaralı liste|Bağlantı|Bir ekip arkadaşından bahset|Web adresi yapıştırın|Ekle|Metin stili|
Daha fazla ekle|Dosyaları seçin veya buraya bırakın|| eklendi||: en fazla | dosya, bu yüzden hepsi eklenmedi.|Dosya ekleniyor: |
Tamamlayın veya temizleyin: |.|Bu arada değişti|. Orada şimdi boş|. Kaydederseniz sizinki geçerli olur.|: |Baştan başla|Taslağınız (|dün, |) geri geldi. Yalnızca siz görürsünüz.|Taslak silindi.|Yukarıda işaretli | alana bakın.|Taslağınız siz dönene kadar saklanır|
Daha fazla göster: | / |Pano|Takvim|Toplam: | boş|Arşivlenenler|Arşivle|Geri getir|
Yinelenmez|Her gün|Hafta içi her gün|Her hafta|2 haftada bir|Her ay|3 ayda bir|Her yıl|Kendi saatinize göre|
Şununla başla|Boş|Doldurduğu alanlar: |Neleri doldurur|Şablon olarak kaydet|Şablonu düzenle|Önce bir şey doldurun.|En az bir alan işaretleyin.|Buraya kayıt ekleyebilen herkes bununla başlayabilir.|Diğer herkes için kaldırılır.|Bu şablonu başka kimse görmez.|Kaydedildi. Yeni bir kayıt bununla başlayabilir.|
Bunun bir kısmı şimdi istenenlere uymuyor. Olduğu gibi kalabilir.| Önceden: “|”.|
Elle|Sabitle|Sabitlendi|Sabitlemeyi kaldır|En üste sabitle|Yukarı taşı|Aşağı taşı|En üste taşı|En alta taşı|Taşımak için sürükleyin veya basın|: sabitlendi|: sabitleme kaldırıldı|: taşındı, |. Şu çalışma alanındaki herkes: |. Hepsi bu sırayı görür.|
Etiketler|Tüm etiketler|Etiket ekle|Etiketi ekle: |Etiketi kaldır: |Başka eklemek için birini kaldırın.|
$1: doldurulmalı.|$1: doldurulmalı.|$1: “$2” zaten var.|$1: bir sayı yazın.|$1: bir tarih yazın.|$1: tarih ve saat yazın.|$1: bir e-posta adresi yazın.|$1: kaydetmek için çok uzun.|Açtığınızdan beri değişti: $1. Kendi sürümünüzü kullanmak için yeniden kaydedin.|$1: artık yok.|Bu uygulama $1 kayıt tutabilir ($2). Önce birkaçını kaldırın.|“$1” adlı bir görünüm zaten var.|Görünüme bir ad verin.|
$1: $2 ile $3 arasında.|$1: en az $2.|$1: en az $2.|$1: $2 değerinden fazla.|$1: en fazla $2.|$1: en fazla $2.|$1: $2 değerinden az.|$1: geçmişte olamaz.|$1: gelecekte olmalı.|$1: gelecekte olamaz.|$1: geçmişte olmalı.|$1: “$2” değerinden önce olamaz.|$1: “$2” değerinden sonra olmalı.|$1: “$2” değerinden sonra olamaz.|$1: “$2” değerinden önce olmalı.|$1: $2–$3 karakter (şu an: $4).|$1: en az $2 karakter (şu an: $3).|$1: $2 karakterden fazla (şu an: $3).|$1: en fazla $2 karakter (şu an: $3).|$1: $2 karakterden az (şu an: $3).|“$1” adlı bir şablon zaten var.|Şablona bir ad verin.|
$2: “$1” seçenekler arasında yok.|$1: evet ya da hayır olmalı.|$1: “$2” bulunamadı.|
Bitirmeden önce yapılacaklar ($1): $2.`,
  ru: `Через запятую|Без названия|Пока пусто|Выберите|Нет|Больше не существует| (обязательно)|Выбрать|не выбрано|
Удалить|Удалить: |Выберите файл или перетащите сюда|Файл добавляется|Подождите: | ещё добавляется.|
 → |Не задано|Переместить: ||Переместить|Здесь пусто|
Свернуть| ещё|Сегодня|Предыдущий месяц|Следующий месяц|, сегодня|В этом месяце ничего нет|Удерживайте | и нажмите стрелку, чтобы перенести на другой день.|
ничего|Пока нечего показать|Другое|Диаграмма|
Отменить|Отмена|Сохранить|Изменить: |Добавить: |Закрыто без сохранения|1 × | × |: ещё есть связь. Сначала переместите или удалите.|: ещё есть связь. Сначала переместите или удалите.|: удалено|
Поиск|Поиск: |Сначала новые|Сначала старые|, от А до Я|По порядку|, сначала ранние|, по возрастанию|, сначала поздние|, по убыванию|Не: |
Все|: все|: больше не существует|Сортировка|Сбросить| из |Ничего не найдено|Показать все: |Показать все|
Вид|Название|Автор: |Изменить вид|Сохранить вид|Только я|Все в |Этим видом может пользоваться каждый, кто видит эти записи.|Для остальных он исчезнет.|Больше никто не видит этот вид.|Для кого|
Вид: |Всё|Виды|Ваши|Командные|Сохранить для всех|Сохранить изменения|Сохранить как новый вид|Открыть: |
Да|Нет|Подробнее|
Список|Показать как|Перейти: |Без даты:|
Заголовок|Нумерованный список|Ссылка|Упомянуть коллегу|Вставьте адрес сайта|Добавить|Стиль текста|
Добавить ещё|Выберите файлы или перетащите их сюда||: добавлено||: файлов не больше |, поэтому добавлены не все.|Добавляется файл |
Заполните до конца или очистите: |.|За это время изменилось|. Теперь там пусто|. При сохранении вернётся ваше значение.| на |Начать заново|Ваш черновик (|вчера, |) восстановлен. Его видите только вы.|Черновик удалён.|Проверьте отмеченные выше поля: |.|Черновик сохранится до вашего возвращения|
Показать ещё: | из |Доска|Календарь|Итого: | без значения|В архиве|В архив|Вернуть из архива|
Не повторяется|Каждый день|По будням|Каждую неделю|Каждые 2 недели|Каждый месяц|Каждые 3 месяца|Каждый год|По вашему времени|
Начать с|Пусто|Заполняет: |Что заполняется|Сохранить как шаблон|Изменить шаблон|Сначала заполните что-нибудь.|Отметьте хотя бы одно поле.|Все, кто может добавлять здесь записи, смогут начать с него.|Другие больше не смогут им пользоваться.|Этот шаблон больше никто не видит.|Сохранено. Новую запись можно начать с этого шаблона.|
Часть этого не соответствует тому, что требуется сейчас. Можно оставить как есть.| Раньше: «|».|
Вручную|Закрепить|Закреплено|Открепить|Закрепить вверху|Выше|Ниже|В самый верх|В самый низ|Перетащите или нажмите| – закреплено| – откреплено| – перемещено, |. Все в | видят этот порядок.|
Метки|Любая метка|Добавить метку|Добавить метку |Снять метку |Снимите одну, чтобы добавить другую.|
$1: заполните поле.|$1: заполните поле.|$1: «$2» уже есть.|$1: введите число.|$1: введите дату.|$1: введите дату и время.|$1: введите адрес почты.|$1: слишком длинно для сохранения.|Изменилось, пока было открыто: $1. Сохраните ещё раз, чтобы оставить свой вариант.|$1: больше не существует.|Приложение вмещает записей: $1 ($2). Сначала удалите некоторые.|Вид «$1» уже есть.|Дайте виду название.|
$1: от $2 до $3.|$1: не меньше $2.|$1: не меньше $2.|$1: больше $2.|$1: не больше $2.|$1: не больше $2.|$1: меньше $2.|$1: не может быть в прошлом.|$1: должно быть в будущем.|$1: не может быть в будущем.|$1: должно быть в прошлом.|$1: не раньше, чем «$2».|$1: позже, чем «$2».|$1: не позже, чем «$2».|$1: раньше, чем «$2».|$1: от $2 до $3 симв. (сейчас: $4).|$1: не меньше $2 симв. (сейчас: $3).|$1: больше $2 симв. (сейчас: $3).|$1: не больше $2 симв. (сейчас: $3).|$1: меньше $2 симв. (сейчас: $3).|Шаблон «$1» уже есть.|Дайте шаблону название.|
$2: «$1» нет среди вариантов.|$1: ответьте да или нет.|$1: «$2» не существует.|
Осталось сделать перед завершением ($1): $2.`,
  id: `Pisahkan dengan koma|Tanpa judul|Belum ada|Pilih salah satu|Tidak ada|Sudah tidak ada| (wajib)|Pilih|belum dipilih|
Hapus|Hapus: |Pilih file atau letakkan di sini|Menambahkan file|Tunggu sebentar: | masih ditambahkan.|
 → |Belum diatur|Pindahkan: ||Pindahkan|Belum ada apa-apa|
Tampilkan lebih sedikit| lagi|Hari ini|Bulan sebelumnya|Bulan berikutnya|, hari ini|Tidak ada apa-apa bulan ini|Tahan | lalu tekan tombol panah untuk memindahkannya ke hari lain.|
tidak ada|Belum ada yang bisa ditampilkan|Lainnya|Grafik|
Urungkan|Batal|Simpan|Ubah: |Tambah: |Ditutup tanpa disimpan|1 catatan di | catatan di | masih terkait dengan ini. Pindahkan atau hapus dulu.| masih terkait dengan ini. Pindahkan atau hapus dulu.| dihapus|
Cari|Cari: |Terbaru dulu|Terlama dulu|, A sampai Z|Sesuai urutan|, paling awal dulu|, terendah dulu|, paling akhir dulu|, tertinggi dulu|Bukan: |
Semua|: semua|: sudah tidak ada|Urutkan|Bersihkan| dari |Tidak ada yang cocok|Tampilkan semua: |Tampilkan semua|
Tampilan|Nama|Dibuat oleh |Ubah tampilan|Simpan tampilan|Hanya saya|Semua orang di |Semua yang bisa melihat catatan ini bisa memakai tampilan ini.|Tampilan ini hilang bagi yang lain.|Tidak ada orang lain yang melihat tampilan ini.|Untuk siapa|
Tampilan: |Semuanya|Tampilan|Milik Anda|Milik tim|Simpan untuk semua|Simpan perubahan|Simpan sebagai tampilan baru|Buka: |
Ya|Tidak|Lihat detail|
Daftar|Tampilkan sebagai|Buka |Tanpa tanggal:|
Judul|Daftar bernomor|Tautan|Sebut rekan tim|Tempel alamat web|Tambah|Gaya teks|
Tambah lagi|Pilih file atau letakkan di sini|| ditambahkan||: paling banyak | file, jadi tidak semuanya ditambahkan.|Menambahkan file |
Lengkapi atau kosongkan: |.|Berubah sementara itu|. Sekarang kosong di sana|. Menyimpan akan mengembalikan isian Anda.| menjadi |Mulai lagi|Draf Anda (|kemarin, |) kembali. Hanya Anda yang melihatnya.|Draf sudah dihapus.|Periksa | kolom yang ditandai di atas.|Draf Anda disimpan sampai Anda kembali|
Tampilkan lagi: | dari |Papan|Kalender|Total: | kosong|Diarsipkan|Arsipkan|Kembalikan|
Tidak berulang|Setiap hari|Setiap hari kerja|Setiap minggu|Setiap 2 minggu|Setiap bulan|Setiap 3 bulan|Setiap tahun|Menurut waktu Anda|
Mulai dari|Kosong|Mengisi: |Yang diisi|Simpan sebagai templat|Ubah templat|Isi sesuatu dulu.|Centang setidaknya satu kolom.|Semua yang bisa menambah catatan di sini bisa memulai darinya.|Orang lain tidak bisa lagi memakainya.|Tidak ada orang lain yang melihat templat ini.|Tersimpan. Catatan baru bisa dimulai darinya.|
Sebagian dari ini tidak sesuai dengan yang diminta sekarang. Boleh dibiarkan seperti ini.| Sebelumnya: “|”.|
Manual|Sematkan|Disematkan|Lepas sematan|Sematkan di atas|Naikkan|Turunkan|Pindahkan ke paling atas|Pindahkan ke paling bawah|Seret untuk memindahkan, atau tekan| disematkan| dilepas dari sematan| dipindahkan, |. Semua orang di | melihat urutan ini.|
Label|Semua label|Tambah label|Tambah label |Lepas label |Lepas satu untuk menambah yang lain.|
$1: harus diisi.|$1: harus diisi.|$1: “$2” sudah ada.|$1: isi dengan angka.|$1: isi dengan tanggal.|$1: isi dengan tanggal dan jam.|$1: isi dengan alamat email.|$1: terlalu panjang untuk disimpan.|Berubah sejak Anda membukanya: $1. Simpan lagi untuk memakai versi Anda.|$1: sudah tidak ada.|Aplikasi ini memuat $1 catatan ($2). Hapus beberapa dulu.|Sudah ada tampilan bernama “$1”.|Beri nama tampilan ini.|
$1: dari $2 sampai $3.|$1: minimal $2.|$1: minimal $2.|$1: lebih dari $2.|$1: maksimal $2.|$1: maksimal $2.|$1: kurang dari $2.|$1: tidak boleh di masa lalu.|$1: harus di masa depan.|$1: tidak boleh di masa depan.|$1: harus di masa lalu.|$1: tidak boleh sebelum “$2”.|$1: harus setelah “$2”.|$1: tidak boleh setelah “$2”.|$1: harus sebelum “$2”.|$1: dari $2 sampai $3 karakter (sekarang: $4).|$1: minimal $2 karakter (sekarang: $3).|$1: lebih dari $2 karakter (sekarang: $3).|$1: maksimal $2 karakter (sekarang: $3).|$1: kurang dari $2 karakter (sekarang: $3).|Sudah ada templat bernama “$1”.|Beri nama templat ini.|
$2: “$1” tidak ada dalam pilihan.|$1: jawab ya atau tidak.|$1: “$2” tidak ada.|
Masih harus dilakukan sebelum selesai ($1): $2.`,
  vi: `Phân cách bằng dấu phẩy|Chưa đặt tên|Chưa có gì|Chọn một mục|Không có|Không còn nữa| (bắt buộc)|Chọn|chưa chọn|
Xóa|Xóa: |Chọn tệp hoặc thả vào đây|Đang thêm tệp|Chờ một chút: | vẫn đang được thêm.|
 → |Chưa đặt|Chuyển: ||Chuyển|Chưa có gì ở đây|
Thu gọn| mục nữa|Hôm nay|Tháng trước|Tháng sau|, hôm nay|Tháng này chưa có gì|Giữ | và nhấn phím mũi tên để chuyển sang ngày khác.|
không có|Chưa có gì để hiển thị|Khác|Biểu đồ|
Hoàn tác|Hủy|Lưu|Sửa: |Thêm: |Đã đóng mà không lưu|1 mục trong | mục trong | vẫn thuộc mục này. Hãy chuyển hoặc xóa trước.| vẫn thuộc mục này. Hãy chuyển hoặc xóa trước.| đã bị xóa|
Tìm|Tìm: |Mới nhất trước|Cũ nhất trước|, A đến Z|Theo thứ tự|, sớm nhất trước|, thấp nhất trước|, muộn nhất trước|, cao nhất trước|Không: |
Tất cả|: tất cả|: không còn nữa|Sắp xếp|Xóa bộ lọc| / |Không tìm thấy|Hiện tất cả: |Hiện tất cả|
Chế độ xem|Tên|Tạo bởi |Sửa chế độ xem|Lưu chế độ xem|Chỉ mình tôi|Mọi người trong |Ai xem được các mục này đều dùng được chế độ xem này.|Những người khác sẽ không còn thấy.|Không ai khác thấy chế độ xem này.|Dành cho ai|
Chế độ xem: |Tất cả|Chế độ xem|Của bạn|Của nhóm|Lưu cho mọi người|Lưu thay đổi|Lưu thành chế độ xem mới|Mở: |
Có|Không|Xem chi tiết|
Danh sách|Hiển thị dạng|Đến |Chưa có ngày:|
Tiêu đề|Danh sách đánh số|Liên kết|Nhắc đến đồng nghiệp|Dán địa chỉ web|Thêm|Kiểu văn bản|
Thêm nữa|Chọn các tệp hoặc thả vào đây||: đã thêm||: tối đa | tệp, nên chưa thêm hết.|Đang thêm tệp |
Hãy điền xong hoặc xóa: |.|Đã thay đổi trong lúc đó|. Hiện đang trống|. Lưu sẽ dùng lại nội dung của bạn.| thành |Làm lại từ đầu|Bản nháp của bạn (|hôm qua, |) đã trở lại. Chỉ bạn thấy.|Đã xóa bản nháp.|Hãy xem | ô được đánh dấu ở trên.|Bản nháp được giữ đến khi bạn quay lại|
Hiện thêm: | / |Bảng|Lịch|Tổng: | trống|Đã lưu trữ|Lưu trữ|Đưa trở lại|
Không lặp lại|Hằng ngày|Các ngày trong tuần|Hằng tuần|2 tuần một lần|Hằng tháng|3 tháng một lần|Hằng năm|Theo giờ của bạn|
Bắt đầu từ|Trống|Điền sẵn: |Những gì được điền sẵn|Lưu làm mẫu|Sửa mẫu|Hãy điền gì đó trước.|Chọn ít nhất một trường.|Ai thêm được mục ở đây đều có thể bắt đầu từ mẫu này.|Người khác sẽ không dùng được mẫu này nữa.|Không ai khác thấy mẫu này.|Đã lưu. Mục mới có thể bắt đầu từ mẫu này.|
Một số phần ở đây không khớp với yêu cầu hiện tại. Có thể để nguyên như vậy.| Trước đây: “|”.|
Sắp xếp bằng tay|Ghim|Đã ghim|Bỏ ghim|Ghim lên đầu|Chuyển lên|Chuyển xuống|Chuyển lên đầu|Chuyển xuống cuối|Kéo để di chuyển, hoặc nhấn|: đã ghim|: đã bỏ ghim|: đã di chuyển, |. Mọi người trong | đều thấy thứ tự này.|
Nhãn|Mọi nhãn|Thêm nhãn|Thêm nhãn |Gỡ nhãn |Gỡ một nhãn để thêm nhãn khác.|
$1: cần điền.|$1: cần điền.|$1: “$2” đã có.|$1: hãy nhập một số.|$1: hãy nhập ngày.|$1: hãy nhập ngày và giờ.|$1: hãy nhập địa chỉ email.|$1: quá dài để lưu.|Đã thay đổi từ khi bạn mở: $1. Lưu lần nữa để dùng bản của bạn.|$1: không còn nữa.|Ứng dụng này chứa được $1 mục ($2). Hãy xóa bớt trước.|Đã có chế độ xem tên “$1”.|Hãy đặt tên cho chế độ xem.|
$1: từ $2 đến $3.|$1: ít nhất $2.|$1: ít nhất $2.|$1: nhiều hơn $2.|$1: nhiều nhất $2.|$1: nhiều nhất $2.|$1: ít hơn $2.|$1: không được ở quá khứ.|$1: phải ở tương lai.|$1: không được ở tương lai.|$1: phải ở quá khứ.|$1: không được trước “$2”.|$1: phải sau “$2”.|$1: không được sau “$2”.|$1: phải trước “$2”.|$1: từ $2 đến $3 ký tự (hiện có: $4).|$1: ít nhất $2 ký tự (hiện có: $3).|$1: nhiều hơn $2 ký tự (hiện có: $3).|$1: nhiều nhất $2 ký tự (hiện có: $3).|$1: ít hơn $2 ký tự (hiện có: $3).|Đã có mẫu tên “$1”.|Hãy đặt tên cho mẫu.|
$2: “$1” không có trong các lựa chọn.|$1: hãy chọn có hoặc không.|$1: không có “$2”.|
Còn phải làm trước khi hoàn tất ($1): $2.`,
  hi: `अल्पविराम से अलग करें|बिना नाम|अभी कोई नहीं|एक चुनें|कोई नहीं|अब मौजूद नहीं| (ज़रूरी)|चुनें|कुछ नहीं चुना|
हटाएँ|हटाएँ: |फ़ाइल चुनें या यहाँ छोड़ें|फ़ाइल जोड़ी जा रही है|एक पल रुकें: | अभी जोड़ा जा रहा है।|
 → |तय नहीं|दूसरी जगह ले जाएँ: ||ले जाएँ|यहाँ कुछ नहीं है|
कम दिखाएँ| और|आज|पिछला महीना|अगला महीना|, आज|इस महीने कुछ नहीं|दूसरे दिन ले जाने के लिए | दबाए रखें और तीर वाली कुंजी दबाएँ।|
कुछ नहीं|अभी दिखाने को कुछ नहीं|अन्य|चार्ट|
वापस लाएँ|रद्द करें|सहेजें|बदलें: |नया: |बिना सहेजे बंद किया|1 × | × | अब भी इससे जुड़ा है। पहले उसे कहीं और ले जाएँ या हटाएँ।| अब भी इससे जुड़े हैं। पहले उन्हें कहीं और ले जाएँ या हटाएँ।| हटाया गया|
खोजें|खोजें: |सबसे नए पहले|सबसे पुराने पहले|, अ से ह|क्रम से|, सबसे पहले वाला ऊपर|, कम से ज़्यादा|, सबसे बाद वाला ऊपर|, ज़्यादा से कम|नहीं: |
सभी|: सभी|: अब मौजूद नहीं|क्रम|साफ़ करें| / |कुछ नहीं मिला|सभी दिखाएँ: |सभी दिखाएँ|
दृश्य|नाम|बनाने वाले: |दृश्य बदलें|दृश्य सहेजें|सिर्फ़ मैं|सभी लोग: |जो भी ये रिकॉर्ड देख सकता है, वह इस दृश्य का उपयोग कर सकता है।|बाकी सबके लिए यह हट जाएगा।|यह दृश्य और किसी को नहीं दिखता।|किसके लिए|
दृश्य: |सब कुछ|दृश्य|आपके|टीम के|सबके लिए सहेजें|बदलाव सहेजें|नए दृश्य के रूप में सहेजें|खोलें: |
हाँ|नहीं|विवरण देखें|
सूची|इस रूप में दिखाएँ|यहाँ जाएँ: |बिना तारीख:|
शीर्षक|क्रमांकित सूची|लिंक|टीम के साथी का नाम लें|वेब पता चिपकाएँ|जोड़ें|टेक्स्ट शैली|
और जोड़ें|फ़ाइलें चुनें या यहाँ छोड़ें|| जोड़ा गया||: अधिक से अधिक | फ़ाइलें, इसलिए सभी नहीं जोड़ी गईं।|फ़ाइल जोड़ी जा रही है: |
पूरा करें या खाली करें: |।|इस बीच बदला गया|. वहाँ अब खाली है|. सहेजने पर आपका मान लौट आएगा।|: |फिर से शुरू करें|आपका ड्राफ़्ट (|कल, |) वापस आ गया है। इसे केवल आप देखते हैं।|ड्राफ़्ट हटा दिया गया।|ऊपर चिह्नित | फ़ील्ड देखें।|आपके लौटने तक ड्राफ़्ट सुरक्षित रहेगा|
और दिखाएँ: | / |बोर्ड|कैलेंडर|कुल: | खाली|संग्रहित|संग्रहित करें|वापस लाएं|
दोहराया नहीं जाता|हर दिन|सोमवार से शुक्रवार|हर हफ़्ते|हर 2 हफ़्ते|हर महीने|हर 3 महीने|हर साल|आपके अपने समय में|
इससे शुरू करें|खाली|भरता है: |यह क्या भरता है|टेम्पलेट के रूप में सहेजें|टेम्पलेट बदलें|पहले कुछ भरें।|कम से कम एक फ़ील्ड चुनें।|यहाँ रिकॉर्ड जोड़ सकने वाला हर व्यक्ति इससे शुरू कर सकता है।|बाकी लोग फिर इसका उपयोग नहीं कर सकेंगे।|यह टेम्पलेट किसी और को नहीं दिखता।|सहेजा गया। नया रिकॉर्ड इससे शुरू हो सकता है।|
इसमें से कुछ अभी माँगी गई बातों से मेल नहीं खाता। इसे ऐसे ही रहने दे सकते हैं।| पहले: “|”।|
अपने क्रम में|पिन करें|पिन किया हुआ|पिन हटाएं|सबसे ऊपर पिन करें|ऊपर ले जाएं|नीचे ले जाएं|सबसे ऊपर ले जाएं|सबसे नीचे ले जाएं|ले जाने के लिए खींचें या दबाएं| को पिन किया गया| का पिन हटाया गया| को ले जाया गया, |. | में सभी को यही क्रम दिखता है.|
लेबल|कोई भी लेबल|लेबल जोड़ें|लेबल जोड़ें: |लेबल हटाएँ: |दूसरा जोड़ने के लिए एक हटाएँ.|
$1: यह भरना ज़रूरी है।|$1: यह भरना ज़रूरी है।|$1: “$2” पहले से मौजूद है।|$1: कोई संख्या लिखें।|$1: तारीख लिखें।|$1: तारीख और समय लिखें।|$1: ईमेल पता लिखें।|$1: सहेजने के लिए बहुत लंबा है।|आपके खोलने के बाद बदला गया: $1। अपना वाला रखने के लिए फिर से सहेजें।|$1: अब मौजूद नहीं।|इस ऐप में $1 रिकॉर्ड रह सकते हैं ($2)। पहले कुछ हटाएँ।|“$1” नाम का दृश्य पहले से है।|दृश्य को एक नाम दें।|
$1: $2 से $3 तक।|$1: कम से कम $2।|$1: कम से कम $2।|$1: $2 से अधिक।|$1: अधिक से अधिक $2।|$1: अधिक से अधिक $2।|$1: $2 से कम।|$1: बीते समय में नहीं हो सकता।|$1: आने वाले समय में होना चाहिए।|$1: आने वाले समय में नहीं हो सकता।|$1: बीते समय में होना चाहिए।|$1: “$2” से पहले नहीं।|$1: “$2” के बाद।|$1: “$2” के बाद नहीं।|$1: “$2” से पहले।|$1: $2 से $3 वर्ण (अभी: $4)।|$1: कम से कम $2 वर्ण (अभी: $3)।|$1: $2 वर्ण से अधिक (अभी: $3)।|$1: अधिक से अधिक $2 वर्ण (अभी: $3)।|$1: $2 वर्ण से कम (अभी: $3)।|“$1” नाम का टेम्पलेट पहले से है।|टेम्पलेट को नाम दें।|
$2: “$1” विकल्पों में नहीं है।|$1: हाँ या नहीं चुनें।|$1: “$2” मौजूद नहीं है।|
पूरा करने से पहले यह करना बाकी है ($1): $2।`,
  ta: `காற்புள்ளியால் பிரிக்கவும்|பெயரில்லை|இன்னும் எதுவும் இல்லை|ஒன்றைத் தேர்ந்தெடுக்கவும்|எதுவுமில்லை|இப்போது இல்லை| (கட்டாயம்)|தேர்ந்தெடு|எதுவும் தேர்ந்தெடுக்கவில்லை|
நீக்கு|நீக்கு: |கோப்பைத் தேர்ந்தெடுக்கவும் அல்லது இங்கே விடவும்|கோப்பு சேர்க்கப்படுகிறது|சற்றுப் பொறுக்கவும்: | இன்னும் சேர்க்கப்படுகிறது.|
 → |அமைக்கப்படவில்லை|நகர்த்து: ||நகர்த்து|இங்கே எதுவும் இல்லை|
குறைவாகக் காட்டு| மேலும்|இன்று|முந்தைய மாதம்|அடுத்த மாதம்|, இன்று|இந்த மாதம் எதுவும் இல்லை|வேறு நாளுக்கு நகர்த்த | விசையை அழுத்திக்கொண்டு அம்பு விசையை அழுத்தவும்.|
எதுவுமில்லை|காட்ட இன்னும் எதுவும் இல்லை|மற்றவை|வரைபடம்|
செயல்தவிர்|ரத்து செய்|சேமி|திருத்து: |புதியது: |சேமிக்காமல் மூடப்பட்டது|1 × | × | இன்னும் இதைச் சார்ந்துள்ளது. முதலில் அதை நகர்த்தவும் அல்லது நீக்கவும்.| இன்னும் இதைச் சார்ந்துள்ளன. முதலில் அவற்றை நகர்த்தவும் அல்லது நீக்கவும்.| நீக்கப்பட்டது|
தேடு|தேடு: |புதியவை முதலில்|பழையவை முதலில்|, அ முதல் ஹ வரை|வரிசைப்படி|, முன்னதாக உள்ளவை முதலில்|, குறைந்தவை முதலில்|, பின்னதாக உள்ளவை முதலில்|, அதிகமானவை முதலில்|இல்லை: |
அனைத்தும்|: அனைத்தும்|: இப்போது இல்லை|வரிசைப்படுத்து|அழி| / |எதுவும் கிடைக்கவில்லை|அனைத்தையும் காட்டு: |அனைத்தையும் காட்டு|
காட்சி|பெயர்|உருவாக்கியவர்: |காட்சியைத் திருத்து|காட்சியைச் சேமி|நான் மட்டும்|அனைவரும்: |இந்தப் பதிவுகளைப் பார்க்கக்கூடிய அனைவரும் இந்தக் காட்சியைப் பயன்படுத்தலாம்.|மற்ற அனைவருக்கும் இது மறைந்துவிடும்.|இந்தக் காட்சியை வேறு யாரும் பார்க்க முடியாது.|யாருக்கானது|
காட்சி: |எல்லாம்|காட்சிகள்|உங்களுடையவை|குழுவுடையவை|அனைவருக்கும் சேமி|மாற்றங்களைச் சேமி|புதிய காட்சியாகச் சேமி|திற: |
ஆம்|இல்லை|விவரங்களைக் காண்|
பட்டியல்|காட்டும் விதம்|செல்: |தேதி இல்லாதவை:|
தலைப்பு|எண்ணிட்ட பட்டியல்|இணைப்பு|குழு உறுப்பினரைக் குறிப்பிடு|வலை முகவரியை ஒட்டவும்|சேர்|உரை நடை|
மேலும் சேர்|கோப்புகளைத் தேர்ந்தெடுக்கவும் அல்லது இங்கே விடவும்|| சேர்க்கப்பட்டது||: அதிகபட்சம் | கோப்புகள், எனவே எல்லாம் சேர்க்கப்படவில்லை.|கோப்பு சேர்க்கப்படுகிறது: |
முழுமையாக நிரப்பவும் அல்லது அழிக்கவும்: |.|இதற்கிடையில் மாற்றப்பட்டது|. அங்கே இப்போது காலியாக உள்ளது|. சேமித்தால் உங்கள் மதிப்பு திரும்பும்.|: |மீண்டும் தொடங்கு|உங்கள் வரைவு (|நேற்று, |) திரும்ப வந்துள்ளது. நீங்கள் மட்டுமே காண்பீர்கள்.|வரைவு நீக்கப்பட்டது.|மேலே குறிக்கப்பட்ட | புலங்களைப் பார்க்கவும்.|நீங்கள் திரும்பும் வரை வரைவு இருக்கும்|
மேலும் காட்டு: | / |பலகை|நாட்காட்டி|மொத்தம்: | காலி|காப்பகத்தில்|காப்பகப்படுத்து|மீண்டும் கொண்டுவா|
மீண்டும் வராது|தினமும்|திங்கள் முதல் வெள்ளி வரை|வாரந்தோறும்|2 வாரங்களுக்கு ஒருமுறை|மாதந்தோறும்|3 மாதங்களுக்கு ஒருமுறை|ஆண்டுதோறும்|உங்கள் நேரப்படி|
இதிலிருந்து தொடங்கு|வெற்று|நிரப்புவது: |இது நிரப்புபவை|வார்ப்புருவாகச் சேமி|வார்ப்புருவைத் திருத்து|முதலில் எதையாவது நிரப்பவும்.|குறைந்தது ஒரு புலத்தைத் தேர்ந்தெடுக்கவும்.|இங்கே பதிவுகளைச் சேர்க்கக்கூடிய அனைவரும் இதிலிருந்து தொடங்கலாம்.|மற்றவர்கள் இனி இதைப் பயன்படுத்த முடியாது.|இந்த வார்ப்புருவை வேறு யாரும் பார்க்க முடியாது.|சேமிக்கப்பட்டது. புதிய பதிவை இதிலிருந்து தொடங்கலாம்.|
இதில் சில இப்போது கேட்கப்படுவதற்குப் பொருந்தவில்லை. இப்படியே இருக்கலாம்.| முன்பு: “|”.|
கைமுறை வரிசை|பின் செய்|பின் செய்யப்பட்டது|பின்னை நீக்கு|மேலே பின் செய்|மேலே நகர்த்து|கீழே நகர்த்து|முதலிடத்திற்கு நகர்த்து|கடைசிக்கு நகர்த்து|நகர்த்த இழுக்கவும் அல்லது அழுத்தவும்| பின் செய்யப்பட்டது| பின் நீக்கப்பட்டது| நகர்த்தப்பட்டது, |. | இல் உள்ள அனைவரும் இந்த வரிசையைப் பார்க்கிறார்கள்.|
லேபிள்கள்|எந்த லேபிளும்|லேபிளைச் சேர்|லேபிளைச் சேர்: |லேபிளை நீக்கு: |இன்னொன்றைச் சேர்க்க ஒன்றை நீக்கவும்.|
$1: இதை நிரப்பவும்.|$1: இதை நிரப்பவும்.|$1: “$2” ஏற்கனவே உள்ளது.|$1: ஓர் எண்ணை உள்ளிடவும்.|$1: தேதியை உள்ளிடவும்.|$1: தேதியையும் நேரத்தையும் உள்ளிடவும்.|$1: மின்னஞ்சல் முகவரியை உள்ளிடவும்.|$1: சேமிக்க முடியாத அளவு நீளமாக உள்ளது.|நீங்கள் திறந்த பிறகு மாறியவை: $1. உங்களுடையதைப் பயன்படுத்த மீண்டும் சேமிக்கவும்.|$1: இப்போது இல்லை.|இந்தச் செயலியில் $1 பதிவுகள் வரை இருக்கலாம் ($2). முதலில் சிலவற்றை நீக்கவும்.|“$1” என்ற காட்சி ஏற்கனவே உள்ளது.|காட்சிக்கு ஒரு பெயர் கொடுக்கவும்.|
$1: $2 முதல் $3 வரை.|$1: குறைந்தது $2.|$1: குறைந்தது $2.|$1: $2-ஐ விட அதிகம்.|$1: அதிகபட்சம் $2.|$1: அதிகபட்சம் $2.|$1: $2-ஐ விடக் குறைவு.|$1: கடந்த காலமாக இருக்கக்கூடாது.|$1: எதிர்காலமாக இருக்க வேண்டும்.|$1: எதிர்காலமாக இருக்கக்கூடாது.|$1: கடந்த காலமாக இருக்க வேண்டும்.|$1: “$2”-க்கு முன் இருக்கக்கூடாது.|$1: “$2”-க்குப் பின் இருக்க வேண்டும்.|$1: “$2”-க்குப் பின் இருக்கக்கூடாது.|$1: “$2”-க்கு முன் இருக்க வேண்டும்.|$1: $2 முதல் $3 எழுத்துகள் (இப்போது: $4).|$1: குறைந்தது $2 எழுத்துகள் (இப்போது: $3).|$1: $2 எழுத்துகளுக்கு மேல் (இப்போது: $3).|$1: அதிகபட்சம் $2 எழுத்துகள் (இப்போது: $3).|$1: $2 எழுத்துகளுக்குக் குறைவு (இப்போது: $3).|“$1” என்ற வார்ப்புரு ஏற்கனவே உள்ளது.|வார்ப்புருவுக்குப் பெயரிடவும்.|
$2: “$1” தேர்வுகளில் இல்லை.|$1: ஆம் அல்லது இல்லை எனத் தேர்ந்தெடுக்கவும்.|$1: “$2” இல்லை.|
முடிப்பதற்கு முன் செய்ய வேண்டியவை ($1): $2.`,
  te: `కామాలతో వేరు చేయండి|పేరు లేదు|ఇంకా ఏమీ లేవు|ఒకటి ఎంచుకోండి|ఏదీ కాదు|ఇప్పుడు లేదు| (తప్పనిసరి)|ఎంచుకోండి|ఏదీ ఎంచుకోలేదు|
తీసివేయి|తీసివేయి: |ఫైల్‌ను ఎంచుకోండి లేదా ఇక్కడ వదలండి|ఫైల్ జోడించబడుతోంది|ఒక్క క్షణం: | ఇంకా జోడించబడుతోంది.|
 → |సెట్ చేయలేదు|తరలించు: ||తరలించు|ఇక్కడ ఏమీ లేదు|
తక్కువ చూపు| మరిన్ని|ఈ రోజు|మునుపటి నెల|తదుపరి నెల|, ఈ రోజు|ఈ నెలలో ఏమీ లేదు|మరో రోజుకు తరలించడానికి | నొక్కి ఉంచి బాణం కీని నొక్కండి.|
ఏమీ లేదు|చూపించడానికి ఇంకా ఏమీ లేదు|ఇతరాలు|చార్ట్|
చర్యరద్దు|రద్దు చేయి|సేవ్ చేయి|సవరించు: |కొత్తది: |సేవ్ చేయకుండా మూసివేయబడింది|1 × | × | ఇంకా దీనికి చెందింది. ముందు దాన్ని తరలించండి లేదా తీసివేయండి.| ఇంకా దీనికి చెందినవి. ముందు వాటిని తరలించండి లేదా తీసివేయండి.| తీసివేయబడింది|
వెతుకు|వెతుకు: |కొత్తవి ముందు|పాతవి ముందు|, అ నుండి హ వరకు|వరుసగా|, ముందువి మొదట|, తక్కువవి మొదట|, తర్వాతవి మొదట|, ఎక్కువవి మొదట|కాదు: |
అన్నీ|: అన్నీ|: ఇప్పుడు లేదు|క్రమం|క్లియర్ చేయి| / |ఏదీ సరిపోలలేదు|అన్నీ చూపించు: |అన్నీ చూపించు|
వీక్షణ|పేరు|రూపొందించినవారు: |వీక్షణను సవరించు|వీక్షణను సేవ్ చేయి|నేను మాత్రమే|అందరూ: |ఈ రికార్డులను చూడగలిగే అందరూ ఈ వీక్షణను ఉపయోగించవచ్చు.|మిగతా అందరికీ ఇది కనిపించదు.|ఈ వీక్షణ మరెవరికీ కనిపించదు.|ఎవరి కోసం|
వీక్షణ: |అంతా|వీక్షణలు|మీవి|బృందానివి|అందరికీ సేవ్ చేయి|మార్పులను సేవ్ చేయి|కొత్త వీక్షణగా సేవ్ చేయి|తెరువు: |
అవును|కాదు|వివరాలు చూడండి|
జాబితా|చూపే విధానం|వెళ్ళు: |తేదీ లేనివి:|
శీర్షిక|సంఖ్యల జాబితా|లింక్|జట్టు సభ్యుని పేరు చేర్చు|వెబ్ చిరునామాను అతికించండి|జోడించు|వచన శైలి|
మరిన్ని జోడించండి|ఫైల్‌లను ఎంచుకోండి లేదా ఇక్కడ వదలండి|| జోడించబడింది||: గరిష్ఠంగా | ఫైల్‌లు, కాబట్టి అన్నీ జోడించబడలేదు.|ఫైల్ జోడించబడుతోంది: |
పూర్తి చేయండి లేదా ఖాళీ చేయండి: |.|ఈలోగా మారింది|. అక్కడ ఇప్పుడు ఖాళీగా ఉంది|. సేవ్ చేస్తే మీ విలువ తిరిగి వస్తుంది.|: |మళ్ళీ మొదలుపెట్టండి|మీ డ్రాఫ్ట్ (|నిన్న, |) తిరిగి వచ్చింది. దీన్ని మీరు మాత్రమే చూస్తారు.|డ్రాఫ్ట్ తొలగించబడింది.|పైన గుర్తించిన | ఫీల్డ్‌లను చూడండి.|మీరు తిరిగి వచ్చే వరకు డ్రాఫ్ట్ ఉంటుంది|
మరిన్ని చూపించు: | / |బోర్డు|క్యాలెండర్|మొత్తం: | ఖాళీ|ఆర్కైవ్‌లో|ఆర్కైవ్ చేయండి|తిరిగి తీసుకురండి|
పునరావృతం కాదు|ప్రతి రోజు|సోమవారం నుండి శుక్రవారం వరకు|ప్రతి వారం|2 వారాలకు ఒకసారి|ప్రతి నెల|3 నెలలకు ఒకసారి|ప్రతి సంవత్సరం|మీ సమయం ప్రకారం|
దీనితో ప్రారంభించు|ఖాళీ|నింపేవి: |ఇది నింపేవి|టెంప్లేట్‌గా సేవ్ చేయి|టెంప్లేట్‌ను సవరించు|ముందు ఏదైనా నింపండి.|కనీసం ఒక ఫీల్డ్‌ను ఎంచుకోండి.|ఇక్కడ రికార్డులు జోడించగల వారందరూ దీనితో ప్రారంభించవచ్చు.|ఇతరులు ఇకపై దీన్ని ఉపయోగించలేరు.|ఈ టెంప్లేట్‌ను మరెవరూ చూడలేరు.|సేవ్ అయింది. కొత్త రికార్డును దీనితో ప్రారంభించవచ్చు.|
ఇందులో కొన్ని ఇప్పుడు అడిగేదానికి సరిపోవడం లేదు. ఇలాగే ఉంచవచ్చు.| ఇంతకుముందు: “|”.|
చేతితో అమర్చిన క్రమం|పిన్ చేయండి|పిన్ చేయబడింది|పిన్ తీసివేయండి|పైన పిన్ చేయండి|పైకి తరలించండి|కిందికి తరలించండి|మొదటికి తరలించండి|చివరికి తరలించండి|తరలించడానికి లాగండి లేదా నొక్కండి| పిన్ చేయబడింది| పిన్ తీసివేయబడింది| తరలించబడింది, |. | లోని అందరికీ ఈ క్రమం కనిపిస్తుంది.|
లేబుళ్లు|ఏదైనా లేబుల్|లేబుల్ జోడించండి|లేబుల్ జోడించండి: |లేబుల్ తీసివేయండి: |మరొకటి జోడించడానికి ఒకటి తీసివేయండి.|
$1: దీన్ని పూరించండి.|$1: దీన్ని పూరించండి.|$1: “$2” ఇప్పటికే ఉంది.|$1: ఒక సంఖ్యను నమోదు చేయండి.|$1: తేదీని నమోదు చేయండి.|$1: తేదీ, సమయాన్ని నమోదు చేయండి.|$1: ఇమెయిల్ చిరునామాను నమోదు చేయండి.|$1: సేవ్ చేయడానికి చాలా పొడవుగా ఉంది.|మీరు తెరిచినప్పటి నుండి మారినవి: $1. మీది ఉపయోగించడానికి మళ్లీ సేవ్ చేయండి.|$1: ఇప్పుడు లేదు.|ఈ యాప్‌లో $1 రికార్డులు ఉండవచ్చు ($2). ముందు కొన్నింటిని తీసివేయండి.|“$1” అనే వీక్షణ ఇప్పటికే ఉంది.|వీక్షణకు ఒక పేరు ఇవ్వండి.|
$1: $2 నుండి $3 వరకు.|$1: కనీసం $2.|$1: కనీసం $2.|$1: $2 కంటే ఎక్కువ.|$1: గరిష్ఠంగా $2.|$1: గరిష్ఠంగా $2.|$1: $2 కంటే తక్కువ.|$1: గతంలో ఉండకూడదు.|$1: భవిష్యత్తులో ఉండాలి.|$1: భవిష్యత్తులో ఉండకూడదు.|$1: గతంలో ఉండాలి.|$1: “$2” కంటే ముందు ఉండకూడదు.|$1: “$2” తర్వాత ఉండాలి.|$1: “$2” తర్వాత ఉండకూడదు.|$1: “$2” కంటే ముందు ఉండాలి.|$1: $2 నుండి $3 అక్షరాలు (ఇప్పుడు: $4).|$1: కనీసం $2 అక్షరాలు (ఇప్పుడు: $3).|$1: $2 అక్షరాల కంటే ఎక్కువ (ఇప్పుడు: $3).|$1: గరిష్ఠంగా $2 అక్షరాలు (ఇప్పుడు: $3).|$1: $2 అక్షరాల కంటే తక్కువ (ఇప్పుడు: $3).|“$1” అనే టెంప్లేట్ ఇప్పటికే ఉంది.|టెంప్లేట్‌కు పేరు ఇవ్వండి.|
$2: “$1” ఎంపికలలో లేదు.|$1: అవును లేదా కాదు ఎంచుకోండి.|$1: “$2” లేదు.|
పూర్తి చేయడానికి ముందు చేయాల్సినవి ($1): $2.`,
  ar: `افصل بينها بفواصل|بلا عنوان|لا شيء بعد|اختر واحدًا|لا شيء|لم يعد موجودًا| (مطلوب)|اختر|لم يتم الاختيار|
إزالة|إزالة: |اختر ملفًا أو أفلته هنا|تجري إضافة الملف|لحظة من فضلك: | ما زال قيد الإضافة.|
 ← |غير محدد|نقل: ||نقل|لا شيء هنا|
عرض أقل| أخرى|اليوم|الشهر السابق|الشهر التالي|، اليوم|لا شيء هذا الشهر|اضغط مطولًا على | ثم على أحد الأسهم للنقل إلى يوم آخر.|
لا شيء|لا شيء لعرضه بعد|أخرى|مخطط|
تراجع|إلغاء|حفظ|تعديل: |جديد: |أُغلق دون حفظ|1 × | × | ما زال مرتبطًا بهذا. انقله أو أزله أولًا.| ما زالت مرتبطة بهذا. انقلها أو أزلها أولًا.|: تمت الإزالة|
بحث|بحث: |الأحدث أولًا|الأقدم أولًا|، من أ إلى ي|بالترتيب|، الأقرب أولًا|، من الأقل|، الأبعد أولًا|، من الأعلى|ليس: |
الكل|: الكل|: لم يعد موجودًا|ترتيب|مسح| من |لا نتائج|عرض الكل: |عرض الكل|
طريقة العرض|الاسم|أنشأها: |تعديل طريقة العرض|حفظ طريقة العرض|أنا فقط|الجميع في |يمكن لكل من يرى هذه السجلات استخدام طريقة العرض هذه.|ستختفي لدى الآخرين.|لا يرى أحد غيرك طريقة العرض هذه.|لمن هي|
طريقة العرض: |كل شيء|طرق العرض|الخاصة بك|الخاصة بالفريق|حفظ للجميع|حفظ التغييرات|حفظ كطريقة عرض جديدة|فتح: |
نعم|لا|عرض التفاصيل|
قائمة|العرض كـ|الانتقال إلى |بلا تاريخ:|
عنوان|قائمة مرقمة|رابط|الإشارة إلى زميل|الصق عنوان ويب|إضافة|نمط النص|
إضافة المزيد|اختر ملفات أو أفلتها هنا||: تمت الإضافة||: الحد الأقصى للملفات هو |، لذلك لم تُضف كلها.|جارٍ إضافة الملف |
أكمل أو امسح: |.|تغيّر في هذه الأثناء|. إنه فارغ هناك الآن|. الحفظ يعيد قيمتك.| إلى |البدء من جديد|عادت مسودتك (|أمس، |). أنت وحدك تراها.|حُذفت المسودة.|راجع الحقول المحددة أعلاه: |.|ستبقى مسودتك محفوظة حتى تعود|
عرض المزيد: | من |لوحة|التقويم|المجموع: | بلا قيمة|في الأرشيف|أرشفة|إعادة من الأرشيف|
لا يتكرر|كل يوم|كل يوم عمل|كل أسبوع|كل أسبوعين|كل شهر|كل 3 أشهر|كل سنة|بتوقيتك|
ابدأ من|فارغ|يملأ: |ما الذي يملؤه|حفظ كقالب|تعديل القالب|املأ شيئًا أولًا.|حدّد حقلًا واحدًا على الأقل.|كل من يمكنه إضافة سجلات هنا يمكنه البدء منه.|لن يتمكن الآخرون من استخدامه بعد ذلك.|لا يرى هذا القالب أحد غيرك.|تم الحفظ. يمكن بدء سجل جديد منه.|
بعض ما هنا لا يطابق المطلوب الآن. يمكن أن يبقى كما هو.| سابقًا: “|”.|
ترتيب يدوي|تثبيت|مثبّت|إلغاء التثبيت|تثبيت في الأعلى|نقل لأعلى|نقل لأسفل|نقل إلى البداية|نقل إلى النهاية|اسحب للنقل أو اضغط|: تم التثبيت|: أُلغي التثبيت|: تم النقل، |. كل من في | يرى هذا الترتيب.|
التسميات|أي تسمية|إضافة تسمية|إضافة التسمية |إزالة التسمية |أزل واحدة لإضافة أخرى.|
$1: يجب ملؤه.|$1: يجب ملؤه.|$1: «$2» موجود بالفعل.|$1: أدخل رقمًا.|$1: أدخل تاريخًا.|$1: أدخل التاريخ والوقت.|$1: أدخل عنوان بريد إلكتروني.|$1: أطول من أن يُحفظ.|تغيّر منذ أن فتحته: $1. احفظ مرة أخرى لاستخدام نسختك.|$1: لم يعد موجودًا.|يتسع هذا التطبيق إلى $1 ($2). أزل بعضها أولًا.|توجد طريقة عرض باسم «$1» بالفعل.|أعطِ طريقة العرض اسمًا.|
$1: من $2 إلى $3.|$1: $2 على الأقل.|$1: $2 على الأقل.|$1: أكثر من $2.|$1: $2 على الأكثر.|$1: $2 على الأكثر.|$1: أقل من $2.|$1: لا يمكن أن يكون في الماضي.|$1: يجب أن يكون في المستقبل.|$1: لا يمكن أن يكون في المستقبل.|$1: يجب أن يكون في الماضي.|$1: ليس قبل «$2».|$1: بعد «$2».|$1: ليس بعد «$2».|$1: قبل «$2».|$1: من $2 إلى $3 حرفًا (الآن: $4).|$1: $2 حرفًا على الأقل (الآن: $3).|$1: أكثر من $2 حرفًا (الآن: $3).|$1: $2 حرفًا على الأكثر (الآن: $3).|$1: أقل من $2 حرفًا (الآن: $3).|يوجد قالب باسم «$1» بالفعل.|أعطِ القالب اسمًا.|
$2: “$1” ليس ضمن الخيارات.|$1: اختر نعم أو لا.|$1: “$2” غير موجود.|
المتبقي قبل الإنهاء ($1): $2.`,
  ja: `カンマで区切ってください|無題|まだありません|選んでください|なし|もうありません|（必須）|選ぶ|未選択|
削除|削除：|ファイルを選ぶか、ここにドロップ|ファイルを追加しています|少しお待ちください：|を追加しています。|
 → |未設定|移動：||移動|ここには何もありません|
表示を減らす| 件をさらに表示|今日|前の月|次の月|、今日|今月は何もありません|別の日に移すには、| を押しながら矢印キーを押します。|
なし|まだ表示するものがありません|その他|グラフ|
元に戻す|キャンセル|保存|編集：|新規：|保存せずに閉じました|1 件： | 件： | がまだこれを使っています。先に移動するか削除してください。| がまだこれを使っています。先に移動するか削除してください。| を削除しました|
検索|検索：|新しい順|古い順|：五十音順|並び順|：早い順|：小さい順|：遅い順|：大きい順|以外：|
すべて|：すべて|：もうありません|並べ替え|クリア| / |見つかりませんでした|すべて表示：|すべて表示|
表示|名前|作成者：|表示を編集|表示を保存|自分だけ|全員：|この記録を見られる人は誰でもこの表示を使えます。|ほかの人からは見えなくなります。|この表示はほかの人には見えません。|対象|
表示：|すべて|保存した表示|自分の|チームの|全員に保存|変更を保存|新しい表示として保存|開く：|
はい|いいえ|詳細を見る|
リスト|表示形式|移動：|日付なし：|
見出し|番号付きリスト|リンク|メンバーの名前を入れる|Webアドレスを貼り付け|追加|文字のスタイル|
さらに追加|ファイルを選ぶか、ここにドロップ||を追加しました||：最大|件のため、すべては追加されませんでした。|ファイルを追加中：|
最後まで入力するか、消してください：|。|その間に変更されました|。現在は空です|。保存するとあなたの内容に戻ります。|：|最初からやり直す|下書き（|昨日 |）を復元しました。あなただけに表示されます。|下書きを削除しました。|上の印の付いた |件の項目を確認してください。|下書きは戻ってくるまで残ります|
さらに表示: | / |ボード|カレンダー|合計: |件は未入力|アーカイブ済み|アーカイブ|元の一覧に戻す|
繰り返さない|毎日|平日|毎週|2 週間ごと|毎月|3 か月ごと|毎年|自分の時刻で表示|
ひな形|空白|入力される項目：|入力する内容|ひな形として保存|ひな形を編集|先に何か入力してください。|1 つ以上の項目を選んでください。|ここに追加できる人は全員、このひな形から始められます。|ほかの人は使えなくなります。|このひな形はほかの人には見えません。|保存しました。新しく追加するときに使えます。|
現在の入力条件に合わない項目があります。このままでもかまいません。| 以前の値:「|」|
手動の順序|ピン留め|ピン留め済み|ピン留めを外す|一番上にピン留め|上へ移動|下へ移動|先頭へ移動|末尾へ移動|ドラッグで移動、または押す|をピン留めしました|のピン留めを外しました|を移動しました、|。| の全員にこの順序で表示されます。|
ラベル|すべてのラベル|ラベルを追加|ラベルを追加: |ラベルを外す: |別のラベルを追加するには、1つ外してください。|
$1：入力してください。|$1：入力してください。|$1：「$2」はすでにあります。|$1：数字を入力してください。|$1：日付を入力してください。|$1：日付と時刻を入力してください。|$1：メールアドレスを入力してください。|$1：長すぎて保存できません。|開いたあとに変更されました：$1。自分の内容にするには、もう一度保存してください。|$1：もうありません。|このアプリに入るのは $1 件までです（$2）。先にいくつか削除してください。|「$1」という表示はすでにあります。|表示に名前を付けてください。|
$1：$2～$3。|$1：$2以上。|$1：$2以上。|$1：$2より大きい値。|$1：$2以下。|$1：$2以下。|$1：$2未満。|$1：過去にはできません。|$1：未来にしてください。|$1：未来にはできません。|$1：過去にしてください。|$1：「$2」より前にはできません。|$1：「$2」より後にしてください。|$1：「$2」より後にはできません。|$1：「$2」より前にしてください。|$1：$2～$3文字 (現在: $4)。|$1：$2文字以上 (現在: $3)。|$1：$2文字より多く (現在: $3)。|$1：$2文字以下 (現在: $3)。|$1：$2文字未満 (現在: $3)。|「$1」というひな形はすでにあります。|ひな形に名前を付けてください。|
$2:「$1」は選択肢にありません。|$1:「はい」か「いいえ」を選んでください。|$1:「$2」はありません。|
完了する前にすることが残っています（$1）：$2。`,
  ko: `쉼표로 구분하세요|제목 없음|아직 없음|하나를 선택하세요|없음|더 이상 없음| (필수)|선택|선택 안 됨|
삭제|삭제: |파일을 선택하거나 여기에 놓으세요|파일을 추가하는 중|잠시만요: | 추가 중입니다.|
 → |설정 안 됨|이동: ||이동|여기에 아무것도 없습니다|
간단히 보기|개 더 보기|오늘|이전 달|다음 달|, 오늘|이번 달에는 없습니다|다른 날로 옮기려면 | 키를 누른 채 화살표 키를 누르세요.|
없음|아직 표시할 내용이 없습니다|기타|차트|
실행 취소|취소|저장|수정: |추가: |저장하지 않고 닫았습니다|1개: |개: | 항목이 아직 여기에 연결되어 있습니다. 먼저 옮기거나 삭제하세요.| 항목이 아직 여기에 연결되어 있습니다. 먼저 옮기거나 삭제하세요.| 삭제됨|
검색|검색: |최신순|오래된순|, 가나다순|순서대로|, 빠른 날짜순|, 낮은 순|, 늦은 날짜순|, 높은 순|아님: |
전체|: 전체|: 더 이상 없음|정렬|지우기| / |결과 없음|모두 보기: |모두 보기|
보기|이름|만든 사람: |보기 수정|보기 저장|나만|모두: |이 기록을 볼 수 있는 사람은 누구나 이 보기를 쓸 수 있습니다.|다른 사람에게는 사라집니다.|다른 사람은 이 보기를 볼 수 없습니다.|대상|
보기: |전체|보기|내 보기|팀 보기|모두에게 저장|변경 사항 저장|새 보기로 저장|열기: |
예|아니요|자세히 보기|
목록|보기 방식|이동: |날짜 없음:|
제목|번호 목록|링크|팀원 언급|웹 주소 붙여넣기|추가|텍스트 스타일|
더 추가|파일을 선택하거나 여기에 놓으세요|| 추가됨||: 최대 |개까지여서 모두 추가되지는 않았습니다.|파일 추가 중: |
끝까지 입력하거나 지우세요: |.|그사이 변경됨|. 지금은 비어 있음|. 저장하면 내 값으로 돌아갑니다.|: |처음부터 다시|초안(|어제 |)을 다시 불러왔습니다. 나만 볼 수 있습니다.|초안을 삭제했습니다.|위에 표시된 |개 항목을 확인하세요.|돌아올 때까지 초안이 보관됩니다|
더 보기: | / |보드|캘린더|합계: |개 비어 있음|보관됨|보관|다시 가져오기|
반복 안 함|매일|평일마다|매주|2주마다|매월|3개월마다|매년|내 시간대 기준|
시작 템플릿|빈 양식|채워지는 항목: |채울 내용|템플릿으로 저장|템플릿 수정|먼저 내용을 입력하세요.|항목을 하나 이상 선택하세요.|여기에 추가할 수 있는 모든 사람이 이 템플릿으로 시작할 수 있습니다.|다른 사람은 더 이상 사용할 수 없습니다.|이 템플릿은 다른 사람에게 보이지 않습니다.|저장했습니다. 새로 추가할 때 사용할 수 있습니다.|
지금 요구하는 조건에 맞지 않는 항목이 있습니다. 그대로 두어도 됩니다.| 이전 값: “|”.|
직접 정한 순서|고정|고정됨|고정 해제|맨 위에 고정|위로 이동|아래로 이동|맨 위로 이동|맨 아래로 이동|끌어서 옮기거나 누르세요|: 고정함|: 고정 해제함|: 옮김, |. | 의 모든 사람이 이 순서로 봅니다.|
라벨|모든 라벨|라벨 추가|라벨 추가: |라벨 떼기: |다른 라벨을 추가하려면 하나를 떼세요.|
$1: 입력하세요.|$1: 입력하세요.|$1: “$2”은(는) 이미 있습니다.|$1: 숫자를 입력하세요.|$1: 날짜를 입력하세요.|$1: 날짜와 시간을 입력하세요.|$1: 이메일 주소를 입력하세요.|$1: 너무 길어서 저장할 수 없습니다.|연 뒤에 변경됨: $1. 내 내용으로 바꾸려면 다시 저장하세요.|$1: 더 이상 없습니다.|이 앱에는 $1개까지 저장할 수 있습니다($2). 먼저 몇 개를 삭제하세요.|“$1”(이)라는 보기가 이미 있습니다.|보기 이름을 입력하세요.|
$1: $2~$3.|$1: $2 이상.|$1: $2 이상.|$1: $2 초과.|$1: $2 이하.|$1: $2 이하.|$1: $2 미만.|$1: 과거일 수 없습니다.|$1: 미래여야 합니다.|$1: 미래일 수 없습니다.|$1: 과거여야 합니다.|$1: ‘$2’보다 앞설 수 없습니다.|$1: ‘$2’ 이후여야 합니다.|$1: ‘$2’보다 늦을 수 없습니다.|$1: ‘$2’ 이전이어야 합니다.|$1: $2~$3자 (현재: $4).|$1: $2자 이상 (현재: $3).|$1: $2자 초과 (현재: $3).|$1: $2자 이하 (현재: $3).|$1: $2자 미만 (현재: $3).|“$1” 템플릿이 이미 있습니다.|템플릿 이름을 입력하세요.|
$2: “$1”은(는) 선택할 수 있는 항목이 아닙니다.|$1: 예 또는 아니요를 선택하세요.|$1: “$2”이(가) 없습니다.|
완료하기 전에 할 일이 남았습니다($1): $2.`,
  zh: `用逗号分隔|未命名|还没有|请选择|无|已不存在|（必填）|选择|未选择|
移除|移除：|选择文件或拖到这里|正在添加文件|请稍等：|还在添加。|
 → |未设置|移动：||移动|这里还没有内容|
收起| 项更多|今天|上个月|下个月|，今天|这个月没有内容|按住 | 再按方向键，可移到另一天。|
无|还没有可显示的内容|其他|图表|
撤销|取消|保存|编辑：|新建：|已关闭，未保存|1 条： | 条： | 仍与此项关联。请先移动或移除。| 仍与此项关联。请先移动或移除。| 已移除|
搜索|搜索：|最新在前|最早在前|，按拼音排序|按顺序|，最早在前|，从低到高|，最晚在前|，从高到低|非：|
全部|：全部|：已不存在|排序|清除| / |没有匹配项|全部显示：|全部显示|
视图|名称|创建者：|编辑视图|保存视图|仅自己|所有人：|能看到这些记录的人都可以使用此视图。|其他人将不再看到它。|其他人看不到此视图。|适用对象|
视图：|全部|视图|我的|团队的|为所有人保存|保存更改|另存为新视图|打开：|
是|否|查看详情|
列表|显示方式|前往：|无日期：|
标题|编号列表|链接|提及同事|粘贴网址|添加|文字样式|
继续添加|选择文件或拖到这里|| 已添加||：最多 | 个文件，因此未全部添加。|正在添加文件：|
请填写完整或清空：|。|期间已被更改|。那里现在为空|。保存后将恢复为你的内容。|：|重新开始|你的草稿（|昨天 |）已恢复。只有你能看到。|草稿已删除。|请查看上方标出的 | 个字段。|草稿会保留到你回来|
显示更多：| / |看板|日历|合计：|条未填|已归档|归档|移回列表|
不重复|每天|每个工作日|每周|每 2 周|每月|每 3 个月|每年|按您所在地的时间|
从模板开始|空白|将填入：|填入的内容|存为模板|编辑模板|请先填写一些内容。|请至少勾选一个字段。|能在此添加记录的人都可以使用它。|其他人将无法再使用它。|其他人看不到此模板。|已保存。新建记录时可以使用它。|
部分内容不符合现在的要求，可以保持原样。|原来的内容：“|”。|
手动排序|置顶|已置顶|取消置顶|置顶显示|上移|下移|移到最前|移到最后|拖动可移动，或按下| 已置顶| 已取消置顶| 已移动，|。| 中的所有人都会看到此顺序。|
标签|任意标签|添加标签|添加标签：|移除标签：|请先移除一个，再添加其他标签。|
$1：请填写。|$1：请填写。|$1：“$2”已存在。|$1：请输入数字。|$1：请输入日期。|$1：请输入日期和时间。|$1：请输入电子邮箱地址。|$1：太长，无法保存。|打开后已有更改：$1。再次保存即可使用你的内容。|$1：已不存在。|此应用最多可保存 $1 条（$2）。请先移除一些。|已有名为“$1”的视图。|请为视图命名。|
$1：$2 到 $3。|$1：至少 $2。|$1：至少 $2。|$1：大于 $2。|$1：最多 $2。|$1：最多 $2。|$1：小于 $2。|$1：不能是过去的时间。|$1：必须是将来的时间。|$1：不能是将来的时间。|$1：必须是过去的时间。|$1：不能早于“$2”。|$1：必须晚于“$2”。|$1：不能晚于“$2”。|$1：必须早于“$2”。|$1：$2 到 $3个字 (现在: $4)。|$1：至少 $2个字 (现在: $3)。|$1：大于 $2个字 (现在: $3)。|$1：最多 $2个字 (现在: $3)。|$1：小于 $2个字 (现在: $3)。|已有名为“$1”的模板。|请为模板命名。|
$2：“$1”不在可选项中。|$1：请选择是或否。|$1：“$2”不存在。|
完成之前还需要做（$1）：$2。`,
};
/** Whether Mini's own words are there in the language `code` (`de`). */
export const hasWords = (code: string): boolean => Object.hasOwn(SAID, code);
export const WORD_LANGUAGES: readonly string[] = Object.keys(SAID);

const lists = new Map<string, { words: ReadonlyMap<string, string>; errors: ReadonlyArray<readonly [string, string]> }>();
/** The words of one language: each English text of the blocks with its own, and what a table says when it cannot keep something. */
export function wordsOf(code: string): { words: ReadonlyMap<string, string>; errors: ReadonlyArray<readonly [string, string]> } | null {
  const had = lists.get(code);
  if (had) return had;
  if (!hasWords(code)) return null;
  const said = (SAID[code] ?? "").split(/\|\n?/), n = KIT_WORDS.length;
  const made = { words: new Map(KIT_WORDS.map((w, i) => [w, said[i] ?? w])), errors: KIT_ERRORS.map((e, i) => [e, said[n + i] ?? ""] as const).filter((e) => e[1]) };
  lists.set(code, made);
  return made;
}

const escaped = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const quoted = new RegExp(`"(?:${[...KIT_WORDS].sort((a, b) => b.length - a.length).map(escaped).join("|")})"`, "g");
/** The function that says a table's own sentence in the app's language. `$1` in it is the person's word, whatever stands in it. */
const saidSource = (errors: ReadonlyArray<readonly [string, string]>) =>
  `function miniSaid(m) {\nconst t = String(m);\nfor (const [p, w] of ${JSON.stringify(errors)}) { const x = new RegExp(p).exec(t); if (x) return w.replace(/\\$(\\d)/g, (_, n) => x[n]).replace(/^./u, (c) => c.toUpperCase()); }\nreturn t;\n}`;

/** The source of the blocks a page uses with its own words in the language `code`. The same source where the words are not there, or for English. */
export function translate(source: string, code: string): string {
  const list = source ? wordsOf(code) : null;
  if (!list) return source;
  const out = source
    .replace(quoted, (w) => JSON.stringify(list.words.get(w.slice(1, -1)) ?? w.slice(1, -1)))
    .replace(/String\(message\.message \|\| message\)|\b(?:err|e)\.message\b/g, "miniSaid($&)")
    .replace("table.check(asked(), id) }", "Object.fromEntries(Object.entries(table.check(asked(), id)).map(([k, m]) => [k, miniSaid(m)])) }");
  return out.includes("miniSaid(") ? `${out}\n${saidSource(list.errors)}` : out;
}

/** What a page in the language `code` shows where the blocks say `text` in English ("Save", "Edit lead"), or nothing. */
export function saidThere(text: string, code: string): string | undefined {
  const words = wordsOf(code)?.words, want = text.toLowerCase();
  if (!words) return undefined;
  for (const [en, own] of words) if (en.toLowerCase() === want) return own;
  for (const en of ["New ", "Edit ", "Open "]) if (want.startsWith(en.toLowerCase())) return `${words.get(en)}${text.slice(en.length)}`;
  return undefined;
}

/** What a run that tries an app out looks for on its buttons (flows.ts): undo, leave, remove, edit, save and add, in this order. */
export const ACTIONS = ["undo", "cancel", "delete", "edit", "save", "add"] as const;
/** Parts of the words apps say these with, in small letters: `hinzufügen` also finds "Kunde hinzufügen". */
const ACTION_WORDS: Readonly<Record<string, string>> = {
  de: "rückgängig|abbrechen,schließen,zurück|löschen,entfernen|bearbeiten,ändern,umbenennen|speichern,fertig,übernehmen|hinzufügen,neu,erstellen,anlegen,erfassen,eintragen",
  fr: "annuler la,rétablir|annuler,fermer,retour|supprimer,retirer|modifier,renommer|enregistrer,terminé,valider|ajouter,nouveau,nouvelle,créer",
  es: "deshacer|cancelar,cerrar,volver|eliminar,borrar,quitar|editar,modificar,cambiar|guardar,listo,aceptar|añadir,agregar,nuevo,nueva,crear",
  pt: "desfazer|cancelar,fechar,voltar|excluir,eliminar,apagar,remover|editar,alterar|salvar,guardar,pronto,concluir|adicionar,novo,nova,criar",
  it: "ripristina,annulla modifica|annulla,chiudi,indietro|elimina,rimuovi,cancella|modifica,rinomina|salva,fatto,conferma|aggiungi,nuovo,nuova,crea",
  nl: "ongedaan|annuleren,sluiten,terug|verwijderen,wissen|bewerken,wijzigen|opslaan,bewaren,klaar|toevoegen,nieuw,maken",
  sv: "ångra|avbryt,stäng,tillbaka|ta bort,radera|redigera,ändra|spara,klar|lägg till,ny,skapa",
  pl: "cofnij|anuluj,zamknij,wróć|usuń,skasuj|edytuj,zmień|zapisz,gotowe,zatwierdź|dodaj,nowy,nowa,nowe,utwórz",
  tr: "geri al|vazgeç,iptal,kapat|sil,kaldır|düzenle,değiştir|kaydet,tamam|ekle,yeni,oluştur",
  ru: "вернуть,отменить удаление|отмена,отменить,закрыть,назад|удалить,убрать|изменить,редактировать,правка|сохранить,готово|добавить,новый,новая,новое,создать",
  id: "urungkan|batal,tutup,kembali|hapus,buang|edit,ubah|simpan,selesai|tambah,baru,buat",
  vi: "hoàn tác|hủy,huỷ,đóng,quay lại|xóa,xoá,gỡ|sửa,đổi|lưu,xong|thêm,mới,tạo",
  hi: "पूर्ववत,वापस लाएं|रद्द,बंद|हटा,मिटा|संपादित,बदल,संपादन|सहेज,सेव,हो गया|जोड़,नया,नई,बना",
  ta: "செயல்தவிர்,மீட்டெடு|ரத்து,மூடு|நீக்கு,அகற்று|திருத்து,மாற்று|சேமி,முடிந்தது|சேர்,புதிய,உருவாக்கு",
  te: "చర్యరద్దు,తిరిగి తీసుకురా|రద్దు,మూసివే|తొలగించ,తీసివే|సవరించ,మార్చ|సేవ్,భద్రపరచ|జోడించ,కొత్త,సృష్టించ",
  ar: "تراجع|إلغاء,إغلاق,رجوع|حذف,إزالة|تعديل,تحرير|حفظ,تم|إضافة,أضف,جديد,إنشاء",
  ja: "元に戻す|キャンセル,閉じる,戻る|削除|編集,変更|保存,完了|追加,新規,新しい,作成",
  ko: "실행 취소,되돌리기|취소,닫기|삭제,제거|수정,편집,변경|저장,완료|추가,새,만들기",
  zh: "撤销|取消,关闭,返回|删除,移除|编辑,修改|保存,完成|添加,新建,新增,新",
};
/** The words of one language beside the English one each stands for, or none. */
export const actionWords = (code: string): Array<readonly [string, readonly string[]]> =>
  Object.hasOwn(ACTION_WORDS, code)
    // "Today" on today changes nothing, and is no button that fails to work.
    ? [...(ACTION_WORDS[code] ?? "").split("|").map((w, i) => [ACTIONS[i] ?? "", w.split(",")] as const), ["today", [(wordsOf(code)?.words.get("Today") ?? "today").toLowerCase()]]]
    : [];
