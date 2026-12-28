// What "How they are linked" in the Records window (tiesPanel.ts) says, in the app's language (say.ts). `{0}` is a number, the person's
// words or the app's own name for its records.
import { type SaidList, textsOf } from "./say";

export const TIES: SaidList = {
  english: textsOf(`How they are linked|What belongs to what in this app, and what happens to the rest when one is removed. Links from other apps are not counted.|Belongs to|Has|When one is removed|Nothing else changes.|
another {0}|{0}, always|{0}, kept in another app|It can’t go while it has {0}, unless they go with it.|{0} stay as they are, and still name it.|{0} stay, with “{1}” empty.|
“{0}” of {1} names one that is gone.|Show it|Show them|Empty it|Empty “{0}” in {1}|Nothing is linked to any of them.|
Nothing is linked to one of them.|Nothing is linked to {0} of them.|Show the {0} that nothing is linked to|“{0}” is now empty in {1}.`),
  said: {
    de: `So sind sie verknüpft|Was in dieser App wozu gehört und was mit dem Rest geschieht, wenn ein Eintrag entfernt wird. Verknüpfungen aus anderen Apps sind nicht mitgezählt.|Gehört zu|Hat|Wenn einer entfernt wird|Sonst ändert sich nichts.|
Anderer Eintrag: {0}|{0}, immer|{0}, aus einer anderen App|Kann nicht entfernt werden, solange noch Einträge dazugehören ({0}), außer sie gehen mit.|{0}: bleibt unverändert und nennt den Eintrag weiter.|{0}: bleibt, „{1}“ ist dann leer.|
„{0}“ nennt einen Eintrag, den es nicht mehr gibt: {1}.|Anzeigen|Anzeigen|Leeren|„{0}“ leeren: {1}|Mit keinem davon ist etwas verknüpft.|
Mit einem davon ist nichts verknüpft.|Mit {0} davon ist nichts verknüpft.|{0} ohne Verknüpfung anzeigen|„{0}“ ist jetzt leer: {1}.`,
    fr: `Comment ils sont liés|Ce qui va avec quoi dans cette app, et ce que devient le reste quand un élément est supprimé. Les liens depuis d’autres apps ne sont pas comptés.|Dépend de|Contient|Quand un élément est supprimé|Rien d’autre ne change.|
autre élément : {0}|{0}, toujours|{0}, dans une autre app|Suppression impossible tant que des éléments en dépendent ({0}), sauf s’ils partent avec.|{0} : rien ne change, le nom reste indiqué.|{0} : conservé, avec « {1} » vide.|
« {0} » indique un élément qui n’existe plus : {1}.|Afficher|Afficher|Vider|Vider « {0} » : {1}|Rien n’est lié à aucun d’eux.|
Rien n’est lié à l’un d’eux.|Rien n’est lié à {0} d’entre eux.|Afficher ceux auxquels rien n’est lié : {0}|« {0} » est maintenant vide : {1}.`,
    es: `Cómo están vinculados|Qué va con qué en esta app y qué pasa con el resto cuando se elimina uno. No se cuentan los vínculos de otras apps.|Pertenece a|Tiene|Al eliminar uno|No cambia nada más.|
otro elemento: {0}|{0}, siempre|{0}, en otra app|No se puede eliminar mientras tenga elementos vinculados ({0}), salvo que se eliminen también.|{0}: sin cambios, y siguen nombrándolo.|{0}: se conserva, con “{1}” vacío.|
“{0}” nombra uno que ya no existe: {1}.|Mostrar|Mostrar|Vaciar|Vaciar “{0}”: {1}|Ninguno tiene nada vinculado.|
Uno de ellos no tiene nada vinculado.|{0} de ellos no tienen nada vinculado.|Mostrar los que no tienen nada vinculado: {0}|“{0}” ahora está vacío: {1}.`,
    pt: `Como estão ligados|O que pertence a quê neste app e o que acontece com o resto quando um é removido. Ligações de outros apps não são contadas.|Pertence a|Tem|Quando um é removido|Nada mais muda.|
outro item: {0}|{0}, sempre|{0}, em outro app|Não pode ser removido enquanto tiver itens ligados ({0}), a menos que sejam removidos junto.|{0}: sem mudanças, e continuam citando o item.|{0}: permanece, com “{1}” vazio.|
“{0}” cita um que não existe mais: {1}.|Mostrar|Mostrar|Esvaziar|Esvaziar “{0}”: {1}|Nada está ligado a nenhum deles.|
Nada está ligado a um deles.|Nada está ligado a {0} deles.|Mostrar os que não têm nada ligado: {0}|“{0}” agora está vazio: {1}.`,
    it: `Come sono collegati|Che cosa va con che cosa in questa app e che cosa succede al resto quando un elemento viene rimosso. I collegamenti da altre app non sono contati.|Appartiene a|Contiene|Quando un elemento viene rimosso|Non cambia altro.|
altro elemento: {0}|{0}, sempre|{0}, in un’altra app|Non si può rimuovere finché ha elementi collegati ({0}), a meno che non vengano rimossi insieme.|{0}: nessuna modifica, il nome resta indicato.|{0}: resta, con “{1}” vuoto.|
“{0}” indica un elemento che non esiste più: {1}.|Mostra|Mostra|Svuota|Svuota “{0}”: {1}|Nessuno ha qualcosa di collegato.|
Uno di questi non ha nulla di collegato.|{0} di questi non hanno nulla di collegato.|Mostra quelli senza nulla di collegato: {0}|“{0}” ora è vuoto: {1}.`,
    nl: `Hoe ze gekoppeld zijn|Wat in deze app waarbij hoort en wat er met de rest gebeurt als er een wordt verwijderd. Koppelingen vanuit andere apps tellen niet mee.|Hoort bij|Heeft|Als er een wordt verwijderd|Verder verandert er niets.|
een ander item: {0}|{0}, altijd|{0}, in een andere app|Kan niet weg zolang er nog items bij horen ({0}), tenzij die ook weggaan.|{0}: blijft zoals het is en noemt het nog steeds.|{0}: blijft, met “{1}” leeg.|
“{0}” noemt iets wat er niet meer is: {1}.|Tonen|Tonen|Leegmaken|“{0}” leegmaken: {1}|Aan geen ervan is iets gekoppeld.|
Aan een ervan is niets gekoppeld.|Aan {0} ervan is niets gekoppeld.|Tonen waar niets aan gekoppeld is: {0}|“{0}” is nu leeg: {1}.`,
    sv: `Så är de länkade|Vad som hör till vad i appen och vad som händer med resten när en post tas bort. Länkar från andra appar räknas inte.|Hör till|Har|När en tas bort|Inget annat ändras.|
en annan post: {0}|{0}, alltid|{0}, i en annan app|Kan inte tas bort så länge något hör till den ({0}), om det inte också tas bort.|{0}: ändras inte och nämner den fortfarande.|{0}: blir kvar, med ”{1}” tomt.|
”{0}” nämner något som inte finns längre: {1}.|Visa|Visa|Töm|Töm ”{0}”: {1}|Inget är länkat till någon av dem.|
Inget är länkat till en av dem.|Inget är länkat till {0} av dem.|Visa dem som inget är länkat till: {0}|”{0}” är nu tomt: {1}.`,
    pl: `Jak są powiązane|Co do czego należy w tej aplikacji i co dzieje się z resztą po usunięciu jednego wpisu. Powiązania z innych aplikacji nie są liczone.|Należy do|Ma|Po usunięciu jednego|Nic więcej się nie zmienia.|
inny wpis: {0}|{0}, zawsze|{0}, w innej aplikacji|Nie można usunąć, dopóki są powiązane wpisy ({0}), chyba że zostaną usunięte razem.|{0}: bez zmian, nazwa nadal jest tam podana.|{0}: pozostaje, pole „{1}” będzie puste.|
„{0}” wskazuje wpis, którego już nie ma: {1}.|Pokaż|Pokaż|Opróżnij|Opróżnij „{0}”: {1}|Z żadnym z nich nic nie jest powiązane.|
Z jednym z nich nic nie jest powiązane.|Bez żadnych powiązań: {0}.|Pokaż te bez powiązań: {0}|„{0}” jest teraz puste: {1}.`,
    tr: `Nasıl bağlılar|Bu uygulamada neyin neye ait olduğu ve biri kaldırılınca kalanlara ne olduğu. Diğer uygulamalardan gelen bağlantılar sayılmaz.|Ait olduğu|İçerdiği|Biri kaldırıldığında|Başka bir şey değişmez.|
başka bir kayıt: {0}|{0}, her zaman|{0}, başka bir uygulamada|Bağlı kayıtlar varken kaldırılamaz ({0}); birlikte kaldırılırlarsa olur.|{0}: olduğu gibi kalır ve adını taşımayı sürdürür.|{0}: kalır, “{1}” boşalır.|
“{0}” artık olmayan bir kaydı gösteriyor: {1}.|Göster|Göster|Boşalt|“{0}” alanını boşalt: {1}|Hiçbirine bağlı bir şey yok.|
Birine bağlı bir şey yok.|{0} tanesine bağlı bir şey yok.|Hiçbir şeyin bağlı olmadıklarını göster: {0}|“{0}” artık boş: {1}.`,
    ru: `Как они связаны|Что к чему относится в этом приложении и что будет с остальным, если удалить одну запись. Ссылки из других приложений не учитываются.|Относится к|Содержит|При удалении|Больше ничего не изменится.|
другая запись: {0}|{0}, всегда|{0}, в другом приложении|Нельзя удалить, пока есть связанные записи ({0}), если не удалить их вместе.|{0}: без изменений, название там останется.|{0}: останется, поле «{1}» станет пустым.|
«{0}» указывает на запись, которой уже нет: {1}.|Показать|Показать|Очистить|Очистить «{0}»: {1}|Ни с одной из них ничего не связано.|
С одной из них ничего не связано.|Без связей: {0}.|Показать записи без связей: {0}|«{0}» теперь пусто: {1}.`,
    id: `Cara semuanya terhubung|Apa yang terkait dengan apa di aplikasi ini, dan apa yang terjadi pada sisanya saat satu dihapus. Tautan dari aplikasi lain tidak dihitung.|Bagian dari|Memiliki|Saat satu dihapus|Tidak ada lagi yang berubah.|
catatan lain: {0}|{0}, selalu|{0}, di aplikasi lain|Tidak bisa dihapus selama masih ada yang terkait ({0}), kecuali ikut dihapus.|{0}: tetap seperti semula dan masih menyebutnya.|{0}: tetap ada, dengan “{1}” kosong.|
“{0}” menyebut yang sudah tidak ada: {1}.|Tampilkan|Tampilkan|Kosongkan|Kosongkan “{0}”: {1}|Tidak ada yang terhubung ke satu pun di antaranya.|
Tidak ada yang terhubung ke satu di antaranya.|Tidak ada yang terhubung ke {0} di antaranya.|Tampilkan yang tidak terhubung dengan apa pun: {0}|“{0}” sekarang kosong: {1}.`,
    vi: `Chúng liên kết thế nào|Mục nào thuộc về mục nào trong ứng dụng này và phần còn lại ra sao khi một mục bị xóa. Liên kết từ ứng dụng khác không được tính.|Thuộc về|Có|Khi một mục bị xóa|Không có gì khác thay đổi.|
mục khác: {0}|{0}, luôn luôn|{0}, trong ứng dụng khác|Không thể xóa khi còn mục liên quan ({0}), trừ khi xóa cùng.|{0}: giữ nguyên và vẫn ghi tên mục đó.|{0}: vẫn còn, “{1}” để trống.|
“{0}” ghi một mục không còn nữa: {1}.|Hiện|Hiện|Làm trống|Làm trống “{0}”: {1}|Không có gì liên kết với mục nào trong số này.|
Không có gì liên kết với một mục trong số này.|Không có gì liên kết với {0} mục trong số này.|Hiện các mục không có liên kết: {0}|“{0}” hiện đã trống: {1}.`,
    hi: `ये कैसे जुड़े हैं|इस ऐप में क्या किससे जुड़ा है, और एक को हटाने पर बाकी का क्या होता है। दूसरे ऐप के लिंक नहीं गिने गए हैं।|इससे संबंधित|इसमें हैं|एक को हटाने पर|और कुछ नहीं बदलता।|
कोई दूसरा: {0}|{0}, हमेशा|{0}, दूसरे ऐप में|जब तक इससे कुछ जुड़ा है ({0}), इसे हटाया नहीं जा सकता, जब तक वे भी साथ न हटें।|{0}: वैसे ही रहेंगे और इसका नाम दिखाते रहेंगे।|{0}: बने रहेंगे, “{1}” खाली हो जाएगा।|
“{0}” में ऐसा नाम है जो अब मौजूद नहीं: {1}।|दिखाएँ|दिखाएँ|खाली करें|“{0}” खाली करें: {1}|इनमें से किसी से कुछ नहीं जुड़ा है।|
इनमें से एक से कुछ नहीं जुड़ा है।|इनमें से {0} से कुछ नहीं जुड़ा है।|वे दिखाएँ जिनसे कुछ नहीं जुड़ा: {0}|“{0}” अब खाली है: {1}।`,
    ta: `இவை எப்படி இணைக்கப்பட்டுள்ளன|இந்தச் செயலியில் எது எதற்கு உரியது, ஒன்றை நீக்கினால் மற்றவை என்ன ஆகும் என்பது இங்கே. பிற செயலிகளின் இணைப்புகள் கணக்கில் இல்லை.|இதற்கு உரியது|இதில் உள்ளவை|ஒன்றை நீக்கினால்|வேறு எதுவும் மாறாது.|
வேறொன்று: {0}|{0}, எப்போதும்|{0}, வேறொரு செயலியில்|இதனுடன் இணைந்தவை இருக்கும் வரை ({0}) நீக்க முடியாது; அவையும் சேர்ந்து நீங்கினால் முடியும்.|{0}: அப்படியே இருக்கும், இதன் பெயரும் அதில் இருக்கும்.|{0}: இருக்கும், “{1}” காலியாகும்.|
“{0}” இப்போது இல்லாத ஒன்றைக் குறிக்கிறது: {1}.|காட்டு|காட்டு|காலி செய்|“{0}” காலி செய்: {1}|இவற்றில் எதனுடனும் எதுவும் இணைக்கப்படவில்லை.|
இவற்றில் ஒன்றுடன் எதுவும் இணைக்கப்படவில்லை.|இவற்றில் {0} உடன் எதுவும் இணைக்கப்படவில்லை.|எதுவும் இணைக்கப்படாதவற்றைக் காட்டு: {0}|“{0}” இப்போது காலியாக உள்ளது: {1}.`,
    te: `ఇవి ఎలా లింక్ అయ్యాయి|ఈ యాప్‌లో ఏది దేనికి చెందుతుంది, ఒకటి తీసివేస్తే మిగతావి ఏమవుతాయి అనేది ఇక్కడ ఉంది. ఇతర యాప్‌ల లింక్‌లు లెక్కించబడవు.|దీనికి చెందుతుంది|ఇందులో ఉన్నవి|ఒకటి తీసివేసినప్పుడు|ఇంకేమీ మారదు.|
మరొకటి: {0}|{0}, ఎల్లప్పుడూ|{0}, మరో యాప్‌లో|దీనికి లింక్ అయినవి ఉన్నంత వరకు ({0}) తీసివేయలేరు; అవి కూడా కలిసి తీసివేస్తే కుదురుతుంది.|{0}: అలాగే ఉంటాయి, దీని పేరు కూడా ఉంటుంది.|{0}: ఉంటాయి, “{1}” ఖాళీ అవుతుంది.|
“{0}” ఇప్పుడు లేని దాన్ని సూచిస్తోంది: {1}.|చూపించు|చూపించు|ఖాళీ చేయి|“{0}” ఖాళీ చేయి: {1}|వీటిలో దేనికీ ఏదీ లింక్ కాలేదు.|
వీటిలో ఒకదానికి ఏదీ లింక్ కాలేదు.|వీటిలో {0} వాటికి ఏదీ లింక్ కాలేదు.|ఏదీ లింక్ కానివి చూపించు: {0}|“{0}” ఇప్పుడు ఖాళీగా ఉంది: {1}.`,
    ar: `كيف ترتبط ببعضها|ما ينتمي إلى ماذا في هذا التطبيق، وما يحدث للباقي عند إزالة أحد العناصر. لا تُحتسب الروابط من التطبيقات الأخرى.|ينتمي إلى|يحتوي على|عند إزالة عنصر|لا يتغير شيء آخر.|
عنصر آخر: {0}|{0}، دائمًا|{0}، في تطبيق آخر|لا يمكن إزالته ما دامت هناك عناصر مرتبطة به ({0})، إلا إذا أُزيلت معه.|{0}: يبقى كما هو ويظل يذكر اسمه.|{0}: يبقى، ويصبح “{1}” فارغًا.|
“{0}” يشير إلى عنصر لم يعد موجودًا: {1}.|عرض|عرض|تفريغ|تفريغ “{0}”: {1}|لا شيء مرتبط بأي منها.|
لا شيء مرتبط بواحد منها.|عدد ما لا يرتبط به شيء: {0}.|عرض ما لا يرتبط به شيء: {0}|“{0}” فارغ الآن: {1}.`,
    ja: `リンクの関係|このアプリで何が何に属しているか、1 件を削除すると残りがどうなるかを示します。ほかのアプリからのリンクは数えていません。|属する先|含むもの|1 件を削除すると|ほかには何も変わりません。|
別の{0}|{0}（必須）|{0}（別のアプリ）|{0}がある間は削除できません。一緒に削除する場合は可能です。|{0}はそのまま残り、名前も残ります。|{0}は残り、「{1}」は空になります。|
{1}の「{0}」が、もうないものを指しています。|表示|表示|空にする|{1}の「{0}」を空にする|どれにも何もリンクされていません。|
1 件には何もリンクされていません。|{0} 件には何もリンクされていません。|何もリンクされていない{0}を表示|{1}の「{0}」は空になりました。`,
    ko: `연결 관계|이 앱에서 무엇이 무엇에 속하는지, 하나를 삭제하면 나머지가 어떻게 되는지 보여 줍니다. 다른 앱에서 온 연결은 세지 않습니다.|속한 곳|포함하는 것|하나를 삭제하면|다른 것은 바뀌지 않습니다.|
다른 항목: {0}|{0}, 항상|{0}, 다른 앱에 있음|연결된 항목이 있는 동안에는 삭제할 수 없습니다({0}). 함께 삭제하면 가능합니다.|{0}: 그대로 남고 이름도 계속 표시됩니다.|{0}: 남고 “{1}” 항목은 비워집니다.|
“{0}” 항목이 더 이상 없는 것을 가리킵니다: {1}|보기|보기|비우기|“{0}” 비우기: {1}|어느 것에도 연결된 것이 없습니다.|
그중 하나에는 연결된 것이 없습니다.|그중 {0}개에는 연결된 것이 없습니다.|연결된 것이 없는 항목 보기: {0}|“{0}” 항목이 비워졌습니다: {1}`,
    zh: `它们如何关联|此应用中什么属于什么，以及移除一条后其余内容会怎样。来自其他应用的关联不计算在内。|属于|包含|移除一条时|其他内容不变。|
另一条{0}|{0}，必填|{0}，保存在其他应用中|仍有{0}与它关联时无法移除，除非一并移除。|{0}保持不变，仍会写着它的名称。|{0}会保留，“{1}”变为空。|
{1}的“{0}”指向已不存在的内容。|显示|显示|清空|清空{1}的“{0}”|它们都没有任何关联。|
其中一条没有任何关联。|其中 {0} 条没有任何关联。|显示没有任何关联的{0}|{1}的“{0}”现已清空。`,
  },
};
