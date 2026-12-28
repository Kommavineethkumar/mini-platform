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
Search|Search |Newest first|, A to Z|In order|, soonest first|, lowest first|, latest first|, highest first|Not |
All|: all|: not here any more|Sort|Clear| of |Nothing matches|Show all |Show all|
View|Name|Made by |Edit view|Save view|Only me|Everyone in |Everyone who can see these records can use this view.|It goes away for everyone else.|Nobody else sees this view.|Who it is for|
View: |Everything|Views|Yours|The team's|Save for everyone|Save changes|Save as new view|Open |
Yes|No|See its details|
Add more|Choose files or drop them here|file | added|The | can hold up to | files, so not all of them were added.|Adding file `.split(/\|\n?/);

/** What a table says when it cannot keep something (records.ts, views.ts), as the start of a pattern. `$1` and `$2` are the person's words. */
export const KIT_ERRORS: readonly string[] = [
  "^Give the (.+) of the .+\\.$", "^Write what the (.+) is\\.$", '^There is already an? .+ with the (.+?) "([\\s\\S]*?)"(?:: [\\s\\S]*)?\\.$',
  "^The (.+) must be a number\\.$", "^The (.+) must be a date like .+\\.$", "^The (.+) must be a date and time like .+\\.$", "^The (.+) must be an email address\\.$",
  "^This (.+) is too long to keep\\.$", "^Changed since you opened this: (.+)\\. Save again to use yours instead\\.$", "^This (.+) is not there any more\\.$",
  "^This app can keep (\\d+) (.+)\\. Remove some first\\.$", '^There is a view called "(.+)" already\\.$', "^Give the view a name\\.$",
];

// Each in the order of KIT_WORDS, then KIT_ERRORS.
const SAID: Readonly<Record<string, string>> = {
  de: `Mit Kommas trennen|Ohne Titel|Noch keine|Bitte wählen|Keine Angabe|Nicht mehr vorhanden| (Pflichtfeld)|Auswählen|nichts ausgewählt|
Entfernen|Entfernen: |Datei auswählen oder hierher ziehen|Datei wird hinzugefügt|Einen Moment: | wird noch hinzugefügt.|
 → |Nicht festgelegt|Verschieben: ||Verschieben|Hier ist nichts|
Weniger anzeigen| weitere|Heute|Voriger Monat|Nächster Monat|, heute|Nichts in diesem Monat|Mit | und einer Pfeiltaste auf einen anderen Tag verschieben.|
nichts|Noch nichts zu zeigen|Sonstige|Diagramm|
Rückgängig|Abbrechen|Speichern|Bearbeiten: |Neu: |Ohne Speichern geschlossen|1 Eintrag in | Einträge in | gehört noch hierzu. Bitte zuerst verschieben oder entfernen.| gehören noch hierzu. Bitte zuerst verschieben oder entfernen.| entfernt|
Suchen|Suchen: |Neueste zuerst|, A bis Z|Der Reihe nach|, früheste zuerst|, niedrigste zuerst|, späteste zuerst|, höchste zuerst|Nicht: |
Alle|: alle|: nicht mehr vorhanden|Sortieren|Zurücksetzen| von |Keine Treffer|Alle anzeigen: |Alle anzeigen|
Ansicht|Name|Erstellt von |Ansicht bearbeiten|Ansicht speichern|Nur ich|Alle in |Alle, die diese Einträge sehen, können diese Ansicht nutzen.|Für alle anderen verschwindet sie.|Sonst sieht niemand diese Ansicht.|Für wen sie ist|
Ansicht: |Alles|Ansichten|Eigene|Vom Team|Für alle speichern|Änderungen speichern|Als neue Ansicht speichern|Öffnen: |
Ja|Nein|Details ansehen|
Weitere hinzufügen|Dateien auswählen oder hierher ziehen|| hinzugefügt||: höchstens | Dateien, deshalb wurden nicht alle hinzugefügt.|Datei wird hinzugefügt: |
$1: bitte ausfüllen.|$1: bitte ausfüllen.|$1: „$2“ gibt es schon.|$1: bitte eine Zahl eingeben.|$1: bitte ein Datum eingeben.|$1: bitte Datum und Uhrzeit eingeben.|$1: bitte eine E-Mail-Adresse eingeben.|$1: zu lang zum Speichern.|Seit dem Öffnen geändert: $1. Noch einmal speichern, um stattdessen Ihre Angaben zu nehmen.|$1: nicht mehr vorhanden.|Mehr als $1 passen nicht hinein ($2). Bitte zuerst einige entfernen.|Eine Ansicht namens „$1“ gibt es schon.|Bitte der Ansicht einen Namen geben.`,
  fr: `Séparez par des virgules|Sans titre|Aucun pour le moment|Choisissez|Aucun|N’existe plus| (obligatoire)|Choisir|aucun choix|
Supprimer|Supprimer : |Choisissez un fichier ou déposez-le ici|Ajout du fichier|Un instant : | est en cours d’ajout.|
 → |Non défini|Déplacer : ||Déplacer|Rien ici|
Afficher moins| de plus|Aujourd’hui|Mois précédent|Mois suivant|, aujourd’hui|Rien ce mois-ci|Maintenez | et appuyez sur une flèche pour changer de jour.|
rien|Rien à afficher pour le moment|Autres|Graphique|
Annuler l’action|Annuler|Enregistrer|Modifier : |Nouveau : |Fermé sans enregistrer|1 élément dans | éléments dans | y est encore lié. Déplacez-le ou supprimez-le d’abord.| y sont encore liés. Déplacez-les ou supprimez-les d’abord.| : supprimé|
Rechercher|Rechercher : |Plus récents d’abord|, de A à Z|Dans l’ordre|, plus proche d’abord|, croissant|, plus tardif d’abord|, décroissant|Non : |
Tout| : tout| : n’existe plus|Trier|Effacer| sur |Aucun résultat|Tout afficher: |Tout afficher|
Vue|Nom|Créée par |Modifier la vue|Enregistrer la vue|Moi uniquement|Tout le monde dans |Toute personne qui voit ces données peut utiliser cette vue.|Elle disparaît pour les autres.|Personne d’autre ne voit cette vue.|Pour qui|
Vue : |Tout|Vues|Les vôtres|Celles de l’équipe|Enregistrer pour tous|Enregistrer les modifications|Enregistrer comme nouvelle vue|Ouvrir : |
Oui|Non|Voir les détails|
En ajouter|Choisir des fichiers ou les déposer ici|| : ajouté|| : | fichiers au plus, ils n’ont donc pas tous été ajoutés.|Ajout du fichier |
$1 : à remplir.|$1 : à remplir.|$1 : « $2 » existe déjà.|$1 : saisissez un nombre.|$1 : saisissez une date.|$1 : saisissez une date et une heure.|$1 : saisissez une adresse e-mail.|$1 : trop long pour être enregistré.|Modifié depuis l’ouverture : $1. Enregistrez de nouveau pour garder votre version.|$1 : n’existe plus.|Cette application peut contenir $1 éléments ($2). Supprimez-en d’abord.|Une vue nommée « $1 » existe déjà.|Donnez un nom à la vue.`,
  es: `Sepáralos con comas|Sin título|Todavía no hay|Elige una opción|Ninguno|Ya no existe| (obligatorio)|Elegir|nada elegido|
