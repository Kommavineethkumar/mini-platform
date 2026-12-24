// Single lines of shops and ticket sites in 16 languages, and what each says of whether the thing can be bought. Written apart from the
// word lists of shop/core/stock.ts and stockWords.ts. No native speaker has checked them: docs/design/watch-languages.md.
//
// "none": says nothing of the thing itself, as a line about delivery, another shop, returns or a coupon.
export const STOCK_LINES: Readonly<Record<string, readonly string[]>> = {
  "de": String.raw`
    out | Derzeit nicht verfügbar
    out | Leider ausverkauft
    out | Momentan nicht lieferbar
    in | Auf Lager
    in | Sofort lieferbar
    low 3 | Nur noch 3 Stück auf Lager
    low | Nur noch wenige Tickets verfügbar
    buy | In den Warenkorb
    buy | Tickets kaufen
    ask | Benachrichtigen, wenn verfügbar
    preorder | Jetzt vorbestellen
    ended | Dieser Artikel ist nicht mehr erhältlich
    ended | Produkt eingestellt
    none | Lieferung in 2–3 Werktagen
    none | Kostenlose Rücksendung innerhalb von 30 Tagen
    none | Kundenbewertungen (128)
    none | 10 % Rabatt mit dem Code WINTER10
    none | Größentabelle
    none | In der Filiale Köln derzeit nicht vorrätig
    out | Derzeit leider vergriffen
    out | Restlos ausverkauft
    in | Auf Lager, sofort lieferbar
    in | Verfügbar
    low | Nur noch wenige Tickets
    buy | In den Einkaufswagen
    ask | Benachrichtigen, wenn wieder verfügbar
    none | Nur noch 2 Tage: 10 % Rabatt mit Code WINTER
    none | Lieferzeit 3–5 Werktage
    none | In der Filiale Köln nicht vorrätig
    none | 30 Tage kostenlose Rückgabe
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "fr": String.raw`
    out | Rupture de stock
    out | Actuellement indisponible
    out | Complet
    in | En stock
    in | Disponible immédiatement
    low 2 | Plus que 2 en stock
    low | Dernières places disponibles
    buy | Ajouter au panier
    buy | Réserver mes billets
    ask | M'avertir du retour en stock
    ask | Prévenez-moi quand il est disponible
    preorder | Précommander
    ended | Ce produit n'est plus commercialisé
    ended | Article définitivement épuisé
    none | Livraison offerte dès 49 € d'achat
    none | Retrait gratuit en magasin sous 2 h
    none | Retours gratuits sous 30 jours
    none | Avis clients (87)
    none | Guide des tailles
    none | Indisponible dans votre magasin de Lyon
    out | Victime de son succès
    in | En stock, expédié sous 24 h
    in | Il reste des places
    low | Dernières pièces disponibles
    none | Plus que 3 jours pour profiter de -20 %
    none | Livraison offerte dès 49 €
    none | Indisponible en magasin à Lyon Part-Dieu
    none | Garantie 2 ans
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "es": String.raw`
    out | Agotado
    out | No disponible por el momento
    out | Entradas agotadas
    in | En stock
    in | Disponible
    low 4 | ¡Solo quedan 4!
    low | Últimas unidades
    buy | Añadir a la cesta
    buy | Agregar al carrito
    buy | Comprar entradas
    ask | Avísame cuando esté disponible
    preorder | Comprar en preventa
    ended | Producto descatalogado
    none | Envío gratis a partir de 30 €
    none | Recógelo en tienda en 24 horas
    none | Opiniones de clientes
    none | Guía de tallas
    none | Devoluciones gratuitas durante 30 días
    none | Agotado en la tienda de Sevilla
    out | Producto no disponible por el momento
    in | Disponible para envío inmediato
    low 4 | ¡Solo quedan 4 unidades!
    low | Últimas entradas
    none | Quedan 2 días para usar tu cupón
    none | Recíbelo entre el martes y el jueves
    none | Sin existencias en la tienda de Sevilla
    none | 128 opiniones de clientes
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "it": String.raw`
    out | Esaurito
    out | Attualmente non disponibile
    out | Biglietti esauriti
    in | Disponibile
    in | Disponibilità immediata
    low 2 | Solo 2 rimasti in magazzino
    low | Ultimi pezzi disponibili
    buy | Aggiungi al carrello
    buy | Acquista biglietti
    ask | Avvisami quando è disponibile
    preorder | Preordina ora
    ended | Prodotto fuori produzione
    none | Spedizione gratuita sopra i 39 €
    none | Ritiro in negozio gratuito
    none | Reso gratuito entro 30 giorni
    none | Recensioni dei clienti
    none | Guida alle taglie
    none | Non disponibile nel negozio di Torino
    low 1 | Ne resta solo 1
    low 5 | Solo 5 pezzi rimasti
    low | Ultimi posti disponibili
    ask | Avvisami quando torna disponibile
    none | Ancora 2 giorni per usare il codice sconto
    none | Consegna prevista: 3-4 giorni lavorativi
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "pt": String.raw`
    out | Esgotado
    out | Produto indisponível
    out | Ingressos esgotados
    in | Em estoque
    in | Disponível para envio imediato
    low 5 | Restam apenas 5 unidades
    low | Últimas unidades
    buy | Adicionar ao carrinho
    buy | Comprar agora
    ask | Avise-me quando chegar
    preorder | Comprar na pré-venda
    ended | Produto fora de linha
    ended | Este produto foi descontinuado
    none | Frete grátis acima de R$ 199
    none | Retire na loja em até 2 horas
    none | Trocas e devoluções em até 30 dias
    none | Avaliações de clientes
    none | Guia de tamanhos
    none | Esgotado na loja do Porto
    in | Pronta entrega
    low 2 | Restam apenas 2 unidades
    none | Cupom válido só por mais 2 dias
    none | Indisponível na loja do Shopping Morumbi
    none | Garantia de 12 meses do fabricante
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "nl": String.raw`
    out | Uitverkocht
    out | Tijdelijk niet leverbaar
    out | Niet op voorraad
    in | Op voorraad
    in | Direct leverbaar
    low 3 | Nog maar 3 op voorraad
    low | Laatste kaarten
    buy | In winkelwagen
    buy | Bestel tickets
    ask | Mail mij als het weer op voorraad is
    preorder | Nu pre-orderen
    ended | Dit artikel is niet meer leverbaar
    ended | Uit het assortiment
    none | Voor 23:59 besteld, morgen in huis
    none | Gratis retourneren binnen 30 dagen
    none | Reviews van klanten (56)
    none | Maattabel
    none | Niet op voorraad in filiaal Utrecht
    in | Vandaag besteld, morgen in huis: ruim op voorraad
    none | Nog 2 dagen: 15% korting met code DEAL15
    none | Niet op voorraad in winkel Rotterdam
    none | 30 dagen bedenktijd en gratis retourneren
    none | Klanten geven dit een 8,9
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "hi": String.raw`
    out | आउट ऑफ स्टॉक
    out | स्टॉक में नहीं है
    out | फ़िलहाल उपलब्ध नहीं है
    out | सभी टिकट बिक चुके हैं
    in | स्टॉक में है
    in | उपलब्ध
    low 3 | सिर्फ़ 3 बचे हैं
    low | कुछ ही सीटें बाकी
    buy | कार्ट में डालें
    buy | अभी खरीदें
    ask | उपलब्ध होने पर मुझे सूचित करें
    preorder | प्री-ऑर्डर करें
    ended | यह प्रोडक्ट बंद हो चुका है
    none | ₹499 से ऊपर के ऑर्डर पर मुफ़्त डिलीवरी
    none | 7 दिन में आसान रिटर्न
    none | ग्राहक समीक्षाएं
    none | साइज़ चार्ट
    none | कैश ऑन डिलीवरी उपलब्ध
    none | दिल्ली स्टोर में स्टॉक में नहीं है
    in | स्टॉक में उपलब्ध
    in | टिकट उपलब्ध हैं
    low 2 | सिर्फ़ 2 बचे हैं
    low | सीमित स्टॉक, जल्दी करें
    none | कूपन की वैधता: सिर्फ़ 2 दिन बाकी
    none | 5 दिनों में डिलीवरी
    none | दिल्ली स्टोर में उपलब्ध नहीं
    none | 7 दिन में वापसी की सुविधा
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "hi-Latn": String.raw`
    out | Abhi stock mein nahi hai
    out | Stock khatam ho gaya
    out | Out of stock hai
    in | Stock mein hai
    in | Available hai
    low 2 | Sirf 2 bache hain
    low 5 | Jaldi karein, bas 5 piece bache hain
    buy | Abhi kharidein
    buy | Cart mein daalein
    ask | Stock mein aane par mujhe batayein
    preorder | Abhi pre-order karein
    ended | Ye product band ho chuka hai
    none | Free delivery, 3 din mein ghar par
    none | 7 din mein easy return
    none | Customers kya keh rahe hain
    none | Coupon lagayein aur ₹100 bachayein
    none | Size chart dekhein
    none | Mumbai store mein stock khatam
    out | Abhi available nahi hai
    low 3 | Sirf 3 bache hain
    low | Bas thode hi bache hain, jaldi karein
    ask | Stock aane par mujhe batayein
    none | Offer khatam hone mein 2 din baaki
    none | Free delivery 499 se upar ke order par
    none | Mumbai store mein stock nahi hai
    none | 10 din mein aasaan return
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "ta": String.raw`
    out | ஸ்டாக் இல்லை
    out | அவுட் ஆஃப் ஸ்டாக்
    out | விற்றுத் தீர்ந்தது
    out | தற்போது கிடைக்கவில்லை
    in | ஸ்டாக்கில் உள்ளது
    in | கிடைக்கிறது
    low 3 | 3 மட்டுமே மீதமுள்ளன
    low | சில டிக்கெட்டுகள் மட்டுமே உள்ளன
    buy | இப்போதே வாங்குங்கள்
    buy | கார்ட்டில் சேர்
    ask | ஸ்டாக் வந்ததும் எனக்குத் தெரிவிக்கவும்
    preorder | ப்ரீ-ஆர்டர் செய்யவும்
    ended | இந்தத் தயாரிப்பு நிறுத்தப்பட்டது
    none | இலவச டெலிவரி
    none | 7 நாட்களில் எளிதாகத் திருப்பி அனுப்பலாம்
    none | வாடிக்கையாளர் மதிப்புரைகள்
    none | சைஸ் சார்ட்
    none | சென்னை கடையில் ஸ்டாக் இல்லை
    out | கையிருப்பில் இல்லை
    out | அனைத்து டிக்கெட்டுகளும் விற்றுத் தீர்ந்தன
    in | கையிருப்பில் உள்ளது
    in | டிக்கெட்டுகள் கிடைக்கின்றன
    low 2 | 2 மட்டுமே மீதமுள்ளது
    low | சில மட்டுமே மீதமுள்ளன
    ask | மீண்டும் வந்ததும் எனக்குத் தெரிவி
    none | கூப்பன் முடிய இன்னும் 2 நாட்களே உள்ளன
    none | 4 நாட்களில் டெலிவரி
    none | சென்னை கடையில் கையிருப்பு இல்லை
    none | 1 வருட உத்தரவாதம்
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "te": String.raw`
    out | స్టాక్ లేదు
    out | అవుట్ ఆఫ్ స్టాక్
    out | ప్రస్తుతం అందుబాటులో లేదు
    out | టికెట్లు అన్నీ అమ్ముడయ్యాయి
    in | స్టాక్‌లో ఉంది
    in | అందుబాటులో ఉంది
    low 3 | కేవలం 3 మాత్రమే మిగిలి ఉన్నాయి
    low | కొన్ని సీట్లు మాత్రమే ఉన్నాయి
    buy | ఇప్పుడే కొనండి
    buy | కార్ట్‌కు జోడించండి
    ask | అందుబాటులోకి వచ్చినప్పుడు నాకు తెలియజేయండి
    preorder | ప్రీ-ఆర్డర్ చేయండి
    ended | ఈ ఉత్పత్తి నిలిపివేయబడింది
    none | ఉచిత డెలివరీ
    none | 7 రోజుల్లో సులభంగా రిటర్న్ చేయవచ్చు
    none | కస్టమర్ రివ్యూలు
    none | సైజ్ చార్ట్
    none | హైదరాబాద్ స్టోర్‌లో స్టాక్ లేదు
    out | టికెట్లన్నీ అమ్ముడయ్యాయి
    low 4 | కేవలం 4 మాత్రమే మిగిలి ఉన్నాయి
    low | కొన్ని మాత్రమే మిగిలాయి
    ask | స్టాక్ వచ్చినప్పుడు నాకు తెలియజేయండి
    none | ఆఫర్ ముగియడానికి ఇంకా 2 రోజులు మాత్రమే
    none | 3 రోజుల్లో డెలివరీ
    none | 10 రోజుల్లో రిటర్న్ చేయవచ్చు
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "bn": String.raw`
    out | স্টক শেষ
    out | আউট অফ স্টক
    out | এই মুহূর্তে পাওয়া যাচ্ছে না
    out | সব টিকিট বিক্রি হয়ে গেছে
    in | স্টকে আছে
    in | পাওয়া যাচ্ছে
    low 3 | আর মাত্র ৩টি বাকি
    low | সীমিত সংখ্যক আসন বাকি
    buy | এখনই কিনুন
    buy | কার্টে যোগ করুন
    ask | স্টকে এলে আমাকে জানান
    preorder | প্রি-অর্ডার করুন
    ended | এই পণ্যটি আর তৈরি হয় না
    none | ৩ থেকে ৫ দিনের মধ্যে ডেলিভারি
    none | ৭ দিনের মধ্যে সহজ রিটার্ন
    none | ক্রেতাদের রিভিউ
    none | সাইজ চার্ট
    none | ঢাকার শোরুমে স্টক শেষ
    out | স্টকে নেই
    in | এখন পাওয়া যাচ্ছে
    low 3 | মাত্র ৩টি বাকি আছে
    low | অল্প কয়েকটি বাকি
    none | কুপনের মেয়াদ আর মাত্র ২ দিন
    none | ৩-৫ দিনের মধ্যে ডেলিভারি
    none | কলকাতা শোরুমে স্টক নেই
    none | ৭ দিনের মধ্যে ফেরতযোগ্য
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "mr": String.raw`
    out | स्टॉक संपला
    out | आउट ऑफ स्टॉक
    out | सध्या उपलब्ध नाही
    out | सर्व तिकिटे विकली गेली आहेत
    in | स्टॉकमध्ये आहे
    in | उपलब्ध आहे
    low 3 | फक्त 3 शिल्लक
    low | मोजक्याच जागा शिल्लक
    buy | आता खरेदी करा
    buy | कार्टमध्ये टाका
    ask | उपलब्ध झाल्यावर मला कळवा
    preorder | प्री-ऑर्डर करा
    ended | हे उत्पादन बंद करण्यात आले आहे
    none | ₹499 वरील ऑर्डरवर मोफत डिलिव्हरी
    none | 7 दिवसांत सहज परत करा
    none | ग्राहकांचे अभिप्राय
    none | साइज चार्ट
    none | पुणे दुकानात स्टॉक संपला
    out | स्टॉक संपला आहे
    in | स्टॉकमध्ये उपलब्ध
    in | तिकिटे उपलब्ध आहेत
    low 5 | फक्त 5 शिल्लक
    low | शेवटचे काही नग शिल्लक
    none | ऑफर संपायला फक्त 2 दिवस शिल्लक
    none | 4 दिवसांत घरपोच
    none | पुणे दुकानात उपलब्ध नाही
    none | 1 वर्षाची वॉरंटी
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "gu": String.raw`
    out | સ્ટોકમાં નથી
    out | આઉટ ઓફ સ્ટોક
    out | હાલમાં ઉપલબ્ધ નથી
    out | બધી ટિકિટ વેચાઈ ગઈ છે
    in | સ્ટોકમાં છે
    in | ઉપલબ્ધ છે
    low 3 | ફક્ત 3 બાકી
    low | થોડી જ સીટો બાકી
    buy | હમણાં ખરીદો
    buy | કાર્ટમાં ઉમેરો
    ask | ઉપલબ્ધ થાય ત્યારે મને જાણ કરો
    preorder | પ્રી-ઓર્ડર કરો
    ended | આ પ્રોડક્ટ બંધ થઈ ગઈ છે
    none | મફત ડિલિવરી
    none | 7 દિવસમાં સરળ રિટર્ન
    none | ગ્રાહકોના રિવ્યૂ
    none | સાઇઝ ચાર્ટ
    none | અમદાવાદ સ્ટોરમાં સ્ટોક નથી
    low 2 | માત્ર 2 બાકી
    low | થોડા જ નંગ બાકી છે
    ask | સ્ટોકમાં આવે ત્યારે મને જણાવો
    none | કૂપન માટે માત્ર 2 દિવસ બાકી
    none | 5 દિવસમાં ડિલિવરી
    none | અમદાવાદ સ્ટોરમાં ઉપલબ્ધ નથી
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "kn": String.raw`
    out | ಸ್ಟಾಕ್ ಇಲ್ಲ
    out | ಔಟ್ ಆಫ್ ಸ್ಟಾಕ್
    out | ಪ್ರಸ್ತುತ ಲಭ್ಯವಿಲ್ಲ
    out | ಎಲ್ಲಾ ಟಿಕೆಟ್‌ಗಳು ಮಾರಾಟವಾಗಿವೆ
    in | ಸ್ಟಾಕ್‌ನಲ್ಲಿದೆ
    in | ಲಭ್ಯವಿದೆ
    low 3 | ಕೇವಲ 3 ಮಾತ್ರ ಉಳಿದಿವೆ
    low | ಕೆಲವೇ ಸೀಟುಗಳು ಬಾಕಿ
    buy | ಈಗಲೇ ಖರೀದಿಸಿ
    buy | ಕಾರ್ಟ್‌ಗೆ ಸೇರಿಸಿ
    ask | ಲಭ್ಯವಾದಾಗ ನನಗೆ ತಿಳಿಸಿ
    preorder | ಪ್ರೀ-ಆರ್ಡರ್ ಮಾಡಿ
    ended | ಈ ಉತ್ಪನ್ನವನ್ನು ಸ್ಥಗಿತಗೊಳಿಸಲಾಗಿದೆ
    none | ಉಚಿತ ಡೆಲಿವರಿ
    none | 7 ದಿನಗಳಲ್ಲಿ ಸುಲಭ ರಿಟರ್ನ್
    none | ಗ್ರಾಹಕರ ವಿಮರ್ಶೆಗಳು
    none | ಸೈಜ್ ಚಾರ್ಟ್
    none | ಬೆಂಗಳೂರು ಮಳಿಗೆಯಲ್ಲಿ ಸ್ಟಾಕ್ ಇಲ್ಲ
    out | ಟಿಕೆಟ್‌ಗಳು ಮಾರಾಟವಾಗಿವೆ
    low | ಕೆಲವೇ ಉಳಿದಿವೆ
    ask | ಸ್ಟಾಕ್ ಬಂದಾಗ ನನಗೆ ತಿಳಿಸಿ
    none | ಕೂಪನ್‌ಗೆ ಇನ್ನು 2 ದಿನ ಮಾತ್ರ ಬಾಕಿ
    none | 4 ದಿನಗಳಲ್ಲಿ ಡೆಲಿವರಿ
    none | ಮೈಸೂರು ಅಂಗಡಿಯಲ್ಲಿ ಸ್ಟಾಕ್ ಇಲ್ಲ
    none | 1 ವರ್ಷದ ವಾರಂಟಿ
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "ml": String.raw`
    out | സ്റ്റോക്കില്ല
    out | ഔട്ട് ഓഫ് സ്റ്റോക്ക്
    out | ഇപ്പോൾ ലഭ്യമല്ല
    out | ടിക്കറ്റുകളെല്ലാം വിറ്റുതീർന്നു
    in | സ്റ്റോക്കുണ്ട്
    in | ലഭ്യമാണ്
    low 3 | ഇനി 3 എണ്ണം മാത്രം
    low | കുറച്ച് സീറ്റുകൾ മാത്രം ബാക്കി
    buy | ഇപ്പോൾ വാങ്ങുക
    buy | കാർട്ടിലേക്ക് ചേർക്കുക
    ask | ലഭ്യമാകുമ്പോൾ എന്നെ അറിയിക്കുക
    preorder | പ്രീ-ഓർഡർ ചെയ്യുക
    ended | ഈ ഉൽപ്പന്നം നിർത്തലാക്കി
    none | സൗജന്യ ഡെലിവറി
    none | 7 ദിവസത്തിനുള്ളിൽ റിട്ടേൺ ചെയ്യാം
    none | ഉപഭോക്തൃ അവലോകനങ്ങൾ
    none | സൈസ് ചാർട്ട്
    none | കൊച്ചി ഷോറൂമിൽ സ്റ്റോക്കില്ല
    out | ടിക്കറ്റുകൾ വിറ്റുതീർന്നു
    in | ഇപ്പോൾ ലഭ്യമാണ്
    low 2 | ഇനി 2 എണ്ണം മാത്രം
    low | കുറച്ചെണ്ണം മാത്രം ബാക്കി
    ask | സ്റ്റോക്ക് വരുമ്പോൾ എന്നെ അറിയിക്കുക
    none | ഓഫർ തീരാൻ ഇനി 2 ദിവസം മാത്രം
    none | 5 ദിവസത്തിനുള്ളിൽ ഡെലിവറി
    none | 10 ദിവസത്തിനകം തിരിച്ചുനൽകാം
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "pa": String.raw`
    out | ਸਟਾਕ ਵਿੱਚ ਨਹੀਂ ਹੈ
    out | ਆਊਟ ਆਫ਼ ਸਟਾਕ
    out | ਇਸ ਵੇਲੇ ਉਪਲਬਧ ਨਹੀਂ
    out | ਸਾਰੀਆਂ ਟਿਕਟਾਂ ਵਿਕ ਗਈਆਂ
    in | ਸਟਾਕ ਵਿੱਚ ਹੈ
    in | ਉਪਲਬਧ ਹੈ
    low 3 | ਸਿਰਫ਼ 3 ਬਾਕੀ
    low | ਥੋੜ੍ਹੀਆਂ ਹੀ ਸੀਟਾਂ ਬਾਕੀ ਹਨ
    buy | ਹੁਣੇ ਖਰੀਦੋ
    buy | ਕਾਰਟ ਵਿੱਚ ਪਾਓ
    ask | ਉਪਲਬਧ ਹੋਣ 'ਤੇ ਮੈਨੂੰ ਦੱਸੋ
    preorder | ਪ੍ਰੀ-ਆਰਡਰ ਕਰੋ
    ended | ਇਹ ਪ੍ਰੋਡਕਟ ਬੰਦ ਹੋ ਚੁੱਕਾ ਹੈ
    none | ਮੁਫ਼ਤ ਡਿਲੀਵਰੀ
    none | 7 ਦਿਨਾਂ ਵਿੱਚ ਆਸਾਨ ਵਾਪਸੀ
    none | ਗਾਹਕਾਂ ਦੇ ਰਿਵਿਊ
    none | ਸਾਈਜ਼ ਚਾਰਟ
    none | ਲੁਧਿਆਣਾ ਸਟੋਰ ਵਿੱਚ ਸਟਾਕ ਖਤਮ
    low 4 | ਸਿਰਫ਼ 4 ਬਾਕੀ
    low | ਥੋੜ੍ਹੇ ਹੀ ਬਚੇ ਹਨ
    ask | ਸਟਾਕ ਆਉਣ ਤੇ ਮੈਨੂੰ ਦੱਸੋ
    none | ਕੂਪਨ ਦੇ ਸਿਰਫ਼ 2 ਦਿਨ ਬਾਕੀ
    none | 3 ਦਿਨਾਂ ਵਿੱਚ ਡਿਲੀਵਰੀ
    none | ਲੁਧਿਆਣਾ ਸਟੋਰ ਵਿੱਚ ਸਟਾਕ ਨਹੀਂ
    none | 250 ਗਾਹਕਾਂ ਦੇ ਰਿਵਿਊ
  `.split("\n").map((l) => l.trim()).filter(Boolean),
  "ur": String.raw`
    out | آؤٹ آف اسٹاک
    out | اسٹاک میں موجود نہیں
    out | فی الحال دستیاب نہیں ہے
    out | تمام ٹکٹ فروخت ہو چکے ہیں
    in | اسٹاک میں موجود ہے
    in | دستیاب ہے
    low 3 | صرف 3 باقی ہیں
    low | محدود نشستیں باقی ہیں
    buy | ابھی خریدیں
    buy | کارٹ میں شامل کریں
    ask | دستیاب ہونے پر مجھے اطلاع دیں
    preorder | پری آرڈر کریں
    ended | یہ پروڈکٹ بند ہو چکی ہے
    none | مفت ڈیلیوری
    none | 7 دن میں آسان واپسی
    none | صارفین کے تبصرے
    none | سائز چارٹ
    none | لاہور اسٹور میں اسٹاک ختم
    low | محدود تعداد باقی ہے
    ask | دستیاب ہونے پر مجھے مطلع کریں
    none | کوپن ختم ہونے میں صرف 2 دن باقی
    none | 4 دن میں ڈیلیوری
    none | لاہور برانچ میں دستیاب نہیں
    none | 7 دن کے اندر واپسی ممکن
  `.split("\n").map((l) => l.trim()).filter(Boolean),
};
