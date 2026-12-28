// What the window Mini draws around one record of a made app says (openRecord.ts), in the language of the app. It stands over the app's
// own page, so it speaks that page's language. What the app's forms say too is taken from their list (words.ts); the rest is here.
// `{0}` and `{1}` are the person's words or a number. A language without a list keeps the English text. Pure.
import { REPEAT_OPTIONS } from "@mini/types/recordRepeat";
import { wordsOf } from "./words";

const WINDOW_WORDS: readonly string[] = `{0} without a name|Back|Close|and {0} more|Nothing else is filled in yet.|1 comment|{0} comments|Comment|Hand to a teammate…|History|Edit|
That could not be saved. Try again.|Choose files|Choose a file|Replace|Adding file {0} of {1}|One that was deleted|Wait a moment: the file is still being added.|
It is no longer in this app.|That {0} was deleted`.split(/\|\n?/);

// Each in the order of WINDOW_WORDS.
const SAID: Readonly<Record<string, string>> = {
  de: `{0} ohne Namen|Zurück|Schließen|und {0} weitere|Sonst ist noch nichts ausgefüllt.|1 Kommentar|{0} Kommentare|Kommentieren|An ein Teammitglied übergeben…|Verlauf|Bearbeiten|
Das konnte nicht gespeichert werden. Bitte noch einmal versuchen.|Dateien auswählen|Datei auswählen|Ersetzen|Datei {0} von {1} wird hinzugefügt|Ein gelöschter Eintrag|Einen Moment: Die Datei wird noch hinzugefügt.|
Der Eintrag ist nicht mehr in dieser App.|Gelöscht: {0}`,
  fr: `{0} sans nom|Retour|Fermer|et {0} de plus|Rien d’autre n’est encore rempli.|1 commentaire|{0} commentaires|Commenter|Confier à un collègue…|Historique|Modifier|
L’enregistrement a échoué. Réessayez.|Choisir des fichiers|Choisir un fichier|Remplacer|Ajout du fichier {0} sur {1}|Un élément supprimé|Un instant : le fichier est en cours d’ajout.|
Cet élément n’est plus dans l’application.|Élément supprimé : {0}`,
  es: `{0} sin nombre|Atrás|Cerrar|y {0} más|Todavía no hay nada más rellenado.|1 comentario|{0} comentarios|Comentar|Pasar a un compañero…|Historial|Editar|
No se pudo guardar. Inténtalo de nuevo.|Elegir archivos|Elegir un archivo|Reemplazar|Añadiendo el archivo {0} de {1}|Uno que se eliminó|Un momento: el archivo aún se está añadiendo.|
Ya no está en esta aplicación.|Se eliminó: {0}`,
  pt: `{0} sem nome|Voltar|Fechar|e mais {0}|Nada mais foi preenchido ainda.|1 comentário|{0} comentários|Comentar|Passar para um colega…|Histórico|Editar|
Não foi possível salvar. Tente de novo.|Escolher arquivos|Escolher um arquivo|Substituir|Adicionando o arquivo {0} de {1}|Um que foi excluído|Um momento: o arquivo ainda está sendo adicionado.|
Não está mais neste aplicativo.|Excluído: {0}`,
  it: `{0} senza nome|Indietro|Chiudi|e altri {0}|Nient’altro è ancora compilato.|1 commento|{0} commenti|Commenta|Passa a un collega…|Cronologia|Modifica|
Salvataggio non riuscito. Riprova.|Scegli i file|Scegli un file|Sostituisci|Aggiunta del file {0} di {1}|Un elemento eliminato|Un momento: il file è ancora in fase di aggiunta.|
Non è più in questa app.|Eliminato: {0}`,
  nl: `{0} zonder naam|Terug|Sluiten|en nog {0}|Verder is er nog niets ingevuld.|1 opmerking|{0} opmerkingen|Reageren|Overdragen aan een teamgenoot…|Geschiedenis|Bewerken|
Opslaan is niet gelukt. Probeer het opnieuw.|Bestanden kiezen|Een bestand kiezen|Vervangen|Bestand {0} van {1} wordt toegevoegd|Een verwijderd item|Een moment: het bestand wordt nog toegevoegd.|
Het staat niet meer in deze app.|Verwijderd: {0}`,
  sv: `{0} utan namn|Tillbaka|Stäng|och {0} till|Inget annat är ifyllt ännu.|1 kommentar|{0} kommentarer|Kommentera|Lämna över till en kollega…|Historik|Redigera|
Det gick inte att spara. Försök igen.|Välj filer|Välj en fil|Ersätt|Lägger till fil {0} av {1}|En som har tagits bort|Ett ögonblick: filen läggs fortfarande till.|
Den finns inte längre i appen.|Borttagen: {0}`,
  pl: `{0} bez nazwy|Wstecz|Zamknij|i jeszcze {0}|Nic więcej nie zostało jeszcze wypełnione.|1 komentarz|Komentarze: {0}|Skomentuj|Przekaż osobie z zespołu…|Historia|Edytuj|
Nie udało się zapisać. Spróbuj ponownie.|Wybierz pliki|Wybierz plik|Zastąp|Dodawanie pliku {0} z {1}|Usunięta pozycja|Chwileczkę: plik jest jeszcze dodawany.|
Nie ma już tego w tej aplikacji.|Usunięto: {0}`,
  tr: `Adsız {0}|Geri|Kapat|ve {0} tane daha|Henüz başka bir şey doldurulmadı.|1 yorum|{0} yorum|Yorum yap|Bir ekip arkadaşına devret…|Geçmiş|Düzenle|
Kaydedilemedi. Tekrar deneyin.|Dosyaları seç|Dosya seç|Değiştir|Dosya ekleniyor: {0} / {1}|Silinmiş bir kayıt|Bir dakika: dosya hâlâ ekleniyor.|
Artık bu uygulamada değil.|Silindi: {0}`,
  ru: `{0} без названия|Назад|Закрыть|и ещё {0}|Больше пока ничего не заполнено.|1 комментарий|Комментарии: {0}|Комментировать|Передать коллеге…|История|Изменить|
Не удалось сохранить. Попробуйте ещё раз.|Выбрать файлы|Выбрать файл|Заменить|Добавляется файл {0} из {1}|Удалённая запись|Минуту: файл ещё добавляется.|
Этого больше нет в приложении.|Удалено: {0}`,
  id: `{0} tanpa nama|Kembali|Tutup|dan {0} lagi|Belum ada lagi yang diisi.|1 komentar|{0} komentar|Komentari|Serahkan ke rekan tim…|Riwayat|Edit|
Tidak dapat disimpan. Coba lagi.|Pilih file|Pilih file|Ganti|Menambahkan file {0} dari {1}|Yang sudah dihapus|Tunggu sebentar: file masih ditambahkan.|
Sudah tidak ada di aplikasi ini.|Sudah dihapus: {0}`,
  vi: `{0} chưa có tên|Quay lại|Đóng|và {0} mục nữa|Chưa điền thêm gì khác.|1 bình luận|{0} bình luận|Bình luận|Giao cho đồng nghiệp…|Lịch sử|Sửa|
Không lưu được. Hãy thử lại.|Chọn các tệp|Chọn một tệp|Thay thế|Đang thêm tệp {0} trên {1}|Một mục đã bị xóa|Chờ một chút: tệp vẫn đang được thêm.|
Mục này không còn trong ứng dụng.|Đã xóa: {0}`,
  hi: `बिना नाम: {0}|वापस|बंद करें|और {0}|अभी और कुछ नहीं भरा गया है।|1 टिप्पणी|{0} टिप्पणियाँ|टिप्पणी करें|टीम के साथी को सौंपें…|इतिहास|संपादित करें|
यह सहेजा नहीं जा सका। फिर कोशिश करें।|फ़ाइलें चुनें|फ़ाइल चुनें|बदलें|फ़ाइल जोड़ी जा रही है: {1} में से {0}|एक हटाई गई प्रविष्टि|एक पल रुकें: फ़ाइल अभी जोड़ी जा रही है।|
यह अब इस ऐप में नहीं है।|हटाया गया: {0}`,
  ta: `பெயரில்லாத {0}|பின்செல்|மூடு|மேலும் {0}|வேறு எதுவும் இன்னும் நிரப்பப்படவில்லை.|1 கருத்து|{0} கருத்துகள்|கருத்து சொல்|குழுவில் ஒருவரிடம் ஒப்படை…|வரலாறு|திருத்து|
சேமிக்க முடியவில்லை. மீண்டும் முயலவும்.|கோப்புகளைத் தேர்ந்தெடு|கோப்பைத் தேர்ந்தெடு|மாற்று|கோப்பு சேர்க்கப்படுகிறது: {1} இல் {0}|நீக்கப்பட்ட ஒன்று|சற்று பொறுங்கள்: கோப்பு இன்னும் சேர்க்கப்படுகிறது.|
இது இப்போது இந்தச் செயலியில் இல்லை.|நீக்கப்பட்டது: {0}`,
  te: `పేరు లేని {0}|వెనుకకు|మూసివేయి|ఇంకా {0}|ఇంకేమీ ఇంకా నింపలేదు.|1 వ్యాఖ్య|{0} వ్యాఖ్యలు|వ్యాఖ్యానించు|బృందంలో ఒకరికి అప్పగించు…|చరిత్ర|సవరించు|
సేవ్ చేయడం కుదరలేదు. మళ్లీ ప్రయత్నించండి.|ఫైళ్లను ఎంచుకోండి|ఫైల్‌ను ఎంచుకోండి|మార్చు|ఫైల్ జోడిస్తోంది: {1} లో {0}|తొలగించినది|ఒక్క క్షణం: ఫైల్ ఇంకా జోడిస్తోంది.|
ఇది ఇప్పుడు ఈ యాప్‌లో లేదు.|తొలగించబడింది: {0}`,
  ar: `{0} بلا اسم|رجوع|إغلاق|و{0} أخرى|لم يُملأ أي شيء آخر بعد.|تعليق واحد|التعليقات: {0}|تعليق|تسليم إلى زميل…|السجل|تعديل|
تعذّر الحفظ. حاول مرة أخرى.|اختيار ملفات|اختيار ملف|استبدال|جارٍ إضافة الملف {0} من {1}|عنصر محذوف|لحظة: ما زال الملف قيد الإضافة.|
لم يعد موجودًا في هذا التطبيق.|تم الحذف: {0}`,
  ja: `名前のない{0}|戻る|閉じる|ほか {0} 件|ほかにはまだ何も入力されていません。|コメント 1 件|コメント {0} 件|コメントする|メンバーに引き継ぐ…|履歴|編集|
保存できませんでした。もう一度お試しください。|ファイルを選択|ファイルを選択|置き換える|ファイルを追加中（{0} / {1}）|削除された項目|お待ちください。ファイルを追加しています。|
このアプリにはもうありません。|削除されました: {0}`,
  ko: `이름 없는 {0}|뒤로|닫기|외 {0}개|아직 입력된 다른 내용이 없습니다.|댓글 1개|댓글 {0}개|댓글 달기|팀원에게 넘기기…|기록|수정|
저장하지 못했습니다. 다시 시도해 주세요.|파일 선택|파일 선택|바꾸기|파일 추가 중: {0}/{1}|삭제된 항목|잠시만요. 파일을 아직 추가하는 중입니다.|
이 앱에 더 이상 없습니다.|삭제됨: {0}`,
  zh: `未命名的{0}|返回|关闭|还有 {0} 项|其他内容尚未填写。|1 条评论|{0} 条评论|评论|交给团队成员…|历史记录|编辑|
无法保存，请重试。|选择文件|选择文件|替换|正在添加文件 {0}/{1}|已删除的一项|请稍候：文件仍在添加中。|
它已不在此应用中。|已删除：{0}`,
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
      ...Object.fromEntries(["Yes", "No", "Remove", "Add more", "Adding the file", "None", "Save", "Cancel", "Start over", ...REPEAT_OPTIONS].map((w) => [w, k(w)])),
      "Open {0}": `${k("Open ")}{0}`,
      "Edit {0}": `${k("Edit ")}{0}`,
      "Remove the {0}": `${k("Remove the ")}{0}`,
      "Remove the file {0}": `${k("Remove the ")}{0}`,
      "Choose {0}": k("Choose"),
      "Finish the {0}, or clear it.": `${k("Finish the ")}{0}${k(", or clear it.")}`,
      "Changed meanwhile to “{0}”. Saving puts yours back.": `${k("Changed meanwhile")}${k(" to ")}“{0}”${k(". Saving puts yours back.")}`,
      "Changed meanwhile. It is empty there. Saving puts yours back.": `${k("Changed meanwhile")}${k(". It is empty there")}${k(". Saving puts yours back.")}`,
      "Your draft from {0} is back. Only you see it.": `${k("Your draft from ")}{0}${k(" is back. Only you see it.")}`,
      "Separate them with commas": k("Separate with commas"),
      "The {0} can hold up to {1} files, so not all of them were added.": `${k("The ")}{0}${k(" can hold up to ")}{1}${k(" files, so not all of them were added.")}`,
    },
  };
}
export const WINDOW_LANGUAGES: readonly string[] = Object.keys(SAID);
export const WINDOW_TEXTS = WINDOW_WORDS;