Eliminar|Eliminar: |Elige un archivo o suéltalo aquí|Añadiendo el archivo|Un momento: | todavía se está añadiendo.|
 → |Sin definir|Mover: ||Mover|No hay nada aquí|
Mostrar menos| más|Hoy|Mes anterior|Mes siguiente|, hoy|Nada este mes|Mantén pulsada | y pulsa una flecha para moverlo a otro día.|
nada|Todavía no hay nada que mostrar|Otros|Gráfico|
Deshacer|Cancelar|Guardar|Editar: |Añadir: |Cerrado sin guardar|1 registro en | registros en | todavía depende de esto. Muévelo o elimínalo primero.| todavía dependen de esto. Muévelos o elimínalos primero.|: eliminado|
Buscar|Buscar: |Más recientes primero|, de la A a la Z|En orden|, más próximo primero|, de menor a mayor|, más lejano primero|, de mayor a menor|No: |
Todo|: todo|: ya no existe|Ordenar|Borrar| de |Sin resultados|Mostrar todo: |Mostrar todo|
Vista|Nombre|Creada por |Editar vista|Guardar vista|Solo yo|Todos en |Quien pueda ver estos registros puede usar esta vista.|Desaparece para los demás.|Nadie más ve esta vista.|Para quién es|
Vista: |Todo|Vistas|Tuyas|Del equipo|Guardar para todos|Guardar cambios|Guardar como vista nueva|Abrir: |
Sí|No|Ver los detalles|
Añadir más|Elija archivos o suéltelos aquí||: añadido||: como máximo | archivos, por eso no se añadieron todos.|Añadiendo el archivo |
$1: falta rellenarlo.|$1: falta rellenarlo.|$1: ya existe «$2».|$1: escribe un número.|$1: escribe una fecha.|$1: escribe una fecha y una hora.|$1: escribe un correo electrónico.|$1: demasiado largo para guardarlo.|Ha cambiado desde que lo abriste: $1. Guarda otra vez para usar tu versión.|$1: ya no existe.|Esta aplicación puede guardar $1 ($2). Elimina algunos primero.|Ya hay una vista llamada «$1».|Ponle un nombre a la vista.`,
  pt: `Separe com vírgulas|Sem título|Ainda não há|Escolha uma opção|Nenhum|Não existe mais| (obrigatório)|Escolher|nada escolhido|
Remover|Remover: |Escolha um arquivo ou solte aqui|Adicionando o arquivo|Um momento: | ainda está sendo adicionado.|
 → |Não definido|Mover: ||Mover|Nada aqui|
Mostrar menos| a mais|Hoje|Mês anterior|Próximo mês|, hoje|Nada neste mês|Segure | e pressione uma seta para mover para outro dia.|
nada|Ainda não há nada para mostrar|Outros|Gráfico|
Desfazer|Cancelar|Salvar|Editar: |Adicionar: |Fechado sem salvar|1 registro em | registros em | ainda depende disto. Mova ou remova primeiro.| ainda dependem disto. Mova ou remova primeiro.|: removido|
Buscar|Buscar: |Mais recentes primeiro|, de A a Z|Em ordem|, mais próximo primeiro|, do menor ao maior|, mais distante primeiro|, do maior ao menor|Não: |
Tudo|: tudo|: não existe mais|Ordenar|Limpar| de |Nenhum resultado|Mostrar tudo: |Mostrar tudo|
Visão|Nome|Criada por |Editar visão|Salvar visão|Só eu|Todos em |Quem pode ver estes registros pode usar esta visão.|Ela some para os outros.|Ninguém mais vê esta visão.|Para quem é|
Visão: |Tudo|Visões|Suas|Da equipe|Salvar para todos|Salvar alterações|Salvar como nova visão|Abrir: |
Sim|Não|Ver os detalhes|
Adicionar mais|Escolha arquivos ou solte-os aqui||: adicionado||: no máximo | arquivos, por isso nem todos foram adicionados.|Adicionando o arquivo |
$1: falta preencher.|$1: falta preencher.|$1: já existe “$2”.|$1: digite um número.|$1: digite uma data.|$1: digite data e hora.|$1: digite um e-mail.|$1: longo demais para salvar.|Mudou desde que você abriu: $1. Salve de novo para usar a sua versão.|$1: não existe mais.|Este app guarda até $1 ($2). Remova alguns primeiro.|Já existe uma visão chamada “$1”.|Dê um nome à visão.`,
  it: `Separa con virgole|Senza titolo|Ancora nessuno|Scegli|Nessuno|Non esiste più| (obbligatorio)|Scegli|nessuna scelta|
Rimuovi|Rimuovi: |Scegli un file o trascinalo qui|Aggiunta del file in corso|Un momento: | si sta ancora aggiungendo.|
 → |Non impostato|Sposta: ||Sposta|Niente qui|
Mostra meno| in più|Oggi|Mese precedente|Mese successivo|, oggi|Niente questo mese|Tieni premuto | e premi una freccia per spostarlo a un altro giorno.|
niente|Ancora niente da mostrare|Altro|Grafico|
Annulla azione|Annulla|Salva|Modifica: |Aggiungi: |Chiuso senza salvare|1 elemento in | elementi in | dipende ancora da questo. Prima spostalo o rimuovilo.| dipendono ancora da questo. Prima spostali o rimuovili.|: rimosso|
Cerca|Cerca: |Prima i più recenti|, dalla A alla Z|In ordine|, prima il più vicino|, dal più basso|, prima il più lontano|, dal più alto|Non: |
Tutto|: tutto|: non esiste più|Ordina|Azzera| di |Nessun risultato|Mostra tutto: |Mostra tutto|
Vista|Nome|Creata da |Modifica vista|Salva vista|Solo io|Tutti in |Chi può vedere questi dati può usare questa vista.|Sparisce per gli altri.|Nessun altro vede questa vista.|Per chi è|
Vista: |Tutto|Viste|Le tue|Del team|Salva per tutti|Salva modifiche|Salva come nuova vista|Apri: |
Sì|No|Vedi i dettagli|
Aggiungi altri|Scegli i file o trascinali qui||: aggiunto||: al massimo | file, quindi non sono stati aggiunti tutti.|Aggiunta del file |
$1: da compilare.|$1: da compilare.|$1: “$2” esiste già.|$1: inserisci un numero.|$1: inserisci una data.|$1: inserisci data e ora.|$1: inserisci un indirizzo e-mail.|$1: troppo lungo da salvare.|Modificato da quando l’hai aperto: $1. Salva di nuovo per usare la tua versione.|$1: non esiste più.|Questa app può contenere $1 elementi ($2). Prima rimuovine alcuni.|C’è già una vista chiamata “$1”.|Dai un nome alla vista.`,
  nl: `Scheid met komma’s|Zonder titel|Nog geen|Kies er een|Geen|Bestaat niet meer| (verplicht)|Kiezen|niets gekozen|
