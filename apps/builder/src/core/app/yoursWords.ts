// What "Yours", the first page of an app a team shares, says and understands (yours.ts), in the languages Mini has words for (say.ts,
// words.ts). `yoursWords` are its texts. `yoursStates` are the words a status has in each language, by the English one that means the same,
// so that one set of rules tells what is finished, what waits and what was turned down in every app. Pure.
import { type SaidList, textsOf } from "./say";
import { wordsOf } from "./words";

export const yoursWords: SaidList = {
  english: textsOf(`Waiting for your answer|Late|Next 7 days|Later, or with no date|You look after|You asked for|Yours|Everyone's|Whose records to show|Show all {0}|
Nothing waits for you|What has your name on it shows up here. Everyone's {0} are one press away.|Open this app with yours first|Open this app with everyone's first|
1 day late|{0} days late|late since {0}|Today|Tomorrow|{0} at {1}|{0} without a name`),
  said: {
    de: `Wartet auf Ihre Antwort|Überfällig|Nächste 7 Tage|Später oder ohne Datum|Das betreuen Sie|Das haben Sie angefragt|Meine|Alle|Wessen Einträge gezeigt werden|Alle {0} anzeigen|
Nichts wartet auf Sie|Was Ihren Namen trägt, erscheint hier. Mit einem Klick auf „Alle“ sehen Sie alles vom Team: {0}.|App zuerst mit „Meine“ öffnen|App zuerst mit „Alle“ öffnen|
1 Tag überfällig|{0} Tage überfällig|überfällig seit {0}|Heute|Morgen|{0} um {1}|{0} ohne Namen`,
    fr: `En attente de votre réponse|En retard|7 prochains jours|Plus tard ou sans date|À votre charge|Vos demandes|Les vôtres|Tout|À qui sont les données affichées|Tout afficher ({0})|
Rien ne vous attend|Ce qui porte votre nom apparaît ici. Appuyez sur « Tout » pour voir ce qui est à tout le monde : {0}.|Ouvrir d’abord cette application sur « Les vôtres »|Ouvrir d’abord cette application sur « Tout »|
1 jour de retard|{0} jours de retard|en retard depuis le {0}|Aujourd’hui|Demain|{0} à {1}|{0} sans nom`,
    es: `Esperan su respuesta|Con retraso|Próximos 7 días|Más adelante o sin fecha|A su cargo|Lo que usted pidió|Lo mío|Todo|De quién son los registros que se muestran|Mostrar todo ({0})|
Nada espera por usted|Aquí aparece lo que lleva su nombre. Pulse “Todo” para ver lo de todo el equipo: {0}.|Abrir esta aplicación primero en “Lo mío”|Abrir esta aplicación primero en “Todo”|
1 día de retraso|{0} días de retraso|con retraso desde el {0}|Hoy|Mañana|{0}, {1}|{0} sin nombre`,
    pt: `Aguardando a sua resposta|Atrasado|Próximos 7 dias|Mais tarde ou sem data|Sob os seus cuidados|O que você pediu|Meus|Todos|De quem são os registros mostrados|Mostrar todos ({0})|
Nada espera por você|O que tem o seu nome aparece aqui. Toque em “Todos” para ver o de toda a equipe: {0}.|Abrir este aplicativo primeiro em “Meus”|Abrir este aplicativo primeiro em “Todos”|
1 dia de atraso|{0} dias de atraso|atrasado desde {0}|Hoje|Amanhã|{0} às {1}|{0} sem nome`,
    it: `In attesa della tua risposta|In ritardo|Prossimi 7 giorni|Più avanti o senza data|Affidati a te|Richiesti da te|I tuoi|Tutti|Di chi sono i dati mostrati|Mostra tutti ({0})|
Niente ti aspetta|Qui compare ciò che porta il tuo nome. Premi “Tutti” per vedere quelli di tutto il team: {0}.|Apri prima questa app su “I tuoi”|Apri prima questa app su “Tutti”|
1 giorno di ritardo|{0} giorni di ritardo|in ritardo dal {0}|Oggi|Domani|{0} alle {1}|{0} senza nome`,
    nl: `Wacht op uw antwoord|Te laat|Komende 7 dagen|Later of zonder datum|Onder uw hoede|Door u gevraagd|Van mij|Van iedereen|Van wie de getoonde items zijn|Alle {0} tonen|
Er wacht niets op u|Wat op uw naam staat, verschijnt hier. Met “Van iedereen” ziet u alles van het team: {0}.|Deze app eerst openen met “Van mij”|Deze app eerst openen met “Van iedereen”|
1 dag te laat|{0} dagen te laat|te laat sinds {0}|Vandaag|Morgen|{0} om {1}|{0} zonder naam`,
    sv: `Väntar på ditt svar|Försenat|Närmaste 7 dagarna|Senare eller utan datum|Du tar hand om|Du bad om|Mina|Allas|Vems poster som visas|Visa alla {0}|
Inget väntar på dig|Det som har ditt namn visas här. Tryck på ”Allas” för att se allt från teamet: {0}.|Öppna appen med ”Mina” först|Öppna appen med ”Allas” först|
1 dag försenat|{0} dagar försenat|försenat sedan {0}|I dag|I morgon|{0} kl. {1}|{0} utan namn`,
    pl: `Czeka na Twoją odpowiedź|Po terminie|Najbliższe 7 dni|Później lub bez daty|Pod Twoją opieką|Na Twoją prośbę|Moje|Wszystkie|Czyje dane pokazać|Pokaż wszystkie ({0})|
Nic na Ciebie nie czeka|Tu pojawia się to, co ma Twoje imię. Naciśnij „Wszystkie”, aby zobaczyć dane całego zespołu: {0}.|Otwieraj tę aplikację najpierw na „Moje”|Otwieraj tę aplikację najpierw na „Wszystkie”|
1 dzień po terminie|Dni po terminie: {0}|po terminie od {0}|Dziś|Jutro|{0}, godz. {1}|{0} bez nazwy`,
    tr: `Yanıtınızı bekliyor|Gecikmiş|Önümüzdeki 7 gün|Daha sonra veya tarihsiz|Sizin sorumluluğunuzda|Sizin istedikleriniz|Benimkiler|Herkesinki|Kimin kayıtları gösterilsin|Tümünü göster ({0})|
Sizi bekleyen bir şey yok|Adınızın geçtiği her şey burada görünür. Tüm ekibinkileri görmek için “Herkesinki” düğmesine basın: {0}.|Bu uygulamayı önce “Benimkiler” ile aç|Bu uygulamayı önce “Herkesinki” ile aç|
1 gün gecikti|{0} gün gecikti|{0} tarihinden beri gecikmiş|Bugün|Yarın|{0}, {1}|Adsız {0}`,
    ru: `Ждёт вашего ответа|Просрочено|Ближайшие 7 дней|Позже или без даты|Вы отвечаете|По вашей просьбе|Мои|Все|Чьи записи показать|Показать все ({0})|
Вас ничего не ждёт|Здесь появляется то, где указано ваше имя. Нажмите «Все», чтобы увидеть записи всей команды: {0}.|Открывать это приложение сначала на «Мои»|Открывать это приложение сначала на «Все»|
Просрочено на 1 день|Просрочено, дней: {0}|просрочено с {0}|Сегодня|Завтра|{0} в {1}|{0} без названия`,
    id: `Menunggu jawaban Anda|Terlambat|7 hari ke depan|Nanti atau tanpa tanggal|Tanggung jawab Anda|Yang Anda minta|Milik saya|Milik semua|Catatan siapa yang ditampilkan|Tampilkan semua ({0})|
Tidak ada yang menunggu Anda|Yang memuat nama Anda muncul di sini. Tekan “Milik semua” untuk melihat milik seluruh tim: {0}.|Buka aplikasi ini dengan “Milik saya” dulu|Buka aplikasi ini dengan “Milik semua” dulu|
Terlambat 1 hari|Terlambat {0} hari|terlambat sejak {0}|Hari ini|Besok|{0} pukul {1}|{0} tanpa nama`,
    vi: `Đang chờ bạn trả lời|Quá hạn|7 ngày tới|Sau đó hoặc chưa có ngày|Bạn phụ trách|Bạn đã yêu cầu|Của tôi|Của mọi người|Hiển thị mục của ai|Hiển thị tất cả ({0})|
Không có gì đang chờ bạn|Những gì có tên bạn sẽ hiện ở đây. Nhấn “Của mọi người” để xem của cả nhóm: {0}.|Mở ứng dụng này với “Của tôi” trước|Mở ứng dụng này với “Của mọi người” trước|
Quá hạn 1 ngày|Quá hạn {0} ngày|quá hạn từ {0}|Hôm nay|Ngày mai|{0} lúc {1}|{0} chưa có tên`,
    hi: `आपके जवाब का इंतज़ार|देर हो चुकी है|अगले 7 दिन|बाद में या बिना तारीख|आपकी देखरेख में|आपने माँगा|मेरे|सबके|किसके रिकॉर्ड दिखाएँ|सभी {0} दिखाएँ|
आपके लिए कुछ बाकी नहीं है|जिस पर आपका नाम है, वह यहाँ दिखता है। पूरी टीम का देखने के लिए “सबके” दबाएँ: {0}।|यह ऐप पहले “मेरे” के साथ खोलें|यह ऐप पहले “सबके” के साथ खोलें|
1 दिन की देर|{0} दिन की देर|{0} से देर|आज|कल|{0}, {1}|बिना नाम: {0}`,
    ta: `உங்கள் பதிலுக்குக் காத்திருப்பவை|தாமதம்|அடுத்த 7 நாட்கள்|பின்னர் அல்லது தேதி இல்லாதவை|உங்கள் பொறுப்பில்|நீங்கள் கேட்டவை|என்னுடையவை|அனைவருடையவை|யாருடைய பதிவுகளைக் காட்ட வேண்டும்|அனைத்தையும் காட்டு ({0})|
உங்களுக்காக எதுவும் காத்திருக்கவில்லை|உங்கள் பெயர் உள்ளவை இங்கே தோன்றும். குழு முழுவதன் பதிவுகளைப் பார்க்க “அனைவருடையவை” என்பதைத் தட்டவும்: {0}.|இந்தச் செயலியை முதலில் “என்னுடையவை” உடன் திற|இந்தச் செயலியை முதலில் “அனைவருடையவை” உடன் திற|
1 நாள் தாமதம்|{0} நாட்கள் தாமதம்|{0} முதல் தாமதம்|இன்று|நாளை|{0}, {1}|பெயரில்லாத {0}`,
    te: `మీ సమాధానం కోసం వేచి ఉన్నవి|ఆలస్యం|రాబోయే 7 రోజులు|తర్వాత లేదా తేదీ లేనివి|మీ బాధ్యతలో|మీరు అడిగినవి|నావి|అందరివి|ఎవరి రికార్డులు చూపించాలి|అన్నీ చూపించు ({0})|
మీ కోసం ఏదీ వేచి లేదు|మీ పేరు ఉన్నవి ఇక్కడ కనిపిస్తాయి. బృందం మొత్తానివి చూడటానికి “అందరివి” నొక్కండి: {0}.|ఈ యాప్‌ను ముందుగా “నావి”తో తెరువు|ఈ యాప్‌ను ముందుగా “అందరివి”తో తెరువు|
1 రోజు ఆలస్యం|{0} రోజులు ఆలస్యం|{0} నుండి ఆలస్యం|ఈరోజు|రేపు|{0}, {1}|పేరు లేని {0}`,
    ar: `بانتظار إجابتك|متأخر|الأيام السبعة القادمة|لاحقًا أو بلا تاريخ|في عهدتك|ما طلبته|ما يخصني|للجميع|سجلات من تُعرض|عرض الكل ({0})|
لا شيء بانتظارك|يظهر هنا كل ما يحمل اسمك. اضغط “للجميع” لرؤية ما يخص الفريق كله: {0}.|فتح هذا التطبيق على “ما يخصني” أولًا|فتح هذا التطبيق على “للجميع” أولًا|
متأخر يومًا واحدًا|أيام التأخير: {0}|متأخر منذ {0}|اليوم|غدًا|{0}، {1}|{0} بلا اسم`,
    ja: `あなたの回答待ち|期限切れ|今後 7 日間|それ以降・日付なし|担当しているもの|依頼したもの|自分|全員|だれの記録を表示するか|すべて表示（{0}）|
対応待ちのものはありません|あなたの名前が入ったものがここに表示されます。「全員」を押すと、チーム全体の{0}を見られます。|このアプリを最初に「自分」で開く|このアプリを最初に「全員」で開く|
1 日遅れ|{0} 日遅れ|{0}から遅れています|今日|明日|{0} {1}|名前のない{0}`,
    ko: `내 답변을 기다리는 항목|기한 지남|앞으로 7일|이후 또는 날짜 없음|맡고 있는 항목|요청한 항목|내 항목|모든 사람|누구의 기록을 볼지|모두 보기({0})|
기다리는 항목이 없습니다|내 이름이 있는 항목이 여기에 나타납니다. “모든 사람”을 누르면 팀 전체의 {0} 항목을 볼 수 있습니다.|이 앱을 “내 항목”부터 열기|이 앱을 “모든 사람”부터 열기|
1일 지남|{0}일 지남|{0}부터 기한 지남|오늘|내일|{0} {1}|이름 없는 {0}`,
    zh: `等待您答复|已逾期|未来 7 天|更晚或无日期|由您负责|您提出的|我的|所有人的|显示谁的记录|显示全部 {0} 项|
没有等待您处理的内容|带有您名字的内容会显示在这里。按“所有人的”即可查看整个团队的{0}。|打开此应用时先显示“我的”|打开此应用时先显示“所有人的”|
逾期 1 天|逾期 {0} 天|自{0}起逾期|今天|明天|{0} {1}|未命名的{0}`,
  },
};

