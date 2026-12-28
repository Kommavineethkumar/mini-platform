// Why a number or a date that a made app works out shows none, in the languages of words.ts besides English (records.ts `sums` has the
// English ones, docs/design/builder-worked-out.md). An app carries only its own. `{0}` is the names of the fields, as the app has them, so
// every text is right beside any name, one or several. Pure.
import { pageLanguage, wordsFor } from "./language";

/** What each text stands for, in this order. The last, which only some languages have, is what stands between two names in place of ", ". */
export const WORK_TEXTS = ["{0} is empty", "{0} is not kept here any more", "{0} is 0, and nothing can be divided by 0", "Nothing can be divided by 0", "The answer is too large", "That date is too far away"] as const;

const SAID: Readonly<Record<string, string>> = {
  de: "Noch kein Wert: {0}|Nicht mehr vorhanden: {0}|{0}: 0. Durch 0 kann man nicht teilen|Durch 0 kann man nicht teilen|Das Ergebnis ist zu groß|Das Datum liegt zu weit weg",
  fr: "Pas encore de valeur : {0}|N’existe plus : {0}|{0} : 0. On ne peut pas diviser par 0|On ne peut pas diviser par 0|Le résultat est trop grand|Cette date est trop éloignée",
  es: "Aún sin valor: {0}|Ya no existe: {0}|{0}: 0. No se puede dividir entre 0|No se puede dividir entre 0|El resultado es demasiado grande|Esa fecha queda demasiado lejos",
  pt: "Ainda sem valor: {0}|Não existe mais: {0}|{0}: 0. Não é possível dividir por 0|Não é possível dividir por 0|O resultado é grande demais|Essa data fica longe demais",
  it: "Ancora senza valore: {0}|Non esiste più: {0}|{0}: 0. Non si può dividere per 0|Non si può dividere per 0|Il risultato è troppo grande|La data è troppo lontana",
  nl: "Nog geen waarde: {0}|Bestaat niet meer: {0}|{0}: 0. Delen door 0 kan niet|Delen door 0 kan niet|De uitkomst is te groot|Die datum ligt te ver weg",
  sv: "Inget värde än: {0}|Finns inte längre: {0}|{0}: 0. Det går inte att dela med 0|Det går inte att dela med 0|Resultatet är för stort|Datumet ligger för långt bort",
  pl: "Jeszcze bez wartości: {0}|Już nie istnieje: {0}|{0}: 0. Nie można dzielić przez 0|Nie można dzielić przez 0|Wynik jest za duży|Ta data jest zbyt odległa",
  tr: "Henüz değer yok: {0}|Artık yok: {0}|{0}: 0. Sıfıra bölme yapılamaz|Sıfıra bölme yapılamaz|Sonuç çok büyük|Bu tarih çok uzak",
  ru: "Пока нет значения: {0}|Больше не существует: {0}|{0}: 0. На 0 делить нельзя|На 0 делить нельзя|Результат слишком большой|Эта дата слишком далеко",
  id: "Belum ada nilai: {0}|Sudah tidak ada: {0}|{0}: 0. Tidak bisa dibagi dengan 0|Tidak bisa dibagi dengan 0|Hasilnya terlalu besar|Tanggal itu terlalu jauh",
  vi: "Chưa có giá trị: {0}|Không còn nữa: {0}|{0}: 0. Không thể chia cho 0|Không thể chia cho 0|Kết quả quá lớn|Ngày đó quá xa",
  hi: "अभी कोई मान नहीं: {0}|अब मौजूद नहीं: {0}|{0}: 0. 0 से भाग नहीं दिया जा सकता|0 से भाग नहीं दिया जा सकता|परिणाम बहुत बड़ा है|यह तारीख बहुत दूर है",
  ta: "இன்னும் மதிப்பு இல்லை: {0}|இப்போது இல்லை: {0}|{0}: 0. 0 ஆல் வகுக்க முடியாது|0 ஆல் வகுக்க முடியாது|விடை மிகப் பெரியது|அந்தத் தேதி மிகத் தொலைவில் உள்ளது",
  te: "ఇంకా విలువ లేదు: {0}|ఇప్పుడు లేదు: {0}|{0}: 0. 0తో భాగించడం సాధ్యం కాదు|0తో భాగించడం సాధ్యం కాదు|ఫలితం చాలా పెద్దది|ఆ తేదీ చాలా దూరంలో ఉంది",
  ar: "لا توجد قيمة بعد: {0}|لم يعد موجودًا: {0}|{0}: 0. لا يمكن القسمة على 0|لا يمكن القسمة على 0|النتيجة كبيرة جدًا|هذا التاريخ بعيد جدًا|، ",
  ja: "まだ値がありません：{0}|もうありません：{0}|{0}：0。0 で割ることはできません|0 で割ることはできません|結果が大きすぎます|日付が遠すぎます|、",
  ko: "아직 값이 없음: {0}|더 이상 없음: {0}|{0}: 0. 0으로 나눌 수 없습니다|0으로 나눌 수 없습니다|결과가 너무 큽니다|날짜가 너무 멉니다",
  zh: "还没有值：{0}|已不存在：{0}|{0}：0。不能除以 0|不能除以 0|结果太大|日期太远|、",
};
export const WORK_LANGUAGES: readonly string[] = Object.keys(SAID);

/** The texts for the page `html`, for `recordTools`. Nothing for English, and for a language Mini has no words of. */
export function workWords(html: string): readonly string[] | null {
  const code = html && wordsFor(pageLanguage(html));
  return code ? (SAID[code]?.split("|") ?? null) : null;
}