Verwijderen|Verwijderen: |Kies een bestand of sleep het hierheen|Bestand wordt toegevoegd|Een moment: | wordt nog toegevoegd.|
 → |Niet ingesteld|Verplaatsen: ||Verplaatsen|Hier staat niets|
Minder tonen| meer|Vandaag|Vorige maand|Volgende maand|, vandaag|Niets deze maand|Houd | ingedrukt en druk op een pijltoets om dit naar een andere dag te verplaatsen.|
niets|Nog niets te tonen|Overig|Grafiek|
Ongedaan maken|Annuleren|Opslaan|Bewerken: |Nieuw: |Gesloten zonder opslaan|1 item in | items in | hoort hier nog bij. Verplaats of verwijder het eerst.| horen hier nog bij. Verplaats of verwijder ze eerst.| verwijderd|
Zoeken|Zoeken: |Nieuwste eerst|, A tot Z|Op volgorde|, vroegste eerst|, laagste eerst|, laatste eerst|, hoogste eerst|Niet: |
Alles|: alles|: bestaat niet meer|Sorteren|Wissen| van |Niets gevonden|Alles tonen: |Alles tonen|
Weergave|Naam|Gemaakt door |Weergave bewerken|Weergave opslaan|Alleen ik|Iedereen in |Iedereen die deze items ziet, kan deze weergave gebruiken.|Voor de anderen verdwijnt hij.|Niemand anders ziet deze weergave.|Voor wie|
Weergave: |Alles|Weergaven|Van jou|Van het team|Opslaan voor iedereen|Wijzigingen opslaan|Opslaan als nieuwe weergave|Openen: |
Ja|Nee|Details bekijken|
Meer toevoegen|Kies bestanden of sleep ze hierheen|| toegevoegd||: hoogstens | bestanden, dus niet alles is toegevoegd.|Bestand toevoegen: |
$1: vul dit in.|$1: vul dit in.|$1: “$2” bestaat al.|$1: vul een getal in.|$1: vul een datum in.|$1: vul een datum en tijd in.|$1: vul een e-mailadres in.|$1: te lang om te bewaren.|Gewijzigd sinds je dit opende: $1. Sla nog een keer op om jouw versie te gebruiken.|$1: bestaat niet meer.|Deze app kan $1 items bewaren ($2). Verwijder er eerst een paar.|Er is al een weergave met de naam “$1”.|Geef de weergave een naam.`,
  sv: `Skilj åt med kommatecken|Utan namn|Inga än|Välj|Ingen|Finns inte längre| (krävs)|Välj|inget valt|
Ta bort|Ta bort: |Välj en fil eller släpp den här|Lägger till filen|Ett ögonblick: | läggs fortfarande till.|
 → |Inte angivet|Flytta: ||Flytta|Inget här|
Visa färre| till|I dag|Föregående månad|Nästa månad|, i dag|Inget den här månaden|Håll ned | och tryck på en piltangent för att flytta till en annan dag.|
inget|Inget att visa än|Övrigt|Diagram|
Ångra|Avbryt|Spara|Redigera: |Ny: |Stängdes utan att spara|1 post i | poster i | hör fortfarande hit. Flytta eller ta bort den först.| hör fortfarande hit. Flytta eller ta bort dem först.| togs bort|
Sök|Sök: |Nyast först|, A till Ö|I ordning|, tidigast först|, lägst först|, senast först|, högst först|Inte: |
Alla|: alla|: finns inte längre|Sortera|Rensa| av |Inga träffar|Visa alla: |Visa alla|
Vy|Namn|Skapad av |Redigera vy|Spara vy|Bara jag|Alla i |Alla som ser de här posterna kan använda vyn.|Den försvinner för alla andra.|Ingen annan ser den här vyn.|Vem den är för|
Vy: |Allt|Vyer|Dina|Teamets|Spara för alla|Spara ändringar|Spara som ny vy|Öppna: |
Ja|Nej|Visa detaljer|
Lägg till fler|Välj filer eller dra dem hit|| har lagts till||: högst | filer, så alla lades inte till.|Lägger till fil |
$1: måste fyllas i.|$1: måste fyllas i.|$1: ”$2” finns redan.|$1: skriv ett tal.|$1: skriv ett datum.|$1: skriv datum och tid.|$1: skriv en e-postadress.|$1: för långt att spara.|Ändrat sedan du öppnade: $1. Spara igen för att använda din version.|$1: finns inte längre.|Appen rymmer $1 poster ($2). Ta bort några först.|Det finns redan en vy som heter ”$1”.|Ge vyn ett namn.`,
  pl: `Rozdziel przecinkami|Bez nazwy|Jeszcze nic|Wybierz|Brak|Już nie istnieje| (wymagane)|Wybierz|nic nie wybrano|
Usuń|Usuń: |Wybierz plik lub upuść go tutaj|Dodawanie pliku|Chwileczkę: | – trwa dodawanie.|
 → |Nie ustawiono|Przenieś: ||Przenieś|Nic tu nie ma|
