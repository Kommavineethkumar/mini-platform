// @vitest-environment happy-dom
// A page in another language: what changes on it by itself, what a journey hangs on, a page that is no page, and the offer to watch it.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { figureChange, meaningfulChanges } from "./lookAgain";
import { parseWatchPage, watchPageScript } from "./watchOfferPage";
import { readingProblem } from "../watch/core/health";
import { detailsChanged } from "../watch/core/pageDetails";
import { diffLines, ruleOf } from "../watch/core/rule";

describe("a date, a clock or a counter is no change", () => {
  it.each([
    ["Aktualisiert am 12. März 2026", "Aktualisiert am 24. Dezember 2026"], ["vor 5 Minuten", "vor 2 Stunden"], ["1.204 Aufrufe", "1.311 Aufrufe"], ["Publié il y a 5 minutes", "Publié il y a 2 heures"], ["Actualizado el 3 de enero", "Actualizado el 14 de febrero"],
    ["Aggiornato il 3 gennaio alle 10:15", "Aggiornato il 4 febbraio alle 11:20"], ["há 2 dias", "há 3 semanas"], ["3 uur geleden", "2 dagen geleden"], ["Seite 2 von 5", "Seite 3 von 5"],
    ["अपडेट: 12 मार्च 2026", "अपडेट: 24 दिसंबर 2026"], ["5 मिनट पहले", "2 घंटे पहले"], ["१२ मार्च २०२६", "२४ दिसंबर २०२६"], ["1,204 बार देखा गया", "1,311 बार देखा गया"], ["१० मिनिटांपूर्वी", "१२ मिनिटांपूर्वी"],
    ["১২ মার্চ ২০২৬", "২৪ ডিসেম্বর ২০২৬"], ["৫ মিনিট আগে", "২ ঘণ্টা আগে"], ["12 மார்ச் 2026", "24 டிசம்பர் 2026"], ["5 நிமிடங்களுக்கு முன்பு", "2 மணிநேரத்திற்கு முன்பு"], ["12 మార్చి 2026", "24 డిసెంబర్ 2026"], ["5 నిమిషాల క్రితం", "2 గంటల క్రితం"],
    ["12 માર્ચ 2026", "24 ડિસેમ્બર 2026"], ["12 ಮಾರ್ಚ್ 2026", "24 ಡಿಸೆಂಬರ್ 2026"], ["12 മാർച്ച് 2026", "24 ഡിസംബർ 2026"], ["12 ਮਾਰਚ 2026", "24 ਦਸੰਬਰ 2026"], ["۱۲ مارچ ۲۰۲۶", "۲۴ دسمبر ۲۰۲۶"],
  ])("%s", (before, now) => expect(diffLines([before, "x"], [now, "x"]).worth).toBe(false));
  it("still tells of a price, a fare and a rate, in the page's own digits", () => {
    expect(figureChange("किराया ४५० रुपये", "किराया ५२० रुपये")?.parts).toEqual(["किराया ", { from: "४५० रुपये", to: "५२० रुपये" }]);
    for (const [a, b] of [["கட்டணம் 450", "கட்டணம் 520"], ["ভাড়া ৳৪৫০", "ভাড়া ৳৫২০"], ["Miete 450", "Miete 520"], ["Zinssatz 3,5 %", "Zinssatz 3,25 %"]] as const) expect(figureChange(a, b), a).toBeDefined();
  });
  it("still tells of a new line", () => {
    expect(meaningfulChanges("पंजीकरण अभी बंद है", "पंजीकरण अभी बंद है\n\nऑनलाइन पंजीकरण आज से शुरू हो गया है").added).toBe(1);
  });
});

