// The words of Say no to cookie notices (Labs, `labsNotices`; docs/design/cookie-notices.md), in the page beside notices.page.js.
// Every pattern is a whole label, never a part of one, so "Reject all" matches and "Reject all and subscribe" doesn't.
(() => {
  const whole = (...p) => new RegExp(`^(?:${p.join("|")})$`.normalize("NFC"), "iu");
  const any = (...p) => new RegExp(p.join("|").normalize("NFC"), "iu");
  const CK = "(?:cookies?|kakor|informasjonskapsler|pliki cookie|trackers?|tracking|traceurs)";

  /** A label that means no and says so by itself: it names cookies, "all", or "only what is needed". */
  const NO = whole(
    // English
    `(?:reject|decline|deny|refuse|disallow)(?: all| everything| optional| additional| other| unnecessary| non-?\\s?essential| non-?\\s?necessary)+(?: ${CK})?(?: (?:and|&) close)?`,
    `(?:reject|decline|deny|refuse) (?:the use of )?${CK}`,
    `(?:accept |allow |use |keep )?only (?:strictly |the )?(?:necessary|essential|required)(?: ${CK})?`,
    `(?:accept |allow |use |keep )?(?:strictly )?(?:necessary|essential|required)(?: ${CK})? only`,
    `(?:continue|proceed) with (?:only )?(?:strictly )?(?:necessary|essential|required)(?: ${CK})?(?: only)?`,
    `continue without (?:accepting|agreeing|consent|consenting|${CK})(?: ${CK})?`,
    // German
    "alles? (?:cookies |optionalen (?:cookies )?|nicht (?:notwendigen|erforderlichen) (?:cookies )?)?(?:ablehnen|verweigern|zurückweisen)", `(?:optionale )?${CK} ablehnen`,
    `nur (?:technisch |unbedingt )?(?:notwendige|erforderliche|essenzielle|essentielle|nötige)n?(?: ${CK})?(?: (?:akzeptieren|zulassen|erlauben|verwenden|annehmen))?`,
    "(?:weiter )?ohne (?:einwilligung|zustimmung|zustimmen|zu akzeptieren|akzeptieren)(?: fortfahren| weiter)?",
    // French
    "tout (?:refuser|rejeter)", "(?:refuser|rejeter) (?:tout|tous)(?: les cookies)?(?: et fermer)?", "(?:je )?(?:refuse|refuser|rejeter) les cookies", "continuer sans accepter", "je refuse tout",
    "(?:accepter |autoriser )?(?:uniquement|seulement) (?:les )?(?:cookies )?(?:strictement )?(?:nécessaires|essentiels|indispensables)", "(?:cookies )?(?:nécessaires|essentiels) (?:uniquement|seulement)",
    // Spanish
    "(?:rechazar|denegar|no aceptar) (?:todo|todas|todos)(?: las cookies)?", "(?:rechazar|denegar) (?:las )?cookies(?: opcionales| no esenciales)?", "continuar sin aceptar",
    "(?:aceptar |usar |permitir )?(?:solo|sólo|solamente|únicamente) (?:las )?(?:cookies )?(?:necesarias|esenciales|imprescindibles)",
    // Italian
    "(?:rifiuta|rifiutare|nega) (?:tutto|tutti)(?: i cookie)?", "rifiuta (?:i )?cookie", "continua senza accettare", "(?:accetta |usa )?solo (?:i )?(?:cookie )?(?:necessari|essenziali|tecnici)",
    // Portuguese
    "(?:rejeitar|recusar|negar) (?:tudo|todos)(?: os cookies)?", "(?:rejeitar|recusar) (?:os )?cookies(?: opcionais| não essenciais)?", "continuar sem aceitar", "(?:aceitar |usar )?(?:apenas|somente|só) (?:os )?(?:cookies )?(?:necessários|essenciais)",
    // Dutch
    "(?:alles|alle cookies|cookies|optionele cookies) (?:weigeren|afwijzen)", "weiger (?:alles|alle cookies|cookies)", "alleen (?:de )?(?:strikt )?(?:noodzakelijke|functionele|essentiële)(?: cookies)?(?: (?:accepteren|toestaan|gebruiken))?", "(?:doorgaan|verder) zonder (?:te )?(?:accepteren|toestemming)",
    // Polish
    "(?:odrzuć|odmów|odrzucam) (?:wszystkie|wszystko|opcjonalne|pliki cookie|cookies)(?: pliki cookie| cookies)?", "(?:akceptuj |zaakceptuj |zezwól na )?tylko (?:niezbędne|konieczne|wymagane)(?: pliki cookie| cookies)?", "kontynuuj bez (?:akceptacji|zgody)",
    // Swedish, Danish, Norwegian
    `(?:avvisa|neka|avböj|afvis|afslå|avvis|avslå) (?:alla|alle|allt|alt|${CK})(?: ${CK})?`, `(?:godkänn |acceptera |tillåt |accepter |tillad |godta |bruk )?(?:endast|bara|kun) (?:nödvändiga|nødvendige)(?: ${CK})?`, `(?:nödvändiga|nødvendige)(?: ${CK})? (?:endast|kun)`,
    // Hindi
    "सभी (?:कुकी |कुकीज़ |कुकीज )?(?:को )?(?:अस्वीकार|अस्वीकृत|नामंज़ूर|रिजेक्ट) ?(?:करें)?", "(?:कुकी|कुकीज़|कुकीज) (?:को )?(?:अस्वीकार|अस्वीकृत) करें", "(?:केवल|सिर्फ़|सिर्फ) (?:आवश्यक|ज़रूरी|जरूरी)(?: कुकी| कुकीज़| कुकीज)?(?: (?:स्वीकार करें|की अनुमति दें|को अनुमति दें))?",
    // Japanese
    "(?:すべて|全て|全部)(?:の)?(?:cookie|クッキー)?(?:を)?(?:拒否|拒否する|拒否します|許可しない)", "(?:cookie|クッキー)を拒否(?:する|します)?", "(?:必須|必要|必要な|最低限必要な|必須の)(?:の)? ?(?:cookie|クッキー)?(?:だけ|のみ)(?:を)?(?:許可|許可する|受け入れる|受け入れ|同意する|使用|使用する)?",
    // Chinese, Russian, Turkish
    "(?:全部|一律)(?:拒绝|拒絕)", "(?:拒绝|拒絕)(?:全部|所有)?(?:的)? ?cookies?", "(?:拒绝|拒絕)(?:全部|所有)", "(?:仅|僅|只)(?:接受|允许|允許|使用)?(?:必要|必需)(?:的)? ?(?:cookies?)?",
    "отклонить (?:все|всё|(?:файлы )?cookie|куки)(?: (?:файлы )?cookie| куки)?", "(?:принять |разрешить )?только (?:необходимые|обязательные)(?: (?:файлы )?cookie| куки)?",
    "(?:tümünü|hepsini|tüm çerezleri|çerezleri) reddet", "(?:yalnızca|sadece) (?:gerekli|zorunlu)(?: çerezler| çerezleri)?(?: (?:kabul et|kullan))?",
  );
  /** A label that means no to anything. It counts only in a box that is plainly about cookies. */
  const NO_HERE = whole(
    "reject", "decline", "deny", "refuse", "(?:i )?disagree", "(?:i )?(?:do not|don't) (?:accept|agree|allow|consent)", "no", "no,? thank(?:s| you)",
    "ablehnen", "verweigern", "ich lehne ab", "nicht (?:zustimmen|akzeptieren|einverstanden)", "nein(?:,? danke)?",
    "refuser", "rejeter", "je refuse", "non(?:,? merci)?", "rechazar", "denegar", "no aceptar", "no acepto", "no,? gracias",
    "rifiuta", "rifiuto", "nega", "non accetto", "no,? grazie", "rejeitar", "recusar", "não aceito", "não aceitar", "não(?:,? obrigad[oa])?",
    "weigeren", "afwijzen", "niet akkoord", "nee(?:,? bedankt)?", "odrzuć", "odmów", "odrzucam", "nie zgadzam się", "nie(?:,? dziękuję)?",
    "avvisa", "neka", "avböj", "nej(?:,? tack| tak)?", "afvis", "afslå", "avvis", "avslå", "nei(?:,? takk)?",
    "अस्वीकार(?: करें)?", "अस्वीकृत करें", "नहीं(?:,? धन्यवाद)?", "拒否(?:する|します)?", "許可しない", "同意しない", "同意しません", "拒绝", "拒絕", "不同意", "отклонить", "отказаться", "не принимать", "нет", "reddet", "hayır",
  );
  /** The way to the notice's own settings. */
  const MORE = whole(
    "(?:let me choose|i want to choose|customi[sz]e|personali[sz]e|configure|more (?:options|choices)|(?:cookies? |privacy |consent |advanced )(?:settings|preferences|options|choices|center|centre)|settings|preferences|manage)",
    "(?:manage|customi[sz]e|change|view|show|open|set|choose|adjust|edit|see|update)(?: my| your| the)?(?: cookies?| privacy| consent)?(?: settings| preferences| options| choices| cookies| purposes)?",
    "(?:cookie-? ?|datenschutz-? ?|privatsphäre-? ?|individuelle |weitere |erweiterte |mehr )?(?:einstellungen|optionen)(?: (?:anpassen|verwalten|ändern|anzeigen|öffnen))?", "anpassen", "konfigurieren", "individuell auswählen", "auswahl anpassen",
    "(?:personnaliser|paramétrer|configurer|gérer|modifier)(?: (?:mes |les |vos |mon )?(?:choix|préférences|paramètres|cookies|options))?", "(?:paramètres|préférences)(?: (?:des |de |en matière de )?(?:cookies|confidentialité))?", "plus d'options",
    "(?:configurar|personalizar|gestionar|administrar|ajustar|ver)(?: (?:las |mis |tus )?(?:cookies|preferencias|opciones|ajustes))?", "(?:configuración|preferencias|ajustes)(?: de (?:las )?(?:cookies|privacidad))?", "más opciones",
    "(?:personalizza|gestisci|configura|modifica|mostra)(?: (?:i |le )?(?:cookie|preferenze|opzioni|scelte|impostazioni|dettagli))?", "(?:impostazioni|preferenze)(?: (?:dei |sui )?cookie)?", "più opzioni",
    "(?:gerir|gerenciar|definir)(?: (?:os |as )?(?:cookies|preferências|opções))?", "(?:configurações|definições|preferências)(?: (?:de |dos )?(?:cookies|privacidade))?", "mais opções",
    "(?:cookie-? ?|privacy-? ?)?(?:instellingen|voorkeuren)(?: (?:aanpassen|beheren|wijzigen|tonen|bekijken))?", "aanpassen", "zelf instellen", "meer opties", "cookies? (?:beheren|instellen)",
    "(?:ustawienia|dostosuj|zarządzaj|preferencje|konfiguruj)(?: (?:plików cookie|cookies|zgodami|zgody|preferencje|preferencjami|ustawienia|ustawieniami|prywatności))?", "więcej opcji",
    "(?:cookie-? ?)?(?:inställningar|indstillinger|innstillinger)(?: för (?:cookies|kakor)| for (?:cookies|informasjonskapsler))?", "(?:anpassa|hantera|tilpas|tilpass|administrer)(?: (?:cookies|kakor|inställningar|indstillinger|innstillinger|val|valg))?",
    "(?:कुकी |कुकीज़ )?(?:सेटिंग|सेटिंग्स|प्राथमिकताएं|प्राथमिकताएँ|विकल्प)(?: (?:प्रबंधित करें|बदलें|देखें))?", "अनुकूलित करें", "(?:cookie|クッキー)?(?:の)?(?:設定|詳細設定|カスタマイズ)(?:する|を管理|を管理する|を変更|を変更する)?", "オプションを管理(?:する)?",
    "(?:cookie ?)?(?:设置|設定|偏好设置|管理选项|自定义)", "(?:настроить|настройки)(?: (?:файлов )?(?:cookie|куки))?", "(?:çerez )?(?:ayarları|ayarlar|tercihleri|tercihler)(?: (?:yönet|özelleştir))?", "özelleştir",
  );
  /** Saves what the switches say. Pressed only once every optional switch is off. */
  const SAVE = whole(
    "(?:save|confirm|apply)(?: (?:and|&) (?:close|exit|continue))?(?: (?:my |your |the |current |these )?(?:selected|selection|choices?|preferences?|settings?|options?)(?: only)?)?", "(?:accept|allow) (?:the |my )?(?:selected|selection)(?: cookies)?",
    "(?:meine )?(?:auswahl|einstellungen|präferenzen)(?: (?:speichern|bestätigen|übernehmen|erlauben|akzeptieren|zulassen))", "speichern(?: (?:und|&) (?:schließen|beenden))?", "ausgewählte (?:akzeptieren|erlauben)",
    "(?:enregistrer|sauvegarder|valider|confirmer)(?: (?:et|&) (?:quitter|fermer))?(?: (?:mes |les |la |ma |mon )?(?:choix|préférences|paramètres|sélection))?",
    "(?:guardar|confirmar)(?: y (?:salir|cerrar))?(?: (?:mis |las |la |mi )?(?:preferencias|selección|configuración|opciones|cambios))?", "(?:salva|conferma)(?: e (?:chiudi|esci|continua))?(?: (?:le |la )?(?:mie )?(?:preferenze|scelte|selezione|impostazioni))?",
    "(?:salvar|guardar|confirmar)(?: e (?:sair|fechar))?(?: (?:as |a |minhas )?(?:preferências|escolhas|seleção|configurações|definições|opções))?", "(?:(?:mijn )?(?:voorkeuren|keuzes|selectie|instellingen) )?(?:opslaan|bevestigen)(?: en sluiten)?", "selectie toestaan",
    "zapisz(?: i (?:zamknij|wyjdź))?(?: (?:ustawienia|wybór|preferencje|moje wybory))?", "spara(?: (?:val|mina val|inställningar))?", "gem(?: (?:valg|indstillinger))?", "lagre(?: (?:valg|innstillinger))?",
    "(?:(?:मेरी |मेरे )?(?:पसंद|प्राथमिकताएं|प्राथमिकताएँ|सेटिंग|सेटिंग्स|विकल्प) )?(?:सहेजें|सेव करें)", "(?:設定を|選択を|選択内容を)?(?:保存|保存する|確定|確定する|保存して終了)", "保存(?:设置|設定|选择|偏好)?", "сохранить(?: (?:настройки|выбор|мой выбор))?", "(?:ayarları |tercihleri |seçimleri |seçimlerimi )?kaydet",
  );
  /** Money, a subscription or an account: a notice with such a button is a choice only the person can make. */
  const PAY = any("subscri", "abonn", "abbona", "suscr", "assin(?:e|ar|atura)", "\\babo\\b", "\\bpur\\b", "\\bpay\\b", "\\bpaid\\b", "\\bpayer\\b", "bezahl", "\\bpagar\\b", "\\bpaga\\b", "betal", "płać", "zapłać", "kaufen", "\\bbuy\\b", "purchase", "[€£₹¥$]", "ad-?free", "werbefrei", "sign ?(?:in|up)", "log ?in\\b", "anmelden", "einloggen", "connexion", "se connecter", "s'inscrire", "iniciar sesión", "registr", "accedi", "inloggen", "zaloguj", "購読", "有料", "会員", "ログイン", "सदस्यता", "लॉग ?इन", "订阅", "登录", "подпис", "войти", "abone", "giriş yap");
  /** Yes, in any of these languages. Looked for only after a label was not found to mean no. */
  const YES = any("\\baccept", "\\bagree", "\\ballow", "\\bconsent to", "\\bgot it\\b", "^ok(?:ay)?$", "\\bcontinue\\b", "\\bi understand\\b", "akzept", "zustimm", "einverstanden", "zulassen", "erlauben", "accepte", "autoriser", "d'accord", "acept", "permitir", "accett", "acconsent", "aceit", "concord", "accepteer", "akkoord", "toestaan", "akcept", "zgadzam", "zezw", "godkänn", "tillåt", "tillad", "godta", "स्वीकार", "अनुमति", "सहमत", "同意", "許可", "受け入れ", "接受", "允许", "принять", "принимаю", "соглас", "разреш", "kabul", "izin ver");
  /** The box is about cookies or consent, and says something more of what such a notice says. */
  const ABOUT = any("cookie", "\\bkakor", "\\bkjeks", "informasjonskaps", "\\bconsent", "\\bgdpr\\b", "\\bccpa\\b", "tracking technolog", "einwilligung", "consentement", "traceurs", "consentimiento", "consenso", "consentimento", "toestemming", "\\bzgod", "samtyck", "samtykk", "कुकी", "クッキー", "куки", "çerez");
  const ALSO = any("privacy", "partner", "\\btrack", "analy", "advert", "personal", "experience", "third.part", "necessary", "essential", "statisti", "(?:we|site|website|page) uses? cookies", "datenschutz", "notwendig", "erforderlich", "werbung", "verwende[nt]? .{0,20}cookies", "nutz(?:t|en) .{0,20}cookies", "confidentialit", "publicit", "nécessaire", "utilis", "expérience", "privacidad", "necesari", "utiliza", "usamos", "experiencia", "pubblicit", "necessari", "usa(?:no)? .{0,20}cookie", "experiência", "necessári", "advertent", "noodzakelijk", "gebruik", "prywatno", "reklam", "niezbęd", "używa", "integritet", "annons", "nödvänd", "använd", "privatliv", "nødvendig", "personvern", "bruge?r", "गोपनीयता", "विज्ञापन", "आवश्यक", "अनुभव", "उपयोग", "プライバシー", "広告", "必須", "利用", "使用", "隐私", "隱私", "广告", "конфиденц", "реклам", "использ", "gizlilik", "deneyim", "zorunlu", "kullan");
  /** Not a cookie notice, whatever else it says: age, terms, a newsletter, an order. */
  const OTHER = any(
    "\\b(?:16|18|19|20|21)\\s*(?:\\+|years|yrs|and over|or (?:older|over)|jahre|ans\\b|años|anni|anos|jaar|lat\\b|år|साल|वर्ष|歳|岁|лет|yaş)", "(?:over|under|at least|über|plus de|mayor de) (?:16|18|21)\\b", "age verification", "verify your age", "(?:legal|drinking) age", "altersprüfung", "volljährig", "majeur", "年齢確認",
    "(?:agree|accept|consent)(?:ing)?(?: to)? (?:the |our |these |all )*(?:updated )?(?:terms|conditions)", "(?:nutzungsbedingungen|agb) (?:zu|akzept)", "accepte[rz]? (?:les |nos )?conditions", "acept(?:o|ar) (?:los |nuestros )?términos", "accett(?:o|are) i termini", "利用規約に同意",
    "newsletter", "your e-?mail", "infolettre", "boletín", "メールマガジン", "\\d ?% (?:off|discount|rabatt)", "your location", "near you", "(?:download|get|install) (?:the|our) app",
  );
  /** A switch that is on for the person's good: "Do not sell my data". Turning it off would say yes. */
  const TURNED = any("do not sell", "don't sell", "do not share", "opt(?:ed)?.?out", "\\bobject\\b", "widersprech", "widerspruch", "ne pas vendre", "s'opposer", "no vender", "oponerme", "販売しない");
  const NEEDED = any("strictly", "necessary", "essential", "required", "notwendig", "erforderlich", "essenziell", "nécessaire", "essentiel", "necesari", "necessari", "necessári", "noodzakelijk", "niezbęd", "nödvänd", "nødvendig", "आवश्यक", "ज़रूरी", "必須", "必要", "необходим", "zorunlu", "gerekli");
  return { NO, NO_HERE, MORE, SAVE, PAY, YES, ABOUT, ALSO, OTHER, TURNED, NEEDED };
})()
