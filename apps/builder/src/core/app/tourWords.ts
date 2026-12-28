// The words of a made app's tour (tour.ts) in the languages Mini has words for: its buttons, and the steps it writes itself. The maker's
// own steps stay as they were written. "Command bar" and "Show me around" are what Mini itself shows and hears, so they stay too.
// Pure.
import { actionWords, wordsOf } from "./words";

const TOUR_WORDS: readonly string[] = [
  "To see this again, open the Command bar and type “Show me around”.", "Its screens", "Change between {0} and {1} here.", "Change between {0} and more here.",
  "Start here when you have something to add.", "Find something", "Type a few letters here to see only what matches.", "The {0} are kept here.", "Welcome to {0}",
  "{0} of {1}", "Got it", "Next", "Skip", "Back", "There is nothing to point at on this screen.",
];

// Each in the order of TOUR_WORDS.
const SAID: Readonly<Record<string, string>> = {
  de: `Zum erneuten Ansehen die “Command bar” öffnen und “Show me around” eingeben.|Die Ansichten|Hier wechseln Sie zwischen {0} und {1}.|Hier wechseln Sie zwischen {0} und weiteren.|
Hier geht es los, wenn Sie etwas hinzufügen möchten.|Etwas finden|Ein paar Buchstaben genügen, um nur Passendes zu sehen.|Hier finden Sie: {0}.|Willkommen bei {0}|{0} von {1}|Verstanden|Weiter|Überspringen|Zurück|Auf dieser Ansicht gibt es nichts zu zeigen.`,
  fr: `Pour revoir cette visite, ouvrez la “Command bar” et tapez “Show me around”.|Les écrans|Passez ici de {0} à {1}.|Passez ici de {0} à d’autres écrans.|
Commencez ici pour ajouter quelque chose.|Trouver quelque chose|Tapez quelques lettres pour ne voir que ce qui correspond.|Vous trouverez ici : {0}.|Bienvenue dans {0}|{0} sur {1}|Compris|Suivant|Passer|Retour|Il n’y a rien à montrer sur cet écran.`,
  es: `Para verlo de nuevo, abra la “Command bar” y escriba “Show me around”.|Las pantallas|Cambie aquí entre {0} y {1}.|Cambie aquí entre {0} y más.|
Empiece aquí cuando quiera añadir algo.|Buscar algo|Escriba unas letras para ver solo lo que coincide.|Aquí se guarda: {0}.|Le damos la bienvenida a {0}|{0} de {1}|Entendido|Siguiente|Omitir|Atrás|No hay nada que mostrar en esta pantalla.`,
  pt: `Para ver de novo, abra a “Command bar” e digite “Show me around”.|As telas|Alterne aqui entre {0} e {1}.|Alterne aqui entre {0} e outras.|
Comece aqui quando quiser adicionar algo.|Encontrar algo|Digite algumas letras para ver só o que corresponde.|Aqui fica: {0}.|Boas-vindas a {0}|{0} de {1}|Entendi|Avançar|Pular|Voltar|Não há nada para mostrar nesta tela.`,
  it: `Per rivederlo, apri la “Command bar” e scrivi “Show me around”.|Le schermate|Passa qui tra {0} e {1}.|Passa qui tra {0} e altre.|
Inizia da qui quando vuoi aggiungere qualcosa.|Trovare qualcosa|Scrivi qualche lettera per vedere solo ciò che corrisponde.|Qui trovi: {0}.|Ti diamo il benvenuto in {0}|{0} di {1}|Ho capito|Avanti|Salta|Indietro|Non c’è nulla da mostrare in questa schermata.`,
  nl: `Wilt u dit nog eens zien, open dan de “Command bar” en typ “Show me around”.|De schermen|Wissel hier tussen {0} en {1}.|Wissel hier tussen {0} en meer.|
Begin hier als u iets wilt toevoegen.|Iets vinden|Typ een paar letters om alleen te zien wat overeenkomt.|Hier vindt u: {0}.|Welkom bij {0}|{0} van {1}|Begrepen|Volgende|Overslaan|Terug|Op dit scherm is niets om te laten zien.`,
  sv: `Vill du se det här igen öppnar du “Command bar” och skriver “Show me around”.|Skärmarna|Växla här mellan {0} och {1}.|Växla här mellan {0} och fler.|
Börja här när du vill lägga till något.|Hitta något|Skriv några bokstäver för att bara se det som passar.|Här finns: {0}.|Välkommen till {0}|{0} av {1}|Jag förstår|Nästa|Hoppa över|Tillbaka|Det finns inget att visa på den här skärmen.`,
  pl: `Aby zobaczyć to ponownie, otwórz “Command bar” i wpisz “Show me around”.|Ekrany|Tutaj przełączysz się między: {0} i {1}.|Tutaj przełączysz się między: {0} i innymi.|
Zacznij tutaj, gdy chcesz coś dodać.|Znajdź coś|Wpisz kilka liter, aby zobaczyć tylko to, co pasuje.|Tutaj znajdziesz: {0}.|Witamy w {0}|{0} z {1}|Rozumiem|Dalej|Pomiń|Wstecz|Na tym ekranie nie ma nic do pokazania.`,
  tr: `Bunu yeniden görmek için “Command bar”ı açıp “Show me around” yazın.|Ekranlar|Buradan geçiş yapın: {0} ve {1}.|Buradan geçiş yapın: {0} ve diğerleri.|
Bir şey eklemek istediğinizde buradan başlayın.|Bir şey bulun|Yalnızca eşleşenleri görmek için birkaç harf yazın.|Burada tutulanlar: {0}.|{0} uygulamasına hoş geldiniz|{0} / {1}|Anladım|İleri|Atla|Geri|Bu ekranda gösterilecek bir şey yok.`,
  ru: `Чтобы увидеть это снова, откройте “Command bar” и введите “Show me around”.|Экраны|Здесь можно переключаться: {0} и {1}.|Здесь можно переключаться: {0} и другие.|
Начните здесь, когда нужно что-то добавить.|Найти нужное|Введите несколько букв, чтобы видеть только подходящее.|Здесь хранится: {0}.|Добро пожаловать в {0}|{0} из {1}|Понятно|Далее|Пропустить|Назад|На этом экране нечего показать.`,
  id: `Untuk melihatnya lagi, buka “Command bar” dan ketik “Show me around”.|Layarnya|Beralih di sini antara {0} dan {1}.|Beralih di sini antara {0} dan lainnya.|
Mulai dari sini saat ingin menambahkan sesuatu.|Mencari sesuatu|Ketik beberapa huruf untuk melihat yang cocok saja.|Disimpan di sini: {0}.|Selamat datang di {0}|{0} dari {1}|Mengerti|Lanjut|Lewati|Kembali|Tidak ada yang bisa ditunjukkan di layar ini.`,
  vi: `Để xem lại, hãy mở “Command bar” và gõ “Show me around”.|Các màn hình|Chuyển giữa {0} và {1} tại đây.|Chuyển giữa {0} và các màn hình khác tại đây.|
Bắt đầu từ đây khi bạn muốn thêm gì đó.|Tìm nội dung|Gõ vài chữ để chỉ xem những mục phù hợp.|Được lưu ở đây: {0}.|Chào mừng đến với {0}|{0} / {1}|Đã hiểu|Tiếp|Bỏ qua|Quay lại|Không có gì để chỉ trên màn hình này.`,
  hi: `इसे फिर से देखने के लिए “Command bar” खोलें और “Show me around” लिखें।|इसकी स्क्रीनें|यहाँ बदलें: {0} और {1}।|यहाँ बदलें: {0} और अन्य।|
कुछ जोड़ना हो तो यहाँ से शुरू करें।|कुछ खोजें|सिर्फ़ मिलती-जुलती चीज़ें देखने के लिए कुछ अक्षर लिखें।|यहाँ रखा है: {0}।|{0} में आपका स्वागत है|{0} / {1}|समझ गए|आगे|छोड़ें|पीछे|इस स्क्रीन पर दिखाने के लिए कुछ नहीं है।`,
  ta: `இதை மீண்டும் பார்க்க, “Command bar”-ஐத் திறந்து “Show me around” எனத் தட்டச்சு செய்யவும்.|இதன் திரைகள்|இங்கே மாறலாம்: {0}, {1}.|இங்கே மாறலாம்: {0} மற்றும் பிற.|
எதையாவது சேர்க்க விரும்பினால் இங்கே தொடங்கவும்.|தேடிக் கண்டறிய|பொருந்துபவற்றை மட்டும் பார்க்கச் சில எழுத்துகளைத் தட்டச்சு செய்யவும்.|இங்கே உள்ளவை: {0}.|{0}: உங்களை வரவேற்கிறோம்|{0} / {1}|புரிந்தது|அடுத்து|தவிர்|பின்செல்|இந்தத் திரையில் காட்ட எதுவும் இல்லை.`,
  te: `దీన్ని మళ్లీ చూడటానికి “Command bar” తెరిచి “Show me around” అని టైప్ చేయండి.|దీని స్క్రీన్‌లు|ఇక్కడ మారండి: {0}, {1}.|ఇక్కడ మారండి: {0} మరియు ఇతరాలు.|
ఏదైనా జోడించాలనుకున్నప్పుడు ఇక్కడ మొదలుపెట్టండి.|వెతికి కనుగొనండి|సరిపోలేవి మాత్రమే చూడటానికి కొన్ని అక్షరాలు టైప్ చేయండి.|ఇక్కడ ఉన్నవి: {0}.|{0}కు స్వాగతం|{0} / {1}|అర్థమైంది|తర్వాత|దాటవేయి|వెనుకకు|ఈ స్క్రీన్‌లో చూపడానికి ఏమీ లేదు.`,
  ar: `لمشاهدة هذا مرة أخرى، افتح “Command bar” واكتب “Show me around”.|الشاشات|بدّل هنا بين {0} و{1}.|بدّل هنا بين {0} وغيرها.|
ابدأ من هنا عندما تريد إضافة شيء.|العثور على شيء|اكتب بضعة أحرف لترى ما يطابقها فقط.|ستجد هنا: {0}.|مرحبًا بك في {0}|{0} من {1}|فهمت|التالي|تخطٍّ|رجوع|لا يوجد ما يمكن عرضه على هذه الشاشة.`,
  ja: `もう一度見るには、“Command bar”を開いて “Show me around” と入力してください。|画面|ここで切り替えます：{0}、{1}。|ここで切り替えます：{0} など。|
何かを追加するときは、ここから始めます。|探す|数文字入力すると、一致するものだけが表示されます。|ここにあるもの：{0}。|{0} へようこそ|{0} / {1}|わかりました|次へ|スキップ|戻る|この画面には案内するものがありません。`,
  ko: `다시 보려면 “Command bar”를 열고 “Show me around”를 입력하세요.|화면|여기에서 전환하세요: {0}, {1}.|여기에서 전환하세요: {0} 등.|
추가할 것이 있으면 여기에서 시작하세요.|찾기|몇 글자를 입력하면 일치하는 것만 보입니다.|여기에 있는 것: {0}.|{0}에 오신 것을 환영합니다|{0}/{1}|알겠습니다|다음|건너뛰기|뒤로|이 화면에는 안내할 것이 없습니다.`,
  zh: `要再次查看，请打开“Command bar”并输入 “Show me around”。|各个界面|在这里切换：{0} 和 {1}。|在这里切换：{0} 等。|
想添加内容时，从这里开始。|查找内容|输入几个字，只看匹配的内容。|这里保存着：{0}。|欢迎使用 {0}|{0}/{1}|知道了|下一步|跳过|返回|此界面上没有可介绍的内容。`,
};

export interface TourWords {
  /** The tour's English texts with the app's own. */
  said: Record<string, string>;
  /** Parts of the words the app's language adds something with, and finds something with, in small letters. */
  add: readonly string[];
  find: readonly string[];
}

/** Nothing for English, and for a language Mini has no list of. */
export function tourWords(code: string): TourWords | null {
  const said = SAID[code]?.split(/\|\n?/), words = wordsOf(code)?.words;
  if (!said || !words) return null;
  const finds = [words.get("Search") ?? "", words.get("Search ") ?? ""].map((w) => w.replace(/[\s:：]+$/, "").toLowerCase()).filter(Boolean);
  return { said: Object.fromEntries(TOUR_WORDS.map((w, i) => [w, said[i] ?? w])), add: actionWords(code).find(([what]) => what === "add")?.[1] ?? [], find: [...new Set(finds)] };
}
export const TOUR_LANGUAGES: readonly string[] = Object.keys(SAID);