Pokaż mniej| więcej|Dzisiaj|Poprzedni miesiąc|Następny miesiąc|, dzisiaj|Nic w tym miesiącu|Przytrzymaj | i naciśnij strzałkę, aby przenieść na inny dzień.|
nic|Nie ma jeszcze czego pokazać|Inne|Wykres|
Cofnij|Anuluj|Zapisz|Edytuj: |Dodaj: |Zamknięto bez zapisywania|1 × | × | – nadal z tym powiązane. Najpierw przenieś lub usuń.| – nadal z tym powiązane. Najpierw przenieś lub usuń.| – usunięto|
Szukaj|Szukaj: |Od najnowszych|, od A do Z|Po kolei|, od najwcześniejszych|, od najniższych|, od najpóźniejszych|, od najwyższych|Nie: |
Wszystko|: wszystko|: już nie istnieje|Sortuj|Wyczyść| z |Brak wyników|Pokaż wszystko: |Pokaż wszystko|
Widok|Nazwa|Autor: |Edytuj widok|Zapisz widok|Tylko ja|Wszyscy w |Każdy, kto widzi te dane, może użyć tego widoku.|Zniknie dla pozostałych.|Nikt inny nie widzi tego widoku.|Dla kogo|
Widok: |Wszystko|Widoki|Twoje|Zespołu|Zapisz dla wszystkich|Zapisz zmiany|Zapisz jako nowy widok|Otwórz: |
Tak|Nie|Zobacz szczegóły|
Dodaj więcej|Wybierz pliki lub upuść je tutaj||: dodano||: najwyżej | plików, więc nie dodano wszystkich.|Dodawanie pliku |
$1: uzupełnij to pole.|$1: uzupełnij to pole.|$1: „$2” już istnieje.|$1: wpisz liczbę.|$1: wpisz datę.|$1: wpisz datę i godzinę.|$1: wpisz adres e-mail.|$1: za długie, aby zapisać.|Zmieniono od otwarcia: $1. Zapisz ponownie, aby użyć swojej wersji.|$1: już nie istnieje.|Aplikacja mieści $1 pozycji ($2). Najpierw usuń kilka.|Widok o nazwie „$1” już istnieje.|Nadaj widokowi nazwę.`,
  tr: `Virgülle ayırın|Adsız|Henüz yok|Seçin|Yok|Artık yok| (zorunlu)|Seç|seçilmedi|
Kaldır|Kaldır: |Dosya seçin veya buraya bırakın|Dosya ekleniyor|Bir dakika: | hâlâ ekleniyor.|
 → |Ayarlanmadı|Taşı: ||Taşı|Burada bir şey yok|
Daha az göster| tane daha|Bugün|Önceki ay|Sonraki ay|, bugün|Bu ay bir şey yok|Başka bir güne taşımak için | tuşunu basılı tutup bir ok tuşuna basın.|
yok|Henüz gösterilecek bir şey yok|Diğer|Grafik|
Geri al|Vazgeç|Kaydet|Düzenle: |Ekle: |Kaydedilmeden kapatıldı|1 × | × | hâlâ buna bağlı. Önce taşıyın veya kaldırın.| hâlâ buna bağlı. Önce taşıyın veya kaldırın.| kaldırıldı|
Ara|Ara: |Önce en yeni|, A’dan Z’ye|Sırayla|, önce en erken|, önce en düşük|, önce en geç|, önce en yüksek|Değil: |
Tümü|: tümü|: artık yok|Sırala|Temizle| / |Sonuç yok|Tümünü göster: |Tümünü göster|
Görünüm|Ad|Oluşturan: |Görünümü düzenle|Görünümü kaydet|Yalnızca ben|Herkes: |Bu kayıtları görebilen herkes bu görünümü kullanabilir.|Diğer herkes için kaybolur.|Bu görünümü başka kimse görmez.|Kimin için|
Görünüm: |Hepsi|Görünümler|Sizinkiler|Ekibin|Herkes için kaydet|Değişiklikleri kaydet|Yeni görünüm olarak kaydet|Aç: |
Evet|Hayır|Ayrıntıları gör|
Daha fazla ekle|Dosyaları seçin veya buraya bırakın|| eklendi||: en fazla | dosya, bu yüzden hepsi eklenmedi.|Dosya ekleniyor: |
$1: doldurulmalı.|$1: doldurulmalı.|$1: “$2” zaten var.|$1: bir sayı yazın.|$1: bir tarih yazın.|$1: tarih ve saat yazın.|$1: bir e-posta adresi yazın.|$1: kaydetmek için çok uzun.|Açtığınızdan beri değişti: $1. Kendi sürümünüzü kullanmak için yeniden kaydedin.|$1: artık yok.|Bu uygulama $1 kayıt tutabilir ($2). Önce birkaçını kaldırın.|“$1” adlı bir görünüm zaten var.|Görünüme bir ad verin.`,
  ru: `Через запятую|Без названия|Пока пусто|Выберите|Нет|Больше не существует| (обязательно)|Выбрать|не выбрано|
Удалить|Удалить: |Выберите файл или перетащите сюда|Файл добавляется|Подождите: | ещё добавляется.|
 → |Не задано|Переместить: ||Переместить|Здесь пусто|
Свернуть| ещё|Сегодня|Предыдущий месяц|Следующий месяц|, сегодня|В этом месяце ничего нет|Удерживайте | и нажмите стрелку, чтобы перенести на другой день.|
ничего|Пока нечего показать|Другое|Диаграмма|
Отменить|Отмена|Сохранить|Изменить: |Добавить: |Закрыто без сохранения|1 × | × |: ещё есть связь. Сначала переместите или удалите.|: ещё есть связь. Сначала переместите или удалите.|: удалено|
Поиск|Поиск: |Сначала новые|, от А до Я|По порядку|, сначала ранние|, по возрастанию|, сначала поздние|, по убыванию|Не: |
Все|: все|: больше не существует|Сортировка|Сбросить| из |Ничего не найдено|Показать все: |Показать все|
Вид|Название|Автор: |Изменить вид|Сохранить вид|Только я|Все в |Этим видом может пользоваться каждый, кто видит эти записи.|Для остальных он исчезнет.|Больше никто не видит этот вид.|Для кого|
Вид: |Всё|Виды|Ваши|Командные|Сохранить для всех|Сохранить изменения|Сохранить как новый вид|Открыть: |
Да|Нет|Подробнее|
Добавить ещё|Выберите файлы или перетащите их сюда||: добавлено||: файлов не больше |, поэтому добавлены не все.|Добавляется файл |
$1: заполните поле.|$1: заполните поле.|$1: «$2» уже есть.|$1: введите число.|$1: введите дату.|$1: введите дату и время.|$1: введите адрес почты.|$1: слишком длинно для сохранения.|Изменилось, пока было открыто: $1. Сохраните ещё раз, чтобы оставить свой вариант.|$1: больше не существует.|Приложение вмещает записей: $1 ($2). Сначала удалите некоторые.|Вид «$1» уже есть.|Дайте виду название.`,
  id: `Pisahkan dengan koma|Tanpa judul|Belum ada|Pilih salah satu|Tidak ada|Sudah tidak ada| (wajib)|Pilih|belum dipilih|
Hapus|Hapus: |Pilih file atau letakkan di sini|Menambahkan file|Tunggu sebentar: | masih ditambahkan.|
 → |Belum diatur|Pindahkan: ||Pindahkan|Belum ada apa-apa|
