// How a record of an app made in Builder says that its work is finished, for the app and Mini alike. Pure.
/** A field as the app declares it. `options`: what a choice can be, in order. `label`: what the person called it, where that is not its name. */
export interface StatusFieldFrom { name: string; type: string; options?: readonly string[]; label?: string }
export type StatusField = { name: string; kind: "choice"; options: readonly string[] } | { name: string; kind: "yesno" };
/** What a status field can hold. */
export type StatusValue = string | boolean;

const plain = (s: string): string => s.normalize("NFC").replace(/[\s_-]+/g, " ").trim().toLowerCase();
const DONE = /^(?:all )?(?:done|complete|completed|finished|closed|resolved|solved|fixed|shipped|delivered|released|published|paid|returned|received|sorted|won|hired|over)$/;
/** The same in the languages that Mini's own words in a made app come in (apps/builder/src/core/app/words.ts), with their endings. */
const DONE_ELSEWHERE = new RegExp(
  `^(?:${[
    "erledigt|fertig|fertiggestellt|abgeschlossen|beendet|geschlossen|gelöst|behoben|bezahlt|geliefert|zurückgegeben|veröffentlicht|getan",
    "(?:terminé|fini|achevé|clôturé|fermé|résolu|payé|réglé|livré|rendu|publié|corrigé)e?s?|faite?s?|clos(?:es?)?",
    "(?:hech|terminad|completad|finalizad|acabad|cerrad|resuelt|pagad|entregad|devuelt|publicad|list)[oa]s?",
    "(?:feit|concluíd|completad|encerrad|fechad|resolvid|pag|devolvid)[oa]s?|entregues?",
    "(?:fatt|finit|completat|terminat|risolt|pagat|consegnat|restituit|pubblicat)[oaie]|conclus[oaie]|chius[oaie]",
    "klaar|gedaan|afgerond|voltooid|afgesloten|gesloten|opgelost|betaald|geleverd|afgehandeld|gepubliceerd",
    "klart?|klara|färdigt?|färdiga|avsluta[dt]e?|slutför[dt]a?|stäng[dt]a?|löst|betal[dt]a?|leverera[dt]e?|åtgärda[dt]e?|gjor[dt]a?",
    "(?:gotow|zrobion|zakończon|ukończon|zamknięt|rozwiązan|opłacon|zapłacon|dostarczon|wykonan|zwrócon)[eya]",
    "tamamlandı|bitti|yapıldı|tamam|kapandı|kapatıldı|çözüldü|ödendi|teslim edildi",
    "готов[оаы]?|(?:сделан|выполнен|завершен|завершён|закончен|закрыт|решен|решён|оплачен|доставлен|возвращен)[оаы]?",
    "selesai|sudah selesai|beres|tuntas|lunas|ditutup",
    "(?:đã )?(?:xong|hoàn thành|hoàn tất|đóng|giải quyết|thanh toán)",
    "पूरा|पूरी|पूर्ण|पूरा हुआ|पूरा हो गया|हो गया|समाप्त",
    "முடிந்தது|முடிக்கப்பட்டது|முடிந்துவிட்டது|நிறைவு|நிறைவடைந்தது",
    "పూర్తి|పూర్తయింది|పూర్తైంది|ముగిసింది",
    "تم|مكتملة?|منجزة?|منتهية?|مغلقة?|مدفوعة?|انتهى|انتهت|اكتمل|تم الإنجاز|تم الانتهاء",
    "完了|完了済み|完成|済み?|終了|解決済み|対応済み|支払い?済み|納品済み|返却済み",
    "완료|완료됨|완료함|끝|종료|종료됨|해결|해결됨|(?:결제|지불|배송|처리|작업) ?완료",
    "已?(?:完成|结束|結束|关闭|關閉|解决|解決|付款|支付|交付|归还|歸還|修复|修復)",
  ].join("|")})$`,
  "u",
);
const STATUS = /^(?:status|state|stage|progress|step|column)$/;
/** An option that says the work is finished. "Not done" is not one. */
export const saysDone = (option: string): boolean => {
  const said = plain(option);
  return DONE.test(said) || DONE_ELSEWHERE.test(said);
};

/**
 * The field of a table that says how far its work is, as a Board's columns do: a choice called status or stage with an option that
 * says it is finished, else any choice with one, else a yes or no called done. Null when a record has no such state.
 */
export function statusFieldOf(fields: readonly StatusFieldFrom[]): StatusField | null {
  const choices = fields.filter((f) => f.type === "choice" && (f.options?.length ?? 0) >= 2 && f.options?.some(saysDone));
  const choice = choices.find((f) => STATUS.test(plain(f.name))) ?? choices[0];
  if (choice?.options) return { name: choice.name, kind: "choice", options: choice.options };
  const yes = fields.find((f) => f.type === "yesno" && (saysDone(f.name) || saysDone(f.label ?? "")));
  return yes ? { name: yes.name, kind: "yesno" } : null;
}