/**
 * One group for each English status, its forms apart by commas: "terminé(e)(s)" stands for four, "hech(o/a)" for two. A word that also
 * says that something has begun or come in ("en cours", "eingegangen") is left out: a record that shows too long does less harm than one
 * that is gone.
 */
export const yoursStates: SaidList = {
  english: textsOf("done|closed|resolved|answered|ready|decided|approved|paid|delivered|shipped|received|returned|published|hired|won|lost|cancelled|rejected|sent back|archived|active|can t come"),
  said: {
    de: "erledigt,abgeschlossen,beendet,fertiggestellt,vollendet,gemacht|geschlossen|gelöst,behoben,geklärt|beantwortet|fertig,bereit,abholbereit|entschieden,beschlossen,vereinbart|genehmigt,freigegeben,bewilligt,angenommen,akzeptiert,zugesagt,unterschrieben|bezahlt,gezahlt,erstattet,beglichen|geliefert,ausgeliefert,zugestellt,angekommen|versandt,versendet,verschickt|erhalten|zurückgegeben,zurückgebracht,zurück|veröffentlicht,online|eingestellt|gewonnen|verloren|abgesagt,storniert,abgebrochen,gestrichen,entfällt,ausgefallen|abgelehnt,zurückgewiesen,nicht genehmigt|zurückgeschickt,zurückgesendet,zur überarbeitung|archiviert,übersprungen,abgelaufen,verkauft,ausgemustert,nicht mehr gebraucht,nicht nötig|aktiv,in gebrauch,im einsatz|kann nicht kommen,kommt nicht",
    fr: "fait(e)(s),terminé(e)(s),fini(e)(s),achevé(e)(s)|fermé(e)(s),clos(e)(es),clôturé(e)(s)|résolu(e)(s),réglé(e)(s),corrigé(e)(s),réparé(e)(s)|répondu(e)(s)|prêt(e)(s)|décidé(e)(s),convenu(e)(s)|approuvé(e)(s),validé(e)(s),accepté(e)(s),accordé(e)(s),signé(e)(s)|payé(e)(s),remboursé(e)(s)|livré(e)(s),arrivé(e)(s)|expédié(e)(s)|reçu(e)(s)|rendu(e)(s),retourné(e)(s)|publié(e)(s),en ligne|embauché(e)(s),recruté(e)(s)|gagné(e)(s)|perdu(e)(s)|annulé(e)(s),abandonné(e)(s)|refusé(e)(s),rejeté(e)(s)|renvoyé(e)(s),à revoir|archivé(e)(s),ignoré(e)(s),expiré(e)(s),vendu(e)(s),plus nécessaire|actif(s),active(s),en service|ne peut pas venir,ne vient pas",
    es: "hech(o/a/os/as),terminad(o/a/os/as),completad(o/a/os/as),finalizad(o/a/os/as),acabad(o/a/os/as),realizad(o/a/os/as)|cerrad(o/a/os/as)|resuelt(o/a/os/as),solucionad(o/a/os/as),arreglad(o/a/os/as)|respondid(o/a/os/as),contestad(o/a/os/as)|list(o/a/os/as)|decidid(o/a/os/as),acordad(o/a/os/as)|aprobad(o/a/os/as),aceptad(o/a/os/as),autorizad(o/a/os/as),concedid(o/a/os/as),firmad(o/a/os/as)|pagad(o/a/os/as),reembolsad(o/a/os/as)|entregad(o/a/os/as)|enviad(o/a/os/as),despachad(o/a/os/as)|recibid(o/a/os/as)|devuelt(o/a/os/as)|publicad(o/a/os/as),en línea|contratad(o/a/os/as)|ganad(o/a/os/as)|perdid(o/a/os/as)|cancelad(o/a/os/as),anulad(o/a/os/as),suspendid(o/a/os/as)|rechazad(o/a/os/as),denegad(o/a/os/as)|por corregir,para corregir|archivad(o/a/os/as),omitid(o/a/os/as),vencid(o/a/os/as),vendid(o/a/os/as),ya no hace falta|activ(o/a/os/as),en uso|no puede venir,no viene",
    pt: "feit(o/a/os/as),concluíd(o/a/os/as),terminad(o/a/os/as),finalizad(o/a/os/as),completad(o/a/os/as),realizad(o/a/os/as)|fechad(o/a/os/as),encerrad(o/a/os/as)|resolvid(o/a/os/as),solucionad(o/a/os/as),corrigid(o/a/os/as),consertad(o/a/os/as)|respondid(o/a/os/as)|pront(o/a/os/as)|decidid(o/a/os/as),combinad(o/a/os/as)|aprovad(o/a/os/as),aceit(o/a/os/as),autorizad(o/a/os/as),concedid(o/a/os/as),assinad(o/a/os/as)|pag(o/a/os/as),reembolsad(o/a/os/as)|entregue(s)|enviad(o/a/os/as),despachad(o/a/os/as)|recebid(o/a/os/as)|devolvid(o/a/os/as)|publicad(o/a/os/as),no ar|contratad(o/a/os/as)|ganh(o/a/os/as),vencid(o/a/os/as)|perdid(o/a/os/as)|cancelad(o/a/os/as),anulad(o/a/os/as),suspens(o/a/os/as)|rejeitad(o/a/os/as),recusad(o/a/os/as),negad(o/a/os/as)|para corrigir,a corrigir|arquivad(o/a/os/as),ignorad(o/a/os/as),expirad(o/a/os/as),vendid(o/a/os/as),não é mais necessário|ativ(o/a/os/as),em uso|não pode vir,não vem",
    it: "fatt(o/a/i/e),completat(o/a/i/e),terminat(o/a/i/e),finit(o/a/i/e),conclus(o/a/i/e)|chius(o/a/i/e)|risolt(o/a/i/e),riparat(o/a/i/e),sistemat(o/a/i/e)|rispost(o/a/i/e)|pront(o/a/i/e)|decis(o/a/i/e),concordat(o/a/i/e)|approvat(o/a/i/e),accettat(o/a/i/e),autorizzat(o/a/i/e),concess(o/a/i/e),firmat(o/a/i/e)|pagat(o/a/i/e),rimborsat(o/a/i/e)|consegnat(o/a/i/e),arrivat(o/a/i/e)|spedit(o/a/i/e)|ricevut(o/a/i/e)|restituit(o/a/i/e),res(o/a/i/e)|pubblicat(o/a/i/e),online|assunt(o/a/i/e)|vint(o/a/i/e)|pers(o/a/i/e)|annullat(o/a/i/e),cancellat(o/a/i/e)|rifiutat(o/a/i/e),respint(o/a/i/e)|rimandat(o/a/i/e) indietro,da correggere|archiviat(o/a/i/e),saltat(o/a/i/e),scadut(o/a/i/e),vendut(o/a/i/e),non più necessari(o/a)|attiv(o/a/i/e),in uso|non può venire,non viene",
    nl: "klaar,gedaan,afgerond,voltooid,afgehandeld|gesloten,afgesloten|opgelost,verholpen,gerepareerd|beantwoord|gereed|besloten,afgesproken|goedgekeurd,akkoord,geaccepteerd,aanvaard,toegekend,ondertekend|betaald,terugbetaald,vergoed|geleverd,bezorgd,aangekomen|verzonden,verstuurd|ontvangen|teruggebracht,geretourneerd,terug|gepubliceerd,online|aangenomen|gewonnen|verloren|geannuleerd,afgelast,vervallen|afgewezen,geweigerd,afgekeurd|teruggestuurd,ter correctie|gearchiveerd,overgeslagen,verlopen,verkocht,niet meer nodig|actief,in gebruik|kan niet komen,komt niet",
    sv: "klar(t/a),gjor(d/t/da),färdig(t/a),slutför(d/t/da),avslutad(e),avslutat|stäng(d/t/da)|löst(a),åtgärdad(e),åtgärdat,lagad(e),lagat|besvarad(e),besvarat|redo|beslutad(e),beslutat,bestäm(d/t/da),överenskommen|godkän(d/t/da),accepterad(e),accepterat,beviljad(e),beviljat,undertecknad(e),undertecknat|betald(a),betalt,återbetald(a),återbetalt|levererad(e),levererat|skickad(e),skickat|mottag(en/et/na)|återlämnad(e),återlämnat,returnerad(e),returnerat,tillbaka|publicerad(e),publicerat|anställ(d/t/da)|vunn(en/et/na)|förlorad(e),förlorat|avboka(d/t/de),inställ(d/t/da),avbrut(en/et/na),avbeställ(d/t/da)|avslag(en/et/na),avvisad(e),avvisat,nekad(e),nekat|återsän(d/t/da),behöver ändras|arkiverad(e),arkiverat,utgång(en/et/na),såld(a),sålt,behövs inte längre|aktiv(t/a),i bruk|kan inte komma,kommer inte",
    pl: "zrobion(e/y/a),ukończon(e/y/a),zakończon(e/y/a),wykonan(e/y/a),skończon(e/y/a)|zamknięt(e/y/a)|rozwiązan(e/y/a),naprawion(e/y/a)|odpowiedziano|gotow(e/y/a)|zdecydowan(e/y/a),ustalon(e/y/a),uzgodnion(e/y/a)|zatwierdzon(e/y/a),zaakceptowan(e/y/a),przyjęt(e/y/a),przyznan(e/y/a),podpisan(e/y/a)|zapłacon(e/y/a),opłacon(e/y/a),zwrócono koszty|dostarczon(e/y/a)|wysłan(e/y/a)|otrzyman(e/y/a),odebran(e/y/a)|zwrócon(e/y/a),oddan(e/y/a)|opublikowan(e/y/a)|zatrudnion(y/a)|wygran(e/y/a)|przegran(e/y/a),utracon(e/y/a)|anulowan(e/y/a),odwołan(e/y/a)|odrzucon(e/y/a)|odesłan(e/y/a),do poprawy|zarchiwizowan(e/y/a),pominięt(e/y/a),wygasł(o/y/a),sprzedan(e/y/a),już niepotrzebn(e/y/a)|aktywn(e/y/a),w użyciu|nie może przyjść,nie przyjdzie",
    tr: "bitti,tamamlandı,yapıldı,tamam,sonuçlandı|kapandı,kapatıldı,kapalı|çözüldü,düzeltildi,onarıldı,giderildi|yanıtlandı,cevaplandı|hazır|kararlaştırıldı,karar verildi|onaylandı,onaylı,kabul edildi,imzalandı|ödendi,geri ödendi|teslim edildi,ulaştı|gönderildi,kargolandı,kargoya verildi|alındı,teslim alındı|iade edildi,geri verildi|yayınlandı,yayımlandı,yayında|işe alındı|kazanıldı|kaybedildi,kayıp|iptal edildi,iptal,vazgeçildi|reddedildi,onaylanmadı|geri gönderildi,düzeltilecek|arşivlendi,atlandı,süresi doldu,satıldı,artık gerekli değil|aktif,etkin,kullanımda|gelemiyor,gelmiyor",
    ru: "сделан(о/а/ы),готово,завершен(о/а/ы),завершён,выполнен(о/а/ы),закончен(о/а/ы)|закрыт(о/а/ы)|решен(о/а/ы),решён,исправлен(о/а/ы)|отвечено,дан ответ|готов(а/ы)|принято решение,согласован(о/а/ы)|одобрен(о/а/ы),утвержден(о/а/ы),утверждён,принят(о/а/ы),подписан(о/а/ы)|оплачен(о/а/ы),возмещен(о/а/ы)|доставлен(о/а/ы)|отправлен(о/а/ы)|получен(о/а/ы)|возвращен(о/а/ы),возвращён|опубликован(о/а/ы)|принят на работу,принята на работу,нанят(а/ы)|выигран(о/а/ы)|проигран(о/а/ы),потерян(о/а/ы)|отменен(о/а/ы),отменён|отклонен(о/а/ы),отклонён,отказано,отказ|на доработку,на доработке|в архиве,пропущен(о/а/ы),истек(ло/ла/ли),продан(о/а/ы),больше не нужно|активн(о/а/ы),активен,используется|не может прийти,не придет",
    id: "selesai,sudah selesai,tuntas,beres|ditutup,tutup|teratasi,diselesaikan,diperbaiki|dijawab,terjawab|siap|diputuskan,disepakati|disetujui,diterima,ditandatangani,dikabulkan|dibayar,lunas,terbayar|terkirim,diantar,tiba,sampai|dikirim|sudah diterima|dikembalikan,kembali|diterbitkan,terbit,dipublikasikan,tayang|direkrut|menang,dimenangkan|kalah,hilang|dibatalkan,batal|ditolak|perlu perbaikan,perlu direvisi|diarsipkan,dilewati,kedaluwarsa,terjual,tidak diperlukan lagi|aktif,dipakai,digunakan|tidak bisa datang,tidak datang",
    vi: "xong,đã xong,hoàn thành,đã hoàn thành,hoàn tất,đã hoàn tất|đã đóng,đóng|đã giải quyết,đã sửa,đã xử lý|đã trả lời|sẵn sàng|đã quyết định,đã thống nhất|đã duyệt,đã phê duyệt,đã chấp nhận,đã chấp thuận,đã ký|đã thanh toán,đã trả tiền,đã hoàn tiền|đã giao,đã đến|đã gửi|đã nhận|đã trả,đã trả lại|đã xuất bản,đã đăng|đã tuyển|thắng,đã thắng|thua,đã mất|đã hủy,đã huỷ,hủy,huỷ|bị từ chối,đã từ chối,từ chối|cần sửa lại,trả lại để sửa|đã lưu trữ,đã bỏ qua,hết hạn,đã hết hạn,đã bán,không cần nữa|đang hoạt động,đang dùng,đang sử dụng|không đến được,không đến",
    hi: "पूरा,पूरा हुआ,पूरी,पूरे,हो गया,हो गई,समाप्त,संपन्न,पूर्ण|बंद,बंद किया गया|हल,हल हुआ,हल हो गया,ठीक हुआ,ठीक हो गया|जवाब दिया,उत्तर दिया|तैयार|तय,तय हुआ,निर्णय हुआ|स्वीकृत,मंज़ूर,मंजूर,स्वीकार,अनुमोदित,हस्ताक्षरित|भुगतान हुआ,भुगतान हो गया,भुगतान किया,चुकाया|पहुँचाया गया,डिलीवर,डिलीवर हुआ,पहुँच गया|भेजा गया,भेज दिया|प्राप्त,मिल गया,मिला|लौटाया,लौटाया गया,वापस|प्रकाशित|नियुक्त|जीता,जीत|हारा,खोया|रद्द,रद्द किया गया,रद्द हुआ|अस्वीकृत,नामंज़ूर,नामंजूर,अस्वीकार|सुधार के लिए,सुधार के लिए वापस|संग्रहीत,छोड़ा गया,समय सीमा समाप्त,बिक गया,अब ज़रूरत नहीं|सक्रिय,उपयोग में|नहीं आ सकते,नहीं आएँगे",
    ta: "முடிந்தது,முடிந்துவிட்டது,நிறைவு,நிறைவடைந்தது,முடிக்கப்பட்டது,செய்யப்பட்டது|மூடப்பட்டது|தீர்க்கப்பட்டது,தீர்ந்தது,சரிசெய்யப்பட்டது|பதிலளிக்கப்பட்டது|தயார்,தயாராக உள்ளது|முடிவு செய்யப்பட்டது,முடிவானது|அங்கீகரிக்கப்பட்டது,ஒப்புதல் அளிக்கப்பட்டது,ஏற்கப்பட்டது,ஒப்புதல்,கையெழுத்தானது|செலுத்தப்பட்டது,பணம் செலுத்தப்பட்டது|வழங்கப்பட்டது,ஒப்படைக்கப்பட்டது,விநியோகிக்கப்பட்டது|அனுப்பப்பட்டது|பெறப்பட்டது|திருப்பித் தரப்பட்டது,திரும்பியது|வெளியிடப்பட்டது|பணியமர்த்தப்பட்டார்|வென்றது|இழந்தது,தோல்வி|ரத்து,ரத்து செய்யப்பட்டது,ரத்தானது|நிராகரிக்கப்பட்டது,மறுக்கப்பட்டது|திருத்தத்திற்கு,திருப்பி அனுப்பப்பட்டது|காப்பகப்படுத்தப்பட்டது,தவிர்க்கப்பட்டது,காலாவதியானது,விற்கப்பட்டது,இனி தேவையில்லை|செயலில்,செயலில் உள்ளது,பயன்பாட்டில்|வர முடியாது,வரவில்லை",
    te: "పూర్తయింది,పూర్తి,పూర్తి అయింది,అయిపోయింది,ముగిసింది|మూసివేయబడింది,మూసివేశారు|పరిష్కరించబడింది,పరిష్కారమైంది,సరిచేయబడింది|సమాధానం ఇచ్చారు|సిద్ధం,సిద్ధంగా ఉంది|నిర్ణయించబడింది,నిర్ణయించారు|ఆమోదించబడింది,ఆమోదించారు,ఆమోదం,అంగీకరించారు,అంగీకరించబడింది,సంతకం అయింది|చెల్లించబడింది,చెల్లించారు|అందజేయబడింది,డెలివరీ అయింది,చేరింది|పంపబడింది,పంపారు|అందింది,స్వీకరించబడింది|తిరిగి ఇచ్చారు,తిరిగి వచ్చింది|ప్రచురించబడింది,ప్రచురించారు|నియమించారు|గెలిచింది,గెలిచారు|ఓడిపోయింది,పోయింది|రద్దు,రద్దయింది,రద్దు చేయబడింది|తిరస్కరించబడింది,తిరస్కరించారు|సవరణకు,సవరణ కోసం తిరిగి పంపారు|ఆర్కైవ్ చేయబడింది,దాటవేయబడింది,గడువు ముగిసింది,అమ్ముడైంది,ఇక అవసరం లేదు|సక్రియం,వాడుకలో ఉంది|రాలేరు,రావడం లేదు",
    ar: "تم,منجز(ة),مكتمل(ة),منته(ية),اكتمل(ت),انتهى,انتهت|مغلق(ة)|محلول(ة),تم الحل,حُلّت,تم الإصلاح|تم الرد,تمت الإجابة|جاهز(ة)|تقرر,تم الاتفاق|معتمد(ة),موافق عليه,موافق عليها,تمت الموافقة,مقبول(ة),موقّع(ة)|مدفوع(ة),تم الدفع,تم السداد|تم التسليم,تم التوصيل,وصل(ت)|تم الشحن,تم الإرسال|تم الاستلام,مستلم(ة)|تم الإرجاع,مُعاد(ة),أُعيد(ت)|منشور(ة),تم النشر|تم التوظيف|رابح(ة),تم الفوز|خاسر(ة),مفقود(ة)|ملغى,ملغي,ملغاة,تم الإلغاء,أُلغي(ت)|مرفوض(ة),تم الرفض|للتعديل,يحتاج إلى تعديل|مؤرشف(ة),تم التخطي,منتهي الصلاحية,منتهية الصلاحية,مباع(ة),لم يعد مطلوبًا|نشط(ة),قيد الاستخدام|لا يمكنه الحضور,لن يحضر",
    ja: "完了,完了済み,済,済み,終了,実施済み,対応済み|クローズ,締め切り|解決,解決済み,修正済み,修理済み|回答済み,返信済み|準備完了,準備済み|決定,決定済み,合意済み|承認,承認済み,許可,許可済み,受諾,署名済み|支払い済み,支払済み,支払済,精算済み,入金済み|配達済み,納品済み,到着,到着済み|発送済み,出荷済み|受領,受領済み,受け取り済み|返却,返却済み,返品済み|公開,公開済み,公開中|採用,採用済み|受注,獲得|失注,紛失|キャンセル,キャンセル済み,中止,取り消し,取消|却下,却下済み,不承認,拒否,否認|差し戻し,差戻し,要修正|アーカイブ済み,スキップ,期限切れ,売却済み,販売済み,不要|有効,使用中,利用中|参加できない,来られない",
    ko: "완료,완료됨,완료했음,끝,끝남,종료,종료됨,마침|닫힘,마감,마감됨|해결,해결됨,수정됨,수리 완료|답변 완료,답변함,답변됨|준비 완료,준비됨|결정,결정됨,합의됨|승인,승인됨,승인 완료,수락,수락됨,허가됨,서명 완료|결제 완료,지급 완료,납부 완료,정산 완료,지불 완료,지불됨|배송 완료,배달 완료,전달 완료,도착|발송,발송됨,발송 완료,출고 완료|수령,수령 완료,수령함|반납,반납됨,반납 완료,반환됨|게시됨,게시 완료,발행됨,공개됨|채용,채용됨,채용 완료|수주,성사|실패,분실,분실됨|취소,취소됨|반려,반려됨,거절,거절됨,거부됨|재작성 요청,수정 요청|보관됨,건너뜀,만료,만료됨,판매됨,판매 완료,필요 없음|활성,사용 중,사용중|참석 불가,못 옴",
    zh: "完成,已完成,已办,已办完,做完,已结束,结束|已关闭,关闭|已解决,已修复,已处理|已回复,已答复,已回答|就绪,已就绪,准备好了,已准备好|已决定,已确定,已商定|已批准,已通过,通过,批准,已同意,同意,已接受,已签署,已签字|已付款,已支付,已付,已报销,已结清|已送达,已交付,已到达|已发货,已寄出|已收到,已收货|已归还,已退回,已还|已发布,已上线|已录用,已聘用|赢单,已赢得|输单,已丢失,已遗失|已取消,取消,已作废|已拒绝,拒绝,未通过,已驳回,驳回|退回修改,需修改|已归档,已跳过,已过期,已售出,已卖出,不再需要|使用中,启用,已启用,有效|不能来,来不了",
  },
};

/** "terminé(e)(s)" as the words it stands for. */
export function forms(word: string): string[] {
  const m = /\(([^()]*)\)/.exec(word);
  if (!m) return [word.trim()];
  const start = word.slice(0, m.index), rest = word.slice(m.index + m[0].length), ends = (m[1] ?? "").split("/");
  return (ends.length > 1 ? ends : ["", ...ends]).flatMap((end) => forms(start + end + rest));
}

/** The words for a status in the language `code`, by the English one, or null for English and a language without a list. */
export function statesIn(code: string): Record<string, string[]> | null {
  const own = yoursStates.said[code];
  if (!own || !wordsOf(code)) return null;
  const groups = textsOf(own);
  return Object.fromEntries(yoursStates.english.map((en, i) => [en, (groups[i] ?? "").split(",").flatMap(forms)]));
}