Tampilkan lebih sedikit| lagi|Hari ini|Bulan sebelumnya|Bulan berikutnya|, hari ini|Tidak ada apa-apa bulan ini|Tahan | lalu tekan tombol panah untuk memindahkannya ke hari lain.|
tidak ada|Belum ada yang bisa ditampilkan|Lainnya|Grafik|
Urungkan|Batal|Simpan|Ubah: |Tambah: |Ditutup tanpa disimpan|1 catatan di | catatan di | masih terkait dengan ini. Pindahkan atau hapus dulu.| masih terkait dengan ini. Pindahkan atau hapus dulu.| dihapus|
Cari|Cari: |Terbaru dulu|, A sampai Z|Sesuai urutan|, paling awal dulu|, terendah dulu|, paling akhir dulu|, tertinggi dulu|Bukan: |
Semua|: semua|: sudah tidak ada|Urutkan|Bersihkan| dari |Tidak ada yang cocok|Tampilkan semua: |Tampilkan semua|
Tampilan|Nama|Dibuat oleh |Ubah tampilan|Simpan tampilan|Hanya saya|Semua orang di |Semua yang bisa melihat catatan ini bisa memakai tampilan ini.|Tampilan ini hilang bagi yang lain.|Tidak ada orang lain yang melihat tampilan ini.|Untuk siapa|
Tampilan: |Semuanya|Tampilan|Milik Anda|Milik tim|Simpan untuk semua|Simpan perubahan|Simpan sebagai tampilan baru|Buka: |
Ya|Tidak|Lihat detail|
Tambah lagi|Pilih file atau letakkan di sini|| ditambahkan||: paling banyak | file, jadi tidak semuanya ditambahkan.|Menambahkan file |
$1: harus diisi.|$1: harus diisi.|$1: “$2” sudah ada.|$1: isi dengan angka.|$1: isi dengan tanggal.|$1: isi dengan tanggal dan jam.|$1: isi dengan alamat email.|$1: terlalu panjang untuk disimpan.|Berubah sejak Anda membukanya: $1. Simpan lagi untuk memakai versi Anda.|$1: sudah tidak ada.|Aplikasi ini memuat $1 catatan ($2). Hapus beberapa dulu.|Sudah ada tampilan bernama “$1”.|Beri nama tampilan ini.`,
  vi: `Phân cách bằng dấu phẩy|Chưa đặt tên|Chưa có gì|Chọn một mục|Không có|Không còn nữa| (bắt buộc)|Chọn|chưa chọn|
Xóa|Xóa: |Chọn tệp hoặc thả vào đây|Đang thêm tệp|Chờ một chút: | vẫn đang được thêm.|
 → |Chưa đặt|Chuyển: ||Chuyển|Chưa có gì ở đây|
Thu gọn| mục nữa|Hôm nay|Tháng trước|Tháng sau|, hôm nay|Tháng này chưa có gì|Giữ | và nhấn phím mũi tên để chuyển sang ngày khác.|
không có|Chưa có gì để hiển thị|Khác|Biểu đồ|
Hoàn tác|Hủy|Lưu|Sửa: |Thêm: |Đã đóng mà không lưu|1 mục trong | mục trong | vẫn thuộc mục này. Hãy chuyển hoặc xóa trước.| vẫn thuộc mục này. Hãy chuyển hoặc xóa trước.| đã bị xóa|
Tìm|Tìm: |Mới nhất trước|, A đến Z|Theo thứ tự|, sớm nhất trước|, thấp nhất trước|, muộn nhất trước|, cao nhất trước|Không: |
Tất cả|: tất cả|: không còn nữa|Sắp xếp|Xóa bộ lọc| / |Không tìm thấy|Hiện tất cả: |Hiện tất cả|
Chế độ xem|Tên|Tạo bởi |Sửa chế độ xem|Lưu chế độ xem|Chỉ mình tôi|Mọi người trong |Ai xem được các mục này đều dùng được chế độ xem này.|Những người khác sẽ không còn thấy.|Không ai khác thấy chế độ xem này.|Dành cho ai|
Chế độ xem: |Tất cả|Chế độ xem|Của bạn|Của nhóm|Lưu cho mọi người|Lưu thay đổi|Lưu thành chế độ xem mới|Mở: |
Có|Không|Xem chi tiết|
Thêm nữa|Chọn các tệp hoặc thả vào đây||: đã thêm||: tối đa | tệp, nên chưa thêm hết.|Đang thêm tệp |
$1: cần điền.|$1: cần điền.|$1: “$2” đã có.|$1: hãy nhập một số.|$1: hãy nhập ngày.|$1: hãy nhập ngày và giờ.|$1: hãy nhập địa chỉ email.|$1: quá dài để lưu.|Đã thay đổi từ khi bạn mở: $1. Lưu lần nữa để dùng bản của bạn.|$1: không còn nữa.|Ứng dụng này chứa được $1 mục ($2). Hãy xóa bớt trước.|Đã có chế độ xem tên “$1”.|Hãy đặt tên cho chế độ xem.`,
  hi: `अल्पविराम से अलग करें|बिना नाम|अभी कोई नहीं|एक चुनें|कोई नहीं|अब मौजूद नहीं| (ज़रूरी)|चुनें|कुछ नहीं चुना|
हटाएँ|हटाएँ: |फ़ाइल चुनें या यहाँ छोड़ें|फ़ाइल जोड़ी जा रही है|एक पल रुकें: | अभी जोड़ा जा रहा है।|
 → |तय नहीं|दूसरी जगह ले जाएँ: ||ले जाएँ|यहाँ कुछ नहीं है|
