// What the window Mini draws around one record of a made app says (openRecord.ts), in the language of the app. It stands over the app's
// own page, so it speaks that page's language. What the app's forms say too is taken from their list (words.ts); the rest is here.
// `{0}` and `{1}` are the person's words or a number. A language without a list keeps the English text. Pure.
import { REPEAT_OPTIONS } from "@mini/types/recordRepeat";
import { LONG_WORDS } from "./longText";
import { wordsOf } from "./words";

const WINDOW_WORDS: readonly string[] = `{0} without a name|Back|Close|and {0} more|Nothing else is filled in yet.|1 comment|{0} comments|Comment|Hand to a teammate…|History|Edit|
That could not be saved. Try again.|Choose files|Choose a file|Replace|Adding file {0} of {1}|One that was deleted|Wait a moment: the file is still being added.|
It is no longer in this app.|That {0} was deleted|
With your team|On the Board: {0}|On the Board: {0}, with {1}|Waiting for approval|Waiting for approval from {0}|Someone|{0} approved it|{0} asked for changes|Open its task|Add to the Board|
Archive|Bring back|Archived on {0}|Archived by {0} on {1}|
Answer…|{0} has not answered yet|It was changed since it was approved.|{0} where it was written|
Its comment goes out of sight with it.|Its {0} comments go out of sight with it.|Its task on the Board stays.|They need it. Move or remove them first.|Removed with it.|Stay, with “{0}” empty.|Stay as they are, and still name it.|You can undo it right after.|Keep it|Remove all {0}|{0} can’t be removed yet|Remove {0}?|
Before it is finished|{0} of {1} done|Add a step|Add|What has to be done first|Still to do first: {0}|Finish`.split(/\|\n?/);