describe("a time, a gate or a status", () => {
  const to = (before: string[], now: string[]) => detailsChanged(before, now).map((d) => `${d.was} > ${d.now}`);
  it.each([
    [["Gleis", "4"], ["Gleis", "7"], "Gleis 4 > Gleis 7"], [["Abfahrt 14 Uhr"], ["Abfahrt 15 Uhr"], "Abfahrt 14 Uhr > Abfahrt 15 Uhr"], [["Statut : à l’heure"], ["Statut : retardé"], "Statut : à l’heure > Statut : retardé"], [["Départ 14h30, voie 3"], ["Départ 14h55, voie 3"], "Départ 14h30, voie 3 > Départ 14h55, voie 3"],
    [["Puerta", "B12"], ["Puerta", "C2"], "Puerta B12 > Puerta C2"], [["Il treno è in orario"], ["Il treno è in ritardo"], "Il treno è in orario > Il treno è in ritardo"], [["Portão 12"], ["Portão 14"], "Portão 12 > Portão 14"], [["Spoor 5a"], ["Spoor 7b"], "Spoor 5a > Spoor 7b"],
    [["प्लेटफॉर्म", "4"], ["प्लेटफॉर्म", "7"], "प्लेटफॉर्म 4 > प्लेटफॉर्म 7"], [["प्रस्थान १०:१५"], ["प्रस्थान ११:०५"], "प्रस्थान १०:१५ > प्रस्थान ११:०५"], [["स्थिति: समय पर"], ["स्थिति: रद्द"], "स्थिति: समय पर > स्थिति: रद्द"], [["मुलाकात सुबह 10 बजे"], ["मुलाकात सुबह 11 बजे"], "मुलाकात सुबह 10 बजे > मुलाकात सुबह 11 बजे"],
    [["நடைமேடை 3"], ["நடைமேடை 5"], "நடைமேடை 3 > நடைமேடை 5"], [["நிலை: சரியான நேரத்தில்"], ["நிலை: தாமதம்"], "நிலை: சரியான நேரத்தில் > நிலை: தாமதம்"], [["প্ল্যাটফর্ম ৩"], ["প্ল্যাটফর্ম ৫"], "প্ল্যাটফর্ম ৩ > প্ল্যাটফর্ম ৫"], [["గేట్ 12"], ["గేట్ 14"], "గేట్ 12 > గేట్ 14"],
  ] as [string[], string[], string][])("%j", (before, now, want) => expect(to(before, now)).toEqual([want]));
  it("leaves out when the page was written, and the clock", () => {
    expect(to(["Zuletzt aktualisiert 10:15", "Ortszeit 10:15"], ["Zuletzt aktualisiert 10:20", "Ortszeit 10:20"])).toEqual([]);
    expect(to(["अपडेट: 10:15 बजे"], ["अपडेट: 10:20 बजे"])).toEqual([]);
  });
});

describe("a page that is not the page", () => {
  const at = (title: string, ...lines: string[]) => readingProblem({ url: "https://x.example/a", title, lines, extra: [], data: [], password: false, via: "page" });
  it.each([["Seite", "Bitte bestätigen Sie, dass Sie ein Mensch sind", "human_check"], ["x", "Je ne suis pas un robot", "human_check"], ["x", "मैं रोबोट नहीं हूं", "human_check"], ["Zugriff verweigert", "Fehler", "refused"], ["पेज नहीं मिला", "मुखपृष्ठ पर जाएं", "gone"], ["Página no encontrada", "Volver", "gone"], ["Site en maintenance", "À bientôt", "site_error"], ["Shop", "Bitte aktivieren Sie JavaScript", "empty"]])("%s, %s", (title, line, want) => expect(at(title, line)).toBe(want));
  it("leaves a thing that only sounds like it alone", () => { expect(at("Fahrrad-Wartung zu Hause", "Alles über Kette und Bremse")).toBeNull(); });
});

describe("the offer to watch", () => {
  beforeEach(() => { vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ width: 200, height: 30, top: 10 } as DOMRect); });
  afterEach(() => { document.body.innerHTML = ""; vi.restoreAllMocks(); });
  const read = (body: string) => { document.head.innerHTML = ""; document.body.innerHTML = body; return parseWatchPage(new Function(`return ${watchPageScript}`)()); };
  it.each(["स्टॉक में नहीं है", "স্টক শেষ", "விற்றுத் தீர்ந்தது", "స్టాక్ లేదు", "ઉપલબ્ધ નથી", "Entradas agotadas", "Tutto esaurito", "Lotado", "دستیاب نہیں ہے"])("takes %s for sold out, and its words make a watch", (words) => {
    const facts = read(`<main><h1>Lamp</h1><p>${words}।</p></main>`);
    expect(facts).toMatchObject({ waiting: "soldout", words: words.toLowerCase() });
    expect(ruleOf(`When “${facts?.words}” is gone`)).toEqual({ kind: "says", words: words.toLowerCase(), not: true });
  });
  it("takes “coming soon” when it leads the page", () => { for (const w of ["जल्द आ रहा है", "விரைவில்", "Prochainement", "In arrivo"]) expect(read(`<main><h2>${w}</h2></main>`)?.waiting, w).toBe("notyet"); });
  it("offers nothing on a page that sells", () => { for (const b of ["कार्ट में डालें", "இப்போதே வாங்குங்கள்", "কার্টে যোগ করুন"]) expect(read(`<main><p>Sold out</p><button>${b}</button></main>`)?.waiting, b).toBeUndefined(); });
});