कम दिखाएँ| और|आज|पिछला महीना|अगला महीना|, आज|इस महीने कुछ नहीं|दूसरे दिन ले जाने के लिए | दबाए रखें और तीर वाली कुंजी दबाएँ।|
कुछ नहीं|अभी दिखाने को कुछ नहीं|अन्य|चार्ट|
वापस लाएँ|रद्द करें|सहेजें|बदलें: |नया: |बिना सहेजे बंद किया|1 × | × | अब भी इससे जुड़ा है। पहले उसे कहीं और ले जाएँ या हटाएँ।| अब भी इससे जुड़े हैं। पहले उन्हें कहीं और ले जाएँ या हटाएँ।| हटाया गया|
खोजें|खोजें: |सबसे नए पहले|, अ से ह|क्रम से|, सबसे पहले वाला ऊपर|, कम से ज़्यादा|, सबसे बाद वाला ऊपर|, ज़्यादा से कम|नहीं: |
सभी|: सभी|: अब मौजूद नहीं|क्रम|साफ़ करें| / |कुछ नहीं मिला|सभी दिखाएँ: |सभी दिखाएँ|
दृश्य|नाम|बनाने वाले: |दृश्य बदलें|दृश्य सहेजें|सिर्फ़ मैं|सभी लोग: |जो भी ये रिकॉर्ड देख सकता है, वह इस दृश्य का उपयोग कर सकता है।|बाकी सबके लिए यह हट जाएगा।|यह दृश्य और किसी को नहीं दिखता।|किसके लिए|
दृश्य: |सब कुछ|दृश्य|आपके|टीम के|सबके लिए सहेजें|बदलाव सहेजें|नए दृश्य के रूप में सहेजें|खोलें: |
हाँ|नहीं|विवरण देखें|
और जोड़ें|फ़ाइलें चुनें या यहाँ छोड़ें|| जोड़ा गया||: अधिक से अधिक | फ़ाइलें, इसलिए सभी नहीं जोड़ी गईं।|फ़ाइल जोड़ी जा रही है: |
$1: यह भरना ज़रूरी है।|$1: यह भरना ज़रूरी है।|$1: “$2” पहले से मौजूद है।|$1: कोई संख्या लिखें।|$1: तारीख लिखें।|$1: तारीख और समय लिखें।|$1: ईमेल पता लिखें।|$1: सहेजने के लिए बहुत लंबा है।|आपके खोलने के बाद बदला गया: $1। अपना वाला रखने के लिए फिर से सहेजें।|$1: अब मौजूद नहीं।|इस ऐप में $1 रिकॉर्ड रह सकते हैं ($2)। पहले कुछ हटाएँ।|“$1” नाम का दृश्य पहले से है।|दृश्य को एक नाम दें।`,
  ta: `காற்புள்ளியால் பிரிக்கவும்|பெயரில்லை|இன்னும் எதுவும் இல்லை|ஒன்றைத் தேர்ந்தெடுக்கவும்|எதுவுமில்லை|இப்போது இல்லை| (கட்டாயம்)|தேர்ந்தெடு|எதுவும் தேர்ந்தெடுக்கவில்லை|
நீக்கு|நீக்கு: |கோப்பைத் தேர்ந்தெடுக்கவும் அல்லது இங்கே விடவும்|கோப்பு சேர்க்கப்படுகிறது|சற்றுப் பொறுக்கவும்: | இன்னும் சேர்க்கப்படுகிறது.|
 → |அமைக்கப்படவில்லை|நகர்த்து: ||நகர்த்து|இங்கே எதுவும் இல்லை|
குறைவாகக் காட்டு| மேலும்|இன்று|முந்தைய மாதம்|அடுத்த மாதம்|, இன்று|இந்த மாதம் எதுவும் இல்லை|வேறு நாளுக்கு நகர்த்த | விசையை அழுத்திக்கொண்டு அம்பு விசையை அழுத்தவும்.|
எதுவுமில்லை|காட்ட இன்னும் எதுவும் இல்லை|மற்றவை|வரைபடம்|
செயல்தவிர்|ரத்து செய்|சேமி|திருத்து: |புதியது: |சேமிக்காமல் மூடப்பட்டது|1 × | × | இன்னும் இதைச் சார்ந்துள்ளது. முதலில் அதை நகர்த்தவும் அல்லது நீக்கவும்.| இன்னும் இதைச் சார்ந்துள்ளன. முதலில் அவற்றை நகர்த்தவும் அல்லது நீக்கவும்.| நீக்கப்பட்டது|
தேடு|தேடு: |புதியவை முதலில்|, அ முதல் ஹ வரை|வரிசைப்படி|, முன்னதாக உள்ளவை முதலில்|, குறைந்தவை முதலில்|, பின்னதாக உள்ளவை முதலில்|, அதிகமானவை முதலில்|இல்லை: |
அனைத்தும்|: அனைத்தும்|: இப்போது இல்லை|வரிசைப்படுத்து|அழி| / |எதுவும் கிடைக்கவில்லை|அனைத்தையும் காட்டு: |அனைத்தையும் காட்டு|
காட்சி|பெயர்|உருவாக்கியவர்: |காட்சியைத் திருத்து|காட்சியைச் சேமி|நான் மட்டும்|அனைவரும்: |இந்தப் பதிவுகளைப் பார்க்கக்கூடிய அனைவரும் இந்தக் காட்சியைப் பயன்படுத்தலாம்.|மற்ற அனைவருக்கும் இது மறைந்துவிடும்.|இந்தக் காட்சியை வேறு யாரும் பார்க்க முடியாது.|யாருக்கானது|
காட்சி: |எல்லாம்|காட்சிகள்|உங்களுடையவை|குழுவுடையவை|அனைவருக்கும் சேமி|மாற்றங்களைச் சேமி|புதிய காட்சியாகச் சேமி|திற: |
ஆம்|இல்லை|விவரங்களைக் காண்|
மேலும் சேர்|கோப்புகளைத் தேர்ந்தெடுக்கவும் அல்லது இங்கே விடவும்|| சேர்க்கப்பட்டது||: அதிகபட்சம் | கோப்புகள், எனவே எல்லாம் சேர்க்கப்படவில்லை.|கோப்பு சேர்க்கப்படுகிறது: |
$1: இதை நிரப்பவும்.|$1: இதை நிரப்பவும்.|$1: “$2” ஏற்கனவே உள்ளது.|$1: ஓர் எண்ணை உள்ளிடவும்.|$1: தேதியை உள்ளிடவும்.|$1: தேதியையும் நேரத்தையும் உள்ளிடவும்.|$1: மின்னஞ்சல் முகவரியை உள்ளிடவும்.|$1: சேமிக்க முடியாத அளவு நீளமாக உள்ளது.|நீங்கள் திறந்த பிறகு மாறியவை: $1. உங்களுடையதைப் பயன்படுத்த மீண்டும் சேமிக்கவும்.|$1: இப்போது இல்லை.|இந்தச் செயலியில் $1 பதிவுகள் வரை இருக்கலாம் ($2). முதலில் சிலவற்றை நீக்கவும்.|“$1” என்ற காட்சி ஏற்கனவே உள்ளது.|காட்சிக்கு ஒரு பெயர் கொடுக்கவும்.`,
  te: `కామాలతో వేరు చేయండి|పేరు లేదు|ఇంకా ఏమీ లేవు|ఒకటి ఎంచుకోండి|ఏదీ కాదు|ఇప్పుడు లేదు| (తప్పనిసరి)|ఎంచుకోండి|ఏదీ ఎంచుకోలేదు|