// Each in the order of WINDOW_WORDS.
const SAID: Readonly<Record<string, string>> = {
  de: `{0} ohne Namen|Zurück|Schließen|und {0} weitere|Sonst ist noch nichts ausgefüllt.|1 Kommentar|{0} Kommentare|Kommentieren|An ein Teammitglied übergeben…|Verlauf|Bearbeiten|
Das konnte nicht gespeichert werden. Bitte noch einmal versuchen.|Dateien auswählen|Datei auswählen|Ersetzen|Datei {0} von {1} wird hinzugefügt|Ein gelöschter Eintrag|Einen Moment: Die Datei wird noch hinzugefügt.|
Der Eintrag ist nicht mehr in dieser App.|Gelöscht: {0}|
Bei deinem Team|Auf dem Board: {0}|Auf dem Board: {0}, bei {1}|Wartet auf Freigabe|Wartet auf Freigabe von {0}|Jemand|{0} hat es freigegeben|{0} möchte Änderungen|Aufgabe öffnen|Zum Board hinzufügen|
Archivieren|Zurückholen|Archiviert am {0}|Archiviert von {0} am {1}|
Antworten…|{0} hat noch nicht geantwortet|Seit der Freigabe wurde etwas geändert.|{0}, wo es eingetragen wurde|
Der Kommentar dazu ist dann nicht mehr zu sehen.|Die {0} Kommentare dazu sind dann nicht mehr zu sehen.|Die Aufgabe dazu auf dem Board bleibt.|Sie brauchen diesen Eintrag. Erst verschieben oder entfernen.|Wird mit entfernt.|Bleibt, „{0}“ ist dann leer.|Bleibt unverändert und nennt den Eintrag weiter.|Du kannst es gleich danach rückgängig machen.|Behalten|Alle {0} entfernen|{0} kann noch nicht entfernt werden|{0} entfernen?|
Vor dem Abschluss|{0} von {1} erledigt|Schritt hinzufügen|Hinzufügen|Was zuerst zu tun ist|Zuerst noch zu tun: {0}|Abschließen`,
  fr: `{0} sans nom|Retour|Fermer|et {0} de plus|Rien d’autre n’est encore rempli.|1 commentaire|{0} commentaires|Commenter|Confier à un collègue…|Historique|Modifier|
L’enregistrement a échoué. Réessayez.|Choisir des fichiers|Choisir un fichier|Remplacer|Ajout du fichier {0} sur {1}|Un élément supprimé|Un instant : le fichier est en cours d’ajout.|
Cet élément n’est plus dans l’application.|Élément supprimé : {0}|
Avec votre équipe|Sur le Board : {0}|Sur le Board : {0}, avec {1}|En attente d’approbation|En attente de l’approbation de {0}|Quelqu’un|Approuvé par {0}|Modifications demandées par {0}|Ouvrir sa tâche|Ajouter au Board|
Archiver|Remettre dans la liste|Archivé le {0}|Archivé par {0} le {1}|
Répondre…|Pas encore de réponse de {0}|Modifié depuis l’approbation.|{0} là où cela a été écrit|
Son commentaire ne sera plus visible.|Ses {0} commentaires ne seront plus visibles.|Sa tâche sur le Board reste.|Ils en ont besoin. Déplacez-les ou retirez-les d’abord.|Retiré avec.|Reste, avec « {0} » vide.|Reste tel quel et le mentionne encore.|Vous pourrez annuler juste après.|Garder|Tout retirer ({0})|{0} ne peut pas encore être retiré|Retirer {0} ?|
Avant de terminer|{0} sur {1} faits|Ajouter une étape|Ajouter|Ce qu’il faut faire d’abord|À faire d’abord : {0}|Terminer`,
  es: `{0} sin nombre|Atrás|Cerrar|y {0} más|Todavía no hay nada más rellenado.|1 comentario|{0} comentarios|Comentar|Pasar a un compañero…|Historial|Editar|
No se pudo guardar. Inténtalo de nuevo.|Elegir archivos|Elegir un archivo|Reemplazar|Añadiendo el archivo {0} de {1}|Uno que se eliminó|Un momento: el archivo aún se está añadiendo.|
Ya no está en esta aplicación.|Se eliminó: {0}|
Con tu equipo|En el Board: {0}|En el Board: {0}, con {1}|A la espera de aprobación|A la espera de la aprobación de {0}|Alguien|{0} lo aprobó|{0} pidió cambios|Abrir su tarea|Añadir al Board|
Archivar|Traer de vuelta|Archivado el {0}|Archivado por {0} el {1}|
Responder…|{0} aún no ha respondido|Se cambió después de aprobarse.|{0} donde se escribió|
Su comentario dejará de verse.|Sus {0} comentarios dejarán de verse.|Su tarea en el Board se queda.|Lo necesitan. Primero muévelos o quítalos.|Se quita también.|Se queda, con «{0}» vacío.|Se queda igual y lo sigue nombrando.|Puedes deshacerlo justo después.|Conservar|Quitar todo ({0})|{0} aún no se puede quitar|¿Quitar {0}?|
Antes de terminar|{0} de {1} hechos|Añadir un paso|Añadir|Qué hay que hacer antes|Falta por hacer antes: {0}|Terminar`,
  pt: `{0} sem nome|Voltar|Fechar|e mais {0}|Nada mais foi preenchido ainda.|1 comentário|{0} comentários|Comentar|Passar para um colega…|Histórico|Editar|
Não foi possível salvar. Tente de novo.|Escolher arquivos|Escolher um arquivo|Substituir|Adicionando o arquivo {0} de {1}|Um que foi excluído|Um momento: o arquivo ainda está sendo adicionado.|
Não está mais neste aplicativo.|Excluído: {0}|
Com sua equipe|No Board: {0}|No Board: {0}, com {1}|Aguardando aprovação|Aguardando a aprovação de {0}|Alguém|{0} aprovou|{0} pediu mudanças|Abrir a tarefa|Adicionar ao Board|
Arquivar|Trazer de volta|Arquivado em {0}|Arquivado por {0} em {1}|
Responder…|{0} ainda não respondeu|Foi alterado depois da aprovação.|{0} onde foi escrito|
O comentário deixa de ser visível.|Os {0} comentários deixam de ser visíveis.|A tarefa no Board fica.|Eles precisam disto. Mova ou remova-os primeiro.|Removido junto.|Fica, com “{0}” vazio.|Fica como está e ainda o menciona.|Você pode desfazer logo depois.|Manter|Remover tudo ({0})|{0} ainda não pode ser removido|Remover {0}?|
Antes de concluir|{0} de {1} feitos|Adicionar etapa|Adicionar|O que precisa ser feito antes|Falta fazer antes: {0}|Concluir`,
  it: `{0} senza nome|Indietro|Chiudi|e altri {0}|Nient’altro è ancora compilato.|1 commento|{0} commenti|Commenta|Passa a un collega…|Cronologia|Modifica|
Salvataggio non riuscito. Riprova.|Scegli i file|Scegli un file|Sostituisci|Aggiunta del file {0} di {1}|Un elemento eliminato|Un momento: il file è ancora in fase di aggiunta.|
Non è più in questa app.|Eliminato: {0}|
Con il tuo team|Sulla Board: {0}|Sulla Board: {0}, con {1}|In attesa di approvazione|In attesa dell’approvazione di {0}|Qualcuno|Approvato da {0}|Modifiche richieste da {0}|Apri la sua attività|Aggiungi alla Board|
Archivia|Riporta nella lista|Archiviato il {0}|Archiviato da {0} il {1}|
Rispondi…|{0} non ha ancora risposto|Modificato dopo l’approvazione.|{0} dove è stato scritto|
Il suo commento non sarà più visibile.|I suoi {0} commenti non saranno più visibili.|La sua attività sulla Board resta.|Ne hanno bisogno. Prima spostali o rimuovili.|Rimosso insieme.|Resta, con “{0}” vuoto.|Resta com’è e lo nomina ancora.|Puoi annullare subito dopo.|Tieni|Rimuovi tutto ({0})|{0} non si può ancora rimuovere|Rimuovere {0}?|
Prima di completare|{0} di {1} fatti|Aggiungi un passaggio|Aggiungi|Che cosa va fatto prima|Da fare prima: {0}|Completa`,
  nl: `{0} zonder naam|Terug|Sluiten|en nog {0}|Verder is er nog niets ingevuld.|1 opmerking|{0} opmerkingen|Reageren|Overdragen aan een teamgenoot…|Geschiedenis|Bewerken|
Opslaan is niet gelukt. Probeer het opnieuw.|Bestanden kiezen|Een bestand kiezen|Vervangen|Bestand {0} van {1} wordt toegevoegd|Een verwijderd item|Een moment: het bestand wordt nog toegevoegd.|
Het staat niet meer in deze app.|Verwijderd: {0}|
Bij je team|Op het Board: {0}|Op het Board: {0}, bij {1}|Wacht op goedkeuring|Wacht op goedkeuring van {0}|Iemand|{0} heeft het goedgekeurd|{0} vroeg om wijzigingen|Taak openen|Aan het Board toevoegen|
Archiveren|Terughalen|Gearchiveerd op {0}|Gearchiveerd door {0} op {1}|
Antwoorden…|{0} heeft nog niet geantwoord|Gewijzigd sinds de goedkeuring.|{0} waar het is ingevuld|
De opmerking erbij is dan niet meer te zien.|De {0} opmerkingen erbij zijn dan niet meer te zien.|De taak op het Board blijft.|Ze hebben dit nodig. Verplaats of verwijder ze eerst.|Wordt mee verwijderd.|Blijft, met “{0}” leeg.|Blijft zoals het is en noemt dit nog.|Je kunt het meteen daarna ongedaan maken.|Behouden|Alle {0} verwijderen|{0} kan nog niet worden verwijderd|{0} verwijderen?|
Voordat het klaar is|{0} van {1} gedaan|Stap toevoegen|Toevoegen|Wat eerst gedaan moet worden|Eerst nog te doen: {0}|Afronden`,
  sv: `{0} utan namn|Tillbaka|Stäng|och {0} till|Inget annat är ifyllt ännu.|1 kommentar|{0} kommentarer|Kommentera|Lämna över till en kollega…|Historik|Redigera|
Det gick inte att spara. Försök igen.|Välj filer|Välj en fil|Ersätt|Lägger till fil {0} av {1}|En som har tagits bort|Ett ögonblick: filen läggs fortfarande till.|
Den finns inte längre i appen.|Borttagen: {0}|
Hos ditt team|På Board: {0}|På Board: {0}, hos {1}|Väntar på godkännande|Väntar på godkännande från {0}|Någon|{0} godkände det|{0} bad om ändringar|Öppna uppgiften|Lägg till på Board|
Arkivera|Ta tillbaka|Arkiverad {0}|Arkiverad av {0} {1}|
Svara…|{0} har inte svarat än|Ändrat sedan det godkändes.|{0} där det skrevs|
Kommentaren till den syns inte längre.|De {0} kommentarerna till den syns inte längre.|Uppgiften på Board finns kvar.|De behöver den. Flytta eller ta bort dem först.|Tas bort samtidigt.|Finns kvar, med ”{0}” tomt.|Finns kvar som förut och nämner den fortfarande.|Du kan ångra direkt efteråt.|Behåll|Ta bort alla {0}|{0} kan inte tas bort än|Ta bort {0}?|
Innan det är klart|{0} av {1} klara|Lägg till ett steg|Lägg till|Vad som måste göras först|Kvar att göra först: {0}|Slutför`,
  pl: `{0} bez nazwy|Wstecz|Zamknij|i jeszcze {0}|Nic więcej nie zostało jeszcze wypełnione.|1 komentarz|Komentarze: {0}|Skomentuj|Przekaż osobie z zespołu…|Historia|Edytuj|
Nie udało się zapisać. Spróbuj ponownie.|Wybierz pliki|Wybierz plik|Zastąp|Dodawanie pliku {0} z {1}|Usunięta pozycja|Chwileczkę: plik jest jeszcze dodawany.|
Nie ma już tego w tej aplikacji.|Usunięto: {0}|
W zespole|Na Board: {0}|Na Board: {0}, osoba: {1}|Czeka na zatwierdzenie|Czeka na zatwierdzenie, osoba: {0}|Ktoś|Zatwierdzone, osoba: {0}|Prośba o zmiany, osoba: {0}|Otwórz zadanie|Dodaj do Board|
Archiwizuj|Przywróć z archiwum|W archiwum od: {0}|Archiwizacja: {0}, {1}|
Odpowiedz…|Jeszcze bez odpowiedzi, osoba: {0}|Zmienione po zatwierdzeniu.|{0} tam, gdzie to zapisano|
Komentarz do tego nie będzie już widoczny.|Komentarze do tego ({0}) nie będą już widoczne.|Zadanie na Board zostaje.|To jest im potrzebne. Najpierw je przenieś lub usuń.|Zostanie usunięte razem.|Zostaje, pole „{0}” będzie puste.|Zostaje bez zmian i nadal to wymienia.|Zaraz potem możesz to cofnąć.|Zachowaj|Usuń wszystko ({0})|{0}: jeszcze nie można usunąć|Usunąć {0}?|
Przed zakończeniem|Zrobione: {0} z {1}|Dodaj krok|Dodaj|Co trzeba zrobić najpierw|Najpierw do zrobienia: {0}|Zakończ`,
  tr: `Adsız {0}|Geri|Kapat|ve {0} tane daha|Henüz başka bir şey doldurulmadı.|1 yorum|{0} yorum|Yorum yap|Bir ekip arkadaşına devret…|Geçmiş|Düzenle|
Kaydedilemedi. Tekrar deneyin.|Dosyaları seç|Dosya seç|Değiştir|Dosya ekleniyor: {0} / {1}|Silinmiş bir kayıt|Bir dakika: dosya hâlâ ekleniyor.|
Artık bu uygulamada değil.|Silindi: {0}|
Ekibinle|Board’da: {0}|Board’da: {0}, sorumlu: {1}|Onay bekliyor|Onayı beklenen: {0}|Biri|{0} onayladı|{0} değişiklik istedi|Görevini aç|Board’a ekle|
Arşivle|Geri getir|Arşivlenme: {0}|Arşivleyen: {0}, {1}|
Yanıtla…|{0} henüz yanıtlamadı|Onaylandıktan sonra değiştirildi.|Yazıldığı yerde {0}|
Yorumu artık görünmez.|{0} yorumu artık görünmez.|Board’daki görevi kalır.|Buna ihtiyaçları var. Önce onları taşıyın veya kaldırın.|Bununla birlikte kaldırılır.|Kalır, “{0}” boş olur.|Olduğu gibi kalır ve bunu anmaya devam eder.|Hemen ardından geri alabilirsiniz.|Kalsın|Tümünü kaldır ({0})|{0} henüz kaldırılamaz|{0} kaldırılsın mı?|
Bitirmeden önce|{0} / {1} tamamlandı|Adım ekle|Ekle|Önce ne yapılmalı|Önce yapılacaklar: {0}|Bitir`,
  ru: `{0} без названия|Назад|Закрыть|и ещё {0}|Больше пока ничего не заполнено.|1 комментарий|Комментарии: {0}|Комментировать|Передать коллеге…|История|Изменить|
Не удалось сохранить. Попробуйте ещё раз.|Выбрать файлы|Выбрать файл|Заменить|Добавляется файл {0} из {1}|Удалённая запись|Минуту: файл ещё добавляется.|
Этого больше нет в приложении.|Удалено: {0}|
У вашей команды|На Board: {0}|На Board: {0}, у кого: {1}|Ждёт одобрения|Ждёт одобрения: {0}|Кто-то|Одобрено: {0}|Нужны изменения: {0}|Открыть задачу|Добавить на Board|
В архив|Вернуть из архива|В архиве с: {0}|В архиве: {0}, {1}|
Ответить…|Ещё нет ответа: {0}|Изменено после одобрения.|{0} там, где это записали|
Комментарий к записи больше не будет виден.|Комментарии к записи ({0}) больше не будут видны.|Задача на Board останется.|Им это нужно. Сначала перенесите или удалите их.|Удалится вместе с записью.|Останется, поле «{0}» будет пустым.|Останется как есть и по-прежнему будет это упоминать.|Сразу после этого удаление можно отменить.|Оставить|Удалить всё ({0})|{0}: пока нельзя удалить|Удалить {0}?|
Перед завершением|Сделано: {0} из {1}|Добавить шаг|Добавить|Что нужно сделать сначала|Сначала нужно сделать: {0}|Завершить`,
  id: `{0} tanpa nama|Kembali|Tutup|dan {0} lagi|Belum ada lagi yang diisi.|1 komentar|{0} komentar|Komentari|Serahkan ke rekan tim…|Riwayat|Edit|
Tidak dapat disimpan. Coba lagi.|Pilih file|Pilih file|Ganti|Menambahkan file {0} dari {1}|Yang sudah dihapus|Tunggu sebentar: file masih ditambahkan.|
Sudah tidak ada di aplikasi ini.|Sudah dihapus: {0}|
Bersama tim Anda|Di Board: {0}|Di Board: {0}, oleh {1}|Menunggu persetujuan|Menunggu persetujuan dari {0}|Seseorang|{0} menyetujuinya|{0} meminta perubahan|Buka tugasnya|Tambahkan ke Board|
Arsipkan|Kembalikan|Diarsipkan pada {0}|Diarsipkan oleh {0} pada {1}|
Jawab…|{0} belum menjawab|Diubah setelah disetujui.|{0} di tempat ini ditulis|
Komentarnya tidak akan terlihat lagi.|{0} komentarnya tidak akan terlihat lagi.|Tugasnya di Board tetap ada.|Semua ini memerlukannya. Pindahkan atau hapus dulu.|Ikut dihapus.|Tetap ada, “{0}” menjadi kosong.|Tetap seperti semula dan masih menyebutnya.|Anda bisa mengurungkannya tepat setelahnya.|Simpan saja|Hapus semua ({0})|{0} belum bisa dihapus|Hapus {0}?|
Sebelum diselesaikan|{0} dari {1} selesai|Tambah langkah|Tambah|Apa yang harus dilakukan dulu|Masih harus dilakukan dulu: {0}|Selesaikan`,
  vi: `{0} chưa có tên|Quay lại|Đóng|và {0} mục nữa|Chưa điền thêm gì khác.|1 bình luận|{0} bình luận|Bình luận|Giao cho đồng nghiệp…|Lịch sử|Sửa|
Không lưu được. Hãy thử lại.|Chọn các tệp|Chọn một tệp|Thay thế|Đang thêm tệp {0} trên {1}|Một mục đã bị xóa|Chờ một chút: tệp vẫn đang được thêm.|
Mục này không còn trong ứng dụng.|Đã xóa: {0}|
Với nhóm của bạn|Trên Board: {0}|Trên Board: {0}, do {1} làm|Đang chờ duyệt|Đang chờ {0} duyệt|Ai đó|{0} đã duyệt|{0} yêu cầu chỉnh sửa|Mở công việc|Thêm vào Board|
Lưu trữ|Đưa trở lại|Đã lưu trữ ngày {0}|{0} đã lưu trữ ngày {1}|
Trả lời…|{0} chưa trả lời|Đã thay đổi sau khi được duyệt.|{0} ở nơi đã ghi|
Bình luận của mục này sẽ không còn hiển thị.|{0} bình luận của mục này sẽ không còn hiển thị.|Công việc trên Board vẫn còn.|Chúng cần mục này. Hãy chuyển hoặc xóa chúng trước.|Bị xóa cùng.|Vẫn còn, “{0}” sẽ trống.|Giữ nguyên và vẫn nhắc đến mục này.|Bạn có thể hoàn tác ngay sau đó.|Giữ lại|Xóa tất cả {0}|Chưa thể xóa {0}|Xóa {0}?|
Trước khi hoàn tất|Đã xong {0} trên {1}|Thêm bước|Thêm|Việc cần làm trước|Còn phải làm trước: {0}|Hoàn tất`,
  hi: `बिना नाम: {0}|वापस|बंद करें|और {0}|अभी और कुछ नहीं भरा गया है।|1 टिप्पणी|{0} टिप्पणियाँ|टिप्पणी करें|टीम के साथी को सौंपें…|इतिहास|संपादित करें|
यह सहेजा नहीं जा सका। फिर कोशिश करें।|फ़ाइलें चुनें|फ़ाइल चुनें|बदलें|फ़ाइल जोड़ी जा रही है: {1} में से {0}|एक हटाई गई प्रविष्टि|एक पल रुकें: फ़ाइल अभी जोड़ी जा रही है।|
यह अब इस ऐप में नहीं है।|हटाया गया: {0}|
आपकी टीम के साथ|Board पर: {0}|Board पर: {0}, जिनके पास: {1}|मंज़ूरी का इंतज़ार है|{0} की मंज़ूरी का इंतज़ार है|कोई|{0} ने मंज़ूरी दी|{0} ने बदलाव माँगे|इसका काम खोलें|Board में जोड़ें|
संग्रहित करें|वापस लाएं|संग्रहित: {0}|संग्रहित: {0}, {1}|
जवाब दें…|{0} ने अभी जवाब नहीं दिया है|मंज़ूरी के बाद इसमें बदलाव हुआ है।|जहाँ लिखा गया, वहाँ {0}|
इसकी टिप्पणी फिर दिखाई नहीं देगी।|इसकी {0} टिप्पणियाँ फिर दिखाई नहीं देंगी।|Board पर इसका काम बना रहेगा।|इन्हें इसकी ज़रूरत है। पहले इन्हें बदलें या हटाएँ।|इसके साथ हट जाएगा।|बना रहेगा, “{0}” खाली हो जाएगा।|जैसा है वैसा रहेगा और इसका नाम बना रहेगा।|इसे तुरंत बाद वापस ला सकते हैं।|रहने दें|सभी {0} हटाएँ|{0} अभी हटाया नहीं जा सकता|{0} को हटाएँ?|
पूरा करने से पहले|{1} में से {0} पूरे|चरण जोड़ें|जोड़ें|पहले क्या करना है|पहले यह करना बाकी है: {0}|पूरा करें`,
  ta: `பெயரில்லாத {0}|பின்செல்|மூடு|மேலும் {0}|வேறு எதுவும் இன்னும் நிரப்பப்படவில்லை.|1 கருத்து|{0} கருத்துகள்|கருத்து சொல்|குழுவில் ஒருவரிடம் ஒப்படை…|வரலாறு|திருத்து|
சேமிக்க முடியவில்லை. மீண்டும் முயலவும்.|கோப்புகளைத் தேர்ந்தெடு|கோப்பைத் தேர்ந்தெடு|மாற்று|கோப்பு சேர்க்கப்படுகிறது: {1} இல் {0}|நீக்கப்பட்ட ஒன்று|சற்று பொறுங்கள்: கோப்பு இன்னும் சேர்க்கப்படுகிறது.|
இது இப்போது இந்தச் செயலியில் இல்லை.|நீக்கப்பட்டது: {0}|
உங்கள் குழுவுடன்|Board இல்: {0}|Board இல்: {0}, பொறுப்பு: {1}|ஒப்புதலுக்குக் காத்திருக்கிறது|ஒப்புதலுக்குக் காத்திருக்கிறது: {0}|ஒருவர்|{0} ஒப்புதல் அளித்தார்|{0} மாற்றங்கள் கேட்டார்|இதன் பணியைத் திற|Board இல் சேர்|
காப்பகப்படுத்து|மீண்டும் கொண்டுவா|காப்பகத்தில்: {0}|காப்பகத்தில்: {0}, {1}|
பதிலளி…|{0} இன்னும் பதிலளிக்கவில்லை|ஒப்புதலுக்குப் பிறகு இது மாற்றப்பட்டது.|எழுதப்பட்ட இடத்தில் {0}|
இதன் கருத்து இனி தெரியாது.|இதன் {0} கருத்துகள் இனி தெரியாது.|Board இல் உள்ள இதன் பணி இருக்கும்.|இவற்றுக்கு இது தேவை. முதலில் அவற்றை மாற்றவும் அல்லது நீக்கவும்.|இதனுடன் நீக்கப்படும்.|இருக்கும், “{0}” காலியாகும்.|அப்படியே இருக்கும், இதன் பெயரும் இருக்கும்.|உடனே பிறகு செயல்தவிர்க்கலாம்.|வைத்திரு|அனைத்தையும் நீக்கு ({0})|{0} ஐ இப்போது நீக்க முடியாது|{0} ஐ நீக்கவா?|
முடிப்பதற்கு முன்|{1} இல் {0} முடிந்தது|படியைச் சேர்|சேர்|முதலில் செய்ய வேண்டியது|முதலில் செய்ய வேண்டியவை: {0}|முடி`,
  te: `పేరు లేని {0}|వెనుకకు|మూసివేయి|ఇంకా {0}|ఇంకేమీ ఇంకా నింపలేదు.|1 వ్యాఖ్య|{0} వ్యాఖ్యలు|వ్యాఖ్యానించు|బృందంలో ఒకరికి అప్పగించు…|చరిత్ర|సవరించు|
సేవ్ చేయడం కుదరలేదు. మళ్లీ ప్రయత్నించండి.|ఫైళ్లను ఎంచుకోండి|ఫైల్‌ను ఎంచుకోండి|మార్చు|ఫైల్ జోడిస్తోంది: {1} లో {0}|తొలగించినది|ఒక్క క్షణం: ఫైల్ ఇంకా జోడిస్తోంది.|
ఇది ఇప్పుడు ఈ యాప్‌లో లేదు.|తొలగించబడింది: {0}|
మీ బృందంతో|Board లో: {0}|Board లో: {0}, బాధ్యత: {1}|ఆమోదం కోసం వేచి ఉంది|ఆమోదం కోసం వేచి ఉంది: {0}|ఎవరో|{0} ఆమోదించారు|{0} మార్పులు అడిగారు|దీని పనిని తెరువు|Board కు జోడించు|
ఆర్కైవ్ చేయండి|తిరిగి తీసుకురండి|ఆర్కైవ్‌లో: {0}|ఆర్కైవ్‌లో: {0}, {1}|
సమాధానం ఇవ్వు…|{0} ఇంకా సమాధానం ఇవ్వలేదు|ఆమోదం తర్వాత ఇది మారింది.|రాసిన చోట {0}|
దీని వ్యాఖ్య ఇక కనిపించదు.|దీని {0} వ్యాఖ్యలు ఇక కనిపించవు.|Board లోని దీని పని ఉంటుంది.|వీటికి ఇది అవసరం. ముందు వాటిని మార్చండి లేదా తొలగించండి.|దీనితో పాటు తొలగించబడుతుంది.|ఉంటుంది, “{0}” ఖాళీ అవుతుంది.|ఉన్నట్లే ఉంటుంది, దీని పేరు కూడా ఉంటుంది.|వెంటనే తర్వాత దీన్ని రద్దు చేయవచ్చు.|ఉంచు|అన్నీ తొలగించు ({0})|{0} ను ఇంకా తొలగించలేరు|{0} ను తొలగించాలా?|
పూర్తి చేయడానికి ముందు|{1} లో {0} పూర్తయ్యాయి|దశను జోడించు|జోడించు|ముందుగా ఏమి చేయాలి|ముందుగా చేయాల్సినవి: {0}|పూర్తి చేయి`,
  ar: `{0} بلا اسم|رجوع|إغلاق|و{0} أخرى|لم يُملأ أي شيء آخر بعد.|تعليق واحد|التعليقات: {0}|تعليق|تسليم إلى زميل…|السجل|تعديل|
تعذّر الحفظ. حاول مرة أخرى.|اختيار ملفات|اختيار ملف|استبدال|جارٍ إضافة الملف {0} من {1}|عنصر محذوف|لحظة: ما زال الملف قيد الإضافة.|
لم يعد موجودًا في هذا التطبيق.|تم الحذف: {0}|
مع فريقك|على Board: {0}|على Board: {0}، لدى {1}|بانتظار الموافقة|بانتظار موافقة {0}|أحد الأشخاص|تمت الموافقة من {0}|طُلبت تعديلات من {0}|فتح المهمة|إضافة إلى Board|
أرشفة|إعادة من الأرشيف|في الأرشيف منذ {0}|في الأرشيف: {0}، {1}|
الرد…|لم يصل رد من {0} بعد|تم تغييره بعد الموافقة.|{0} حيث كُتب|
لن يظهر التعليق عليه بعد ذلك.|لن تظهر التعليقات عليه بعد ذلك ({0}).|تبقى مهمته على Board.|هذه تحتاج إليه. انقلها أو أزلها أولًا.|يُزال معه.|يبقى، ويصبح «{0}» فارغًا.|يبقى كما هو ويظل يذكره.|يمكنك التراجع بعد ذلك مباشرة.|إبقاء|إزالة الكل ({0})|لا يمكن إزالة {0} بعد|إزالة {0}؟|
قبل الإنهاء|تم {0} من {1}|إضافة خطوة|إضافة|ما الذي يجب فعله أولاً|المتبقي أولاً: {0}|إنهاء`,
  ja: `名前のない{0}|戻る|閉じる|ほか {0} 件|ほかにはまだ何も入力されていません。|コメント 1 件|コメント {0} 件|コメントする|メンバーに引き継ぐ…|履歴|編集|
保存できませんでした。もう一度お試しください。|ファイルを選択|ファイルを選択|置き換える|ファイルを追加中（{0} / {1}）|削除された項目|お待ちください。ファイルを追加しています。|
このアプリにはもうありません。|削除されました: {0}|
チームとの連携|Board: {0}|Board: {0}（担当: {1}）|承認待ち|{0} の承認待ち|誰か|{0} が承認しました|{0} が変更を求めています|タスクを開く|Board に追加|
アーカイブ|元の一覧に戻す|アーカイブ日: {0}|アーカイブ: {0}、{1}|
回答する…|{0} はまだ回答していません|承認後に変更されました。|入力した場所では {0}|
コメントは表示されなくなります。|コメント {0} 件は表示されなくなります。|Board のタスクは残ります。|これが必要です。先に移すか削除してください。|一緒に削除されます。|残りますが、「{0}」は空になります。|そのまま残り、この名前も残ります。|直後なら元に戻せます。|残す|{0} 件すべてを削除|{0} はまだ削除できません|{0} を削除しますか?|
完了する前に|{1} 件中 {0} 件完了|手順を追加|追加|先にすること|先にすることが残っています: {0}|完了にする`,
  ko: `이름 없는 {0}|뒤로|닫기|외 {0}개|아직 입력된 다른 내용이 없습니다.|댓글 1개|댓글 {0}개|댓글 달기|팀원에게 넘기기…|기록|수정|
저장하지 못했습니다. 다시 시도해 주세요.|파일 선택|파일 선택|바꾸기|파일 추가 중: {0}/{1}|삭제된 항목|잠시만요. 파일을 아직 추가하는 중입니다.|
이 앱에 더 이상 없습니다.|삭제됨: {0}|
팀과 함께|Board: {0}|Board: {0}, 담당: {1}|승인 대기 중|{0} 님의 승인 대기 중|누군가|{0} 님이 승인했습니다|{0} 님이 변경을 요청했습니다|작업 열기|Board에 추가|
보관|다시 가져오기|보관일: {0}|보관: {0}, {1}|
답변하기…|{0} 님이 아직 답변하지 않았습니다|승인 후 변경되었습니다.|작성한 곳에서는 {0}|
댓글이 더 이상 보이지 않습니다.|댓글 {0}개가 더 이상 보이지 않습니다.|Board의 작업은 남습니다.|이 항목이 필요합니다. 먼저 옮기거나 삭제하세요.|함께 삭제됩니다.|남지만 “{0}” 항목이 비게 됩니다.|그대로 남으며 이 이름도 남습니다.|삭제 직후에 되돌릴 수 있습니다.|그대로 두기|{0}개 모두 삭제|{0}: 아직 삭제할 수 없음|{0} 항목을 삭제할까요?|
완료하기 전에|{1}개 중 {0}개 완료|단계 추가|추가|먼저 해야 할 일|먼저 할 일이 남았습니다: {0}|완료`,
  zh: `未命名的{0}|返回|关闭|还有 {0} 项|其他内容尚未填写。|1 条评论|{0} 条评论|评论|交给团队成员…|历史记录|编辑|
无法保存，请重试。|选择文件|选择文件|替换|正在添加文件 {0}/{1}|已删除的一项|请稍候：文件仍在添加中。|
它已不在此应用中。|已删除：{0}|
与团队相关|在 Board 上：{0}|在 Board 上：{0}，负责人：{1}|等待批准|等待 {0} 批准|某人|{0} 已批准|{0} 要求修改|打开对应任务|添加到 Board|
归档|移回列表|归档于 {0}|由 {0} 归档于 {1}|
回答…|{0} 尚未回答|批准后有改动。|填写地时间：{0}|
它的评论将不再显示。|它的 {0} 条评论将不再显示。|Board 上的任务会保留。|它们需要这一项。请先移动或删除它们。|随之一起删除。|会保留，“{0}”变为空。|保持不变，仍会提到它。|删除后可以立即撤销。|保留|全部删除（{0} 项）|{0} 暂时无法删除|删除 {0}？|
完成之前|已完成 {0}/{1}|添加步骤|添加|需要先做什么|还需先完成：{0}|完成`,
};

