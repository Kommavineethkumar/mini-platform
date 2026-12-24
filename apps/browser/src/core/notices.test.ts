import { expect, it } from "vitest";
import words from "./noticeWords.page.js?raw";
import { emptyNotices, noticeCall, noticeInstall, readNotice, readNoticeStore, withSiteOff } from "./notices";

type Words = Record<"NO" | "NO_HERE" | "MORE" | "SAVE" | "PAY" | "YES" | "ABOUT" | "ALSO" | "OTHER", RegExp>;
const W = new Function(`return (${words.slice(words.indexOf("(() =>"))})`)() as Words;

it("a whole label means no, in twelve languages and more", () => {
  for (const l of ["reject all", "reject all cookies", "reject additional cookies", "only necessary", "accept only essential cookies", "use necessary cookies only", "continue without accepting", "decline optional cookies",
    "alle ablehnen", "nur notwendige cookies", "nur essenzielle cookies akzeptieren", "weiter ohne einwilligung", "tout refuser", "continuer sans accepter", "refuser tous les cookies", "rechazar todo", "rechazar todas las cookies", "aceptar solo las cookies necesarias",
    "rifiuta tutto", "continua senza accettare", "rejeitar todos", "apenas cookies necessários", "alles weigeren", "alleen noodzakelijke cookies", "odrzuć wszystkie", "tylko niezbędne", "avvisa alla", "endast nödvändiga cookies", "afvis alle", "kun nødvendige", "avvis alle",
    "सभी अस्वीकार करें", "केवल आवश्यक कुकी", "すべて拒否", "必要なクッキーのみ", "拒绝所有", "отклонить все", "tümünü reddet"]) expect(W.NO.test(l.normalize("NFC")), l).toBe(true);
});
it("nothing that says yes, asks for money or only holds such words is a no", () => {
  for (const l of ["accept", "accept all", "accept all cookies", "accept necessary and marketing cookies", "agree", "allow all", "ok", "got it", "continue", "reject all and subscribe", "reject and pay", "subscribe to reject all", "do not reject", "alle akzeptieren", "zustimmen", "alle ablehnen und abo abschließen", "tout accepter",
    "s'abonner pour refuser", "aceptar todo", "accetta tutti", "aceitar todos", "alles accepteren", "सभी स्वीकार करें", "すべて許可", "同意する", "全部接受", "принять все", "tümünü kabul et", "necessary cookies", "reject applicant", "cookie policy", ""]) {
    expect(W.NO.test(l), l).toBe(false); expect(W.NO_HERE.test(l), l).toBe(false); expect(W.SAVE.test(l), l).toBe(false);
  }
});
it("settings and save labels are whole labels too", () => {
  for (const l of ["manage", "cookie settings", "manage preferences", "customize", "more options", "einstellungen", "paramétrer", "configurar", "personalizza", "instellingen", "सेटिंग", "設定", "let me choose"]) expect(W.MORE.test(l), l).toBe(true);
  for (const l of ["cookie policy", "privacy policy", "cookies", "learn more", "accept", "account settings", "manage subscription"]) expect(W.MORE.test(l), l).toBe(false);
  for (const l of ["save", "save & exit", "save preferences", "confirm my choices", "allow selection", "auswahl speichern", "enregistrer mes choix", "設定を保存"]) expect(W.SAVE.test(l), l).toBe(true);
  for (const l of ["accept all", "allow all", "confirm order", "save card", "submit"]) expect(W.SAVE.test(l), l).toBe(false);
});
it("the page's answer is checked", () => {
  const ok = { id: "0123456789abcdef", state: "done", how: "no", why: "", host: "News.example", over: false };
  expect(readNotice(ok)).toEqual({ id: ok.id, state: "done", how: "no", host: "news.example", over: false });
  for (const bad of [null, "done", {}, { ...ok, id: "<b>" }, { ...ok, state: "accept" }, { ...ok, host: 4 }, { ...ok, host: "x".repeat(300) }]) expect(readNotice(bad)).toBeNull();
  expect(readNotice({ ...ok, why: "<script>", how: {} })).toEqual({ id: ok.id, state: "done", how: "no", host: "news.example", over: false });
});
it("each install names its document, and the scripts are whole", () => {
  expect(noticeInstall("_mn1")).not.toBe(noticeInstall("_mn1"));
  expect(noticeInstall("_mn1").length).toBeLessThan(60_000);
  expect(() => new Function(`return ${noticeInstall("_mn1")}`)).not.toThrow();
  expect(noticeCall("_mn1", "say", true)).toContain('window["_mn1"]');
});
it("what is kept is a count, the sites left alone, and that it explained itself", () => {
  const isSite = (s: string) => /^[a-z.]+$/.test(s);
  expect(readNoticeStore({ answered: 3, off: ["a.example", "a.example", "<x>", 4], told: true, more: "x" }, isSite)).toEqual({ answered: 3, off: ["a.example"], told: true });
  for (const bad of [null, [], "x", { answered: -1, off: "a", told: "yes" }]) expect(readNoticeStore(bad, isSite)).toEqual(emptyNotices());
  const off = withSiteOff(emptyNotices(), "a.example", true);
  expect(off.off).toEqual(["a.example"]);
  expect(withSiteOff(off, "a.example", true)).toBe(off);
  expect(withSiteOff(off, "a.example", false).off).toEqual([]);
});