తీసివేయి|తీసివేయి: |ఫైల్‌ను ఎంచుకోండి లేదా ఇక్కడ వదలండి|ఫైల్ జోడించబడుతోంది|ఒక్క క్షణం: | ఇంకా జోడించబడుతోంది.|
 → |సెట్ చేయలేదు|తరలించు: ||తరలించు|ఇక్కడ ఏమీ లేదు|
తక్కువ చూపు| మరిన్ని|ఈ రోజు|మునుపటి నెల|తదుపరి నెల|, ఈ రోజు|ఈ నెలలో ఏమీ లేదు|మరో రోజుకు తరలించడానికి | నొక్కి ఉంచి బాణం కీని నొక్కండి.|
ఏమీ లేదు|చూపించడానికి ఇంకా ఏమీ లేదు|ఇతరాలు|చార్ట్|
చర్యరద్దు|రద్దు చేయి|సేవ్ చేయి|సవరించు: |కొత్తది: |సేవ్ చేయకుండా మూసివేయబడింది|1 × | × | ఇంకా దీనికి చెందింది. ముందు దాన్ని తరలించండి లేదా తీసివేయండి.| ఇంకా దీనికి చెందినవి. ముందు వాటిని తరలించండి లేదా తీసివేయండి.| తీసివేయబడింది|
వెతుకు|వెతుకు: |కొత్తవి ముందు|, అ నుండి హ వరకు|వరుసగా|, ముందువి మొదట|, తక్కువవి మొదట|, తర్వాతవి మొదట|, ఎక్కువవి మొదట|కాదు: |
అన్నీ|: అన్నీ|: ఇప్పుడు లేదు|క్రమం|క్లియర్ చేయి| / |ఏదీ సరిపోలలేదు|అన్నీ చూపించు: |అన్నీ చూపించు|
వీక్షణ|పేరు|రూపొందించినవారు: |వీక్షణను సవరించు|వీక్షణను సేవ్ చేయి|నేను మాత్రమే|అందరూ: |ఈ రికార్డులను చూడగలిగే అందరూ ఈ వీక్షణను ఉపయోగించవచ్చు.|మిగతా అందరికీ ఇది కనిపించదు.|ఈ వీక్షణ మరెవరికీ కనిపించదు.|ఎవరి కోసం|
వీక్షణ: |అంతా|వీక్షణలు|మీవి|బృందానివి|అందరికీ సేవ్ చేయి|మార్పులను సేవ్ చేయి|కొత్త వీక్షణగా సేవ్ చేయి|తెరువు: |
అవును|కాదు|వివరాలు చూడండి|
మరిన్ని జోడించండి|ఫైల్‌లను ఎంచుకోండి లేదా ఇక్కడ వదలండి|| జోడించబడింది||: గరిష్ఠంగా | ఫైల్‌లు, కాబట్టి అన్నీ జోడించబడలేదు.|ఫైల్ జోడించబడుతోంది: |
$1: దీన్ని పూరించండి.|$1: దీన్ని పూరించండి.|$1: “$2” ఇప్పటికే ఉంది.|$1: ఒక సంఖ్యను నమోదు చేయండి.|$1: తేదీని నమోదు చేయండి.|$1: తేదీ, సమయాన్ని నమోదు చేయండి.|$1: ఇమెయిల్ చిరునామాను నమోదు చేయండి.|$1: సేవ్ చేయడానికి చాలా పొడవుగా ఉంది.|మీరు తెరిచినప్పటి నుండి మారినవి: $1. మీది ఉపయోగించడానికి మళ్లీ సేవ్ చేయండి.|$1: ఇప్పుడు లేదు.|ఈ యాప్‌లో $1 రికార్డులు ఉండవచ్చు ($2). ముందు కొన్నింటిని తీసివేయండి.|“$1” అనే వీక్షణ ఇప్పటికే ఉంది.|వీక్షణకు ఒక పేరు ఇవ్వండి.`,
  ar: `افصل بينها بفواصل|بلا عنوان|لا شيء بعد|اختر واحدًا|لا شيء|لم يعد موجودًا| (مطلوب)|اختر|لم يتم الاختيار|
إزالة|إزالة: |اختر ملفًا أو أفلته هنا|تجري إضافة الملف|لحظة من فضلك: | ما زال قيد الإضافة.|
 ← |غير محدد|نقل: ||نقل|لا شيء هنا|
عرض أقل| أخرى|اليوم|الشهر السابق|الشهر التالي|، اليوم|لا شيء هذا الشهر|اضغط مطولًا على | ثم على أحد الأسهم للنقل إلى يوم آخر.|
لا شيء|لا شيء لعرضه بعد|أخرى|مخطط|
تراجع|إلغاء|حفظ|تعديل: |جديد: |أُغلق دون حفظ|1 × | × | ما زال مرتبطًا بهذا. انقله أو أزله أولًا.| ما زالت مرتبطة بهذا. انقلها أو أزلها أولًا.|: تمت الإزالة|
بحث|بحث: |الأحدث أولًا|، من أ إلى ي|بالترتيب|، الأقرب أولًا|، من الأقل|، الأبعد أولًا|، من الأعلى|ليس: |
الكل|: الكل|: لم يعد موجودًا|ترتيب|مسح| من |لا نتائج|عرض الكل: |عرض الكل|
طريقة العرض|الاسم|أنشأها: |تعديل طريقة العرض|حفظ طريقة العرض|أنا فقط|الجميع في |يمكن لكل من يرى هذه السجلات استخدام طريقة العرض هذه.|ستختفي لدى الآخرين.|لا يرى أحد غيرك طريقة العرض هذه.|لمن هي|
طريقة العرض: |كل شيء|طرق العرض|الخاصة بك|الخاصة بالفريق|حفظ للجميع|حفظ التغييرات|حفظ كطريقة عرض جديدة|فتح: |
نعم|لا|عرض التفاصيل|
إضافة المزيد|اختر ملفات أو أفلتها هنا||: تمت الإضافة||: الحد الأقصى للملفات هو |، لذلك لم تُضف كلها.|جارٍ إضافة الملف |
$1: يجب ملؤه.|$1: يجب ملؤه.|$1: «$2» موجود بالفعل.|$1: أدخل رقمًا.|$1: أدخل تاريخًا.|$1: أدخل التاريخ والوقت.|$1: أدخل عنوان بريد إلكتروني.|$1: أطول من أن يُحفظ.|تغيّر منذ أن فتحته: $1. احفظ مرة أخرى لاستخدام نسختك.|$1: لم يعد موجودًا.|يتسع هذا التطبيق إلى $1 ($2). أزل بعضها أولًا.|توجد طريقة عرض باسم «$1» بالفعل.|أعطِ طريقة العرض اسمًا.`,
  ja: `カンマで区切ってください|無題|まだありません|選んでください|なし|もうありません|（必須）|選ぶ|未選択|