/** The window's English texts with those of the language `code`, and the sentences of a table that cannot keep something. */
export interface WindowWords {
  words: Record<string, string>;
  errors: ReadonlyArray<readonly [string, string]>;
}

/** Nothing for English, and for a language Mini has no list of. */
export function windowWords(code: string): WindowWords | null {
  const kit = wordsOf(code), said = SAID[code]?.split(/\|\n?/);
  if (!kit || !said) return null;
  const k = (en: string) => kit.words.get(en) ?? en;
  return {
    errors: kit.errors,
    words: {
      ...Object.fromEntries(WINDOW_WORDS.map((w, i) => [w, said[i] ?? w])),
      ...Object.fromEntries(["Yes", "No", "Remove", "Add more", "Adding the file", "None", "Save", "Cancel", "Start over", "Archived", ...REPEAT_OPTIONS, ...LONG_WORDS].map((w) => [w, k(w)])),
      "Open {0}": `${k("Open ")}{0}`,
      "Edit {0}": `${k("Edit ")}{0}`,
      "Remove the {0}": `${k("Remove the ")}{0}`,
      "Remove the file {0}": `${k("Remove the ")}{0}`,
      "Choose {0}": k("Choose"),
      "Finish the {0}, or clear it.": `${k("Finish the ")}{0}${k(", or clear it.")}`,
      "Changed meanwhile to “{0}”. Saving puts yours back.": `${k("Changed meanwhile")}${k(" to ")}“{0}”${k(". Saving puts yours back.")}`,
      "Changed meanwhile. It is empty there. Saving puts yours back.": `${k("Changed meanwhile")}${k(". It is empty there")}${k(". Saving puts yours back.")}`,
      "Your draft from {0} is back. Only you see it.": `${k("Your draft from ")}{0}${k(" is back. Only you see it.")}`,
      "It was “{0}” before.": `${k(" It was “").trimStart()}{0}${k("” before.")}`,
      "Some of this does not fit what is asked for now. It can stay as it is.": k("Some of this does not fit what is asked for now. It can stay as it is."),
      "Separate them with commas": k("Separate with commas"),
      "The {0} can hold up to {1} files, so not all of them were added.": `${k("The ")}{0}${k(" can hold up to ")}{1}${k(" files, so not all of them were added.")}`,
    },
  };
}
export const WINDOW_LANGUAGES: readonly string[] = Object.keys(SAID);
export const WINDOW_TEXTS = WINDOW_WORDS;