削除|削除：|ファイルを選ぶか、ここにドロップ|ファイルを追加しています|少しお待ちください：|を追加しています。|
 → |未設定|移動：||移動|ここには何もありません|
表示を減らす| 件をさらに表示|今日|前の月|次の月|、今日|今月は何もありません|別の日に移すには、| を押しながら矢印キーを押します。|
なし|まだ表示するものがありません|その他|グラフ|
元に戻す|キャンセル|保存|編集：|新規：|保存せずに閉じました|1 件： | 件： | がまだこれを使っています。先に移動するか削除してください。| がまだこれを使っています。先に移動するか削除してください。| を削除しました|
検索|検索：|新しい順|：五十音順|並び順|：早い順|：小さい順|：遅い順|：大きい順|以外：|
すべて|：すべて|：もうありません|並べ替え|クリア| / |見つかりませんでした|すべて表示：|すべて表示|
表示|名前|作成者：|表示を編集|表示を保存|自分だけ|全員：|この記録を見られる人は誰でもこの表示を使えます。|ほかの人からは見えなくなります。|この表示はほかの人には見えません。|対象|
表示：|すべて|保存した表示|自分の|チームの|全員に保存|変更を保存|新しい表示として保存|開く：|
はい|いいえ|詳細を見る|
さらに追加|ファイルを選ぶか、ここにドロップ||を追加しました||：最大|件のため、すべては追加されませんでした。|ファイルを追加中：|
$1：入力してください。|$1：入力してください。|$1：「$2」はすでにあります。|$1：数字を入力してください。|$1：日付を入力してください。|$1：日付と時刻を入力してください。|$1：メールアドレスを入力してください。|$1：長すぎて保存できません。|開いたあとに変更されました：$1。自分の内容にするには、もう一度保存してください。|$1：もうありません。|このアプリに入るのは $1 件までです（$2）。先にいくつか削除してください。|「$1」という表示はすでにあります。|表示に名前を付けてください。`,
  ko: `쉼표로 구분하세요|제목 없음|아직 없음|하나를 선택하세요|없음|더 이상 없음| (필수)|선택|선택 안 됨|
삭제|삭제: |파일을 선택하거나 여기에 놓으세요|파일을 추가하는 중|잠시만요: | 추가 중입니다.|
 → |설정 안 됨|이동: ||이동|여기에 아무것도 없습니다|
간단히 보기|개 더 보기|오늘|이전 달|다음 달|, 오늘|이번 달에는 없습니다|다른 날로 옮기려면 | 키를 누른 채 화살표 키를 누르세요.|
없음|아직 표시할 내용이 없습니다|기타|차트|
실행 취소|취소|저장|수정: |추가: |저장하지 않고 닫았습니다|1개: |개: | 항목이 아직 여기에 연결되어 있습니다. 먼저 옮기거나 삭제하세요.| 항목이 아직 여기에 연결되어 있습니다. 먼저 옮기거나 삭제하세요.| 삭제됨|
검색|검색: |최신순|, 가나다순|순서대로|, 빠른 날짜순|, 낮은 순|, 늦은 날짜순|, 높은 순|아님: |
전체|: 전체|: 더 이상 없음|정렬|지우기| / |결과 없음|모두 보기: |모두 보기|
보기|이름|만든 사람: |보기 수정|보기 저장|나만|모두: |이 기록을 볼 수 있는 사람은 누구나 이 보기를 쓸 수 있습니다.|다른 사람에게는 사라집니다.|다른 사람은 이 보기를 볼 수 없습니다.|대상|
보기: |전체|보기|내 보기|팀 보기|모두에게 저장|변경 사항 저장|새 보기로 저장|열기: |
예|아니요|자세히 보기|
더 추가|파일을 선택하거나 여기에 놓으세요|| 추가됨||: 최대 |개까지여서 모두 추가되지는 않았습니다.|파일 추가 중: |
$1: 입력하세요.|$1: 입력하세요.|$1: “$2”은(는) 이미 있습니다.|$1: 숫자를 입력하세요.|$1: 날짜를 입력하세요.|$1: 날짜와 시간을 입력하세요.|$1: 이메일 주소를 입력하세요.|$1: 너무 길어서 저장할 수 없습니다.|연 뒤에 변경됨: $1. 내 내용으로 바꾸려면 다시 저장하세요.|$1: 더 이상 없습니다.|이 앱에는 $1개까지 저장할 수 있습니다($2). 먼저 몇 개를 삭제하세요.|“$1”(이)라는 보기가 이미 있습니다.|보기 이름을 입력하세요.`,
  zh: `用逗号分隔|未命名|还没有|请选择|无|已不存在|（必填）|选择|未选择|
移除|移除：|选择文件或拖到这里|正在添加文件|请稍等：|还在添加。|
 → |未设置|移动：||移动|这里还没有内容|
收起| 项更多|今天|上个月|下个月|，今天|这个月没有内容|按住 | 再按方向键，可移到另一天。|
无|还没有可显示的内容|其他|图表|
撤销|取消|保存|编辑：|新建：|已关闭，未保存|1 条： | 条： | 仍与此项关联。请先移动或移除。| 仍与此项关联。请先移动或移除。| 已移除|
搜索|搜索：|最新在前|，按拼音排序|按顺序|，最早在前|，从低到高|，最晚在前|，从高到低|非：|
全部|：全部|：已不存在|排序|清除| / |没有匹配项|全部显示：|全部显示|
视图|名称|创建者：|编辑视图|保存视图|仅自己|所有人：|能看到这些记录的人都可以使用此视图。|其他人将不再看到它。|其他人看不到此视图。|适用对象|
视图：|全部|视图|我的|团队的|为所有人保存|保存更改|另存为新视图|打开：|
是|否|查看详情|
继续添加|选择文件或拖到这里|| 已添加||：最多 | 个文件，因此未全部添加。|正在添加文件：|
$1：请填写。|$1：请填写。|$1：“$2”已存在。|$1：请输入数字。|$1：请输入日期。|$1：请输入日期和时间。|$1：请输入电子邮箱地址。|$1：太长，无法保存。|打开后已有更改：$1。再次保存即可使用你的内容。|$1：已不存在。|此应用最多可保存 $1 条（$2）。请先移除一些。|已有名为“$1”的视图。|请为视图命名。`,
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
    .replace(/String\(message\.message \|\| message\)|\b(?:err|e)\.message\b/g, "miniSaid($&)");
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
