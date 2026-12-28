// What Mini's own apps know of a record of an app made in Builder (docs/design/made-app-links.md): the task on the Board that was made
// of it, and what a teammate answered when asked for approval. Kept in one room beside the app's shared tables, `<key>.links`, so
// everyone who sees the records sees the same. Mini's window writes it (ui/shell/src/state/recordLinks.ts), the app's page reads it.
// Anyone who may change the records can write it, so whoever reads an entry checks it as someone else's word.
//
// Also here: how a record's own status and a column of the Board say the same thing, for the app, the Board and Mini alike. Pure.
import { oneLine } from "./oneLine";

/** The room of an app's links, and of one of its tables. `key` is the app's own (`x-record.team` beside its list action). */
export const linksRoom = (key: string): string => `${key}.links`;
export const recordsRoom = (key: string, table: string): string => `${key}.t-${table}`;
export const commentsRoom = (key: string): string => `${key}.comments`;
/** A made app's key (apps/builder/src/core/app/team.ts `newTeamKey`). */
export const isRecordsKey = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9]{2,16}$/.test(v);

export interface RecordAt { table: string; id: string }
const TABLE = /^[a-z][a-z0-9_]{0,39}$/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what it looks for
const ID = /^[^\s\u0000-\u001f\u007f]{1,150}$/;

/** What the key of every shared record starts with. */
export const RECORD = "record:";
/** The key Mini knows a shared record by, as one of the team's items; and what one names, or null for any other item. */
export const recordKeyOf = ({ table, id }: RecordAt): string => `${RECORD}${table}:${id}`;
export function recordOfKey(key: unknown): RecordAt | null {
  if (typeof key !== "string" || !key.startsWith("record:")) return null;
  const cut = key.indexOf(":", 7);
  return cut > 7 ? readAt(key.slice(7, cut), key.slice(cut + 1)) : null;
}
const readAt = (table: unknown, id: unknown): RecordAt | null => (typeof table === "string" && TABLE.test(table) && typeof id === "string" && ID.test(id) ? { table, id } : null);

/** The task on the Board that goes with a record. */
export interface RecordTask {
  task: string; title: string;
  /** The name of the column it is in. */
  column: string; done: boolean;
  /** Who has it, by name. */
  who?: string;
  /** Of a project's board: which one. */
  project?: string;
  /**
   * What the record's own status was when the two were last brought together. Where it says something else now, somebody has set it since;
   * where it says the same, only the rest of the record changed, and the task stays where the team put it.
   */
  says?: StatusValue;
}
/** What was asked and answered about a record: whether it is approved. */
export interface RecordApproval {
  state: "asked" | "approved" | "changes";
  /** Who asked, or who answered last. */
  by: string;
  /** Asked: who has not answered yet. Approved: everyone who said so. By name. */
  to?: string[];
  /** What they wrote with it. */
  note?: string;
}
export interface RecordLinks { task: RecordTask | null; approval: RecordApproval | null }
export const NO_LINKS: RecordLinks = { task: null, approval: null };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const line = (v: unknown, max = 120): string => oneLine(v, max);

export const taskEntry = (on: RecordAt): string => `task:${on.table}:${on.id}`;
export const approvalEntry = (on: RecordAt): string => `approval:${on.table}:${on.id}`;
/** Which record an entry is about, and what of it. Null for anything else in the room. */
export function linkEntryOf(id: string): (RecordAt & { what: "task" | "approval" }) | null {
  const m = /^(task|approval):([^:]+):(.+)$/s.exec(id), at = m && readAt(m[2], m[3]);
  return at && { ...at, what: m[1] as "task" | "approval" };
}

export function readRecordTask(v: unknown): RecordTask | null {
  if (!isObject(v) || v.v !== 1 || typeof v.task !== "string" || !/^[^\s:]{1,200}$/.test(v.task)) return null;
  const title = line(v.title), column = line(v.column, 60), who = line(v.who, 80);
  if (!title || !column) return null;
  return { task: v.task, title, column, done: v.done === true, ...(who ? { who } : {}), ...(typeof v.project === "string" && /^[^\s]{1,120}$/.test(v.project) ? { project: v.project } : {}), ...(typeof v.says === "boolean" || (typeof v.says === "string" && v.says.length <= 200) ? { says: v.says } : {}) };
}
export function readRecordApproval(v: unknown): RecordApproval | null {
  if (!isObject(v) || v.v !== 1 || (v.state !== "asked" && v.state !== "approved" && v.state !== "changes")) return null;
  const by = line(v.by, 80), note = line(v.note, 500), to = Array.isArray(v.to) ? v.to.map((n) => line(n, 80)).filter(Boolean).slice(0, 12) : [];
  return { state: v.state, by, ...(to.length ? { to } : {}), ...(note ? { note } : {}) };
}
/** What is written in the room. */
export const keptLink = <T extends RecordTask | RecordApproval>(link: T): T & { v: 1 } => ({ v: 1, ...link });

/** What Mini knows of one record, out of the room's entries. */
export function linksOf(get: (id: string) => unknown, on: RecordAt): RecordLinks {
  return { task: readRecordTask(get(taskEntry(on))), approval: readRecordApproval(get(approvalEntry(on))) };
}

// ---- a record's status and a column of the Board

/**
 * A field as the app declares it. `options`: what a choice can be, in order. `was`: earlier words of it, each with the word it is now.
 * `label`: what the person called it, where that is not its name.
 */
export interface StatusFieldFrom { name: string; type: string; options?: readonly string[]; was?: Readonly<Record<string, string>>; label?: string }
export type StatusField = { name: string; kind: "choice"; options: readonly string[]; was?: Readonly<Record<string, string>> } | { name: string; kind: "yesno" };
/** What a status field can hold. */
export type StatusValue = string | boolean;

const plain = (s: string): string => s.normalize("NFC").replace(/[\s_-]+/g, " ").trim().toLowerCase().replace(/i\u0307/g, "i");
const DONE = /^(?:all )?(?:done|complete|completed|finished|closed|resolved|solved|fixed|shipped|delivered|released|published|paid|returned|received|sorted|won|hired|taught|over)$/;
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
/** An option that answers a question put to somebody. */
const ANSWER = /^(?:approved|accepted|agreed|confirmed|signed off|granted|ok|okay|yes|no|offer|offered|declined|rejected|refused|denied|turned down|not approved|sent back|needs changes|changes needed|changes requested|cancelled|canceled|withdrawn)$/;
/** An option that says the work is finished. "Not done" is not one. */
export const saysDone = (option: string): boolean => {
  const said = plain(option);
  return DONE.test(said) || DONE_ELSEWHERE.test(said);
};
/** Whether a choice says so with this word. One that was called "Done" still does under the word a person gave it. */
export const doneIn = (f: Pick<StatusFieldFrom, "was"> | null | undefined, v: unknown): boolean =>
  typeof v === "string" && (saysDone(v) || Object.entries(f?.was ?? {}).some(([old, now]) => now === v && saysDone(old)));
/** The options of a choice that say so. */
export const doneOptions = (f: Pick<StatusFieldFrom, "options" | "was"> | undefined): string[] => (f?.options ?? []).filter((o) => doneIn(f, o));

/** A word that says nothing is left to do though nobody finished it, in the same languages. */
const DROPPED = new RegExp(
  `^(?:${[
    "cancell?ed|called off|archived|lost|rejected|declined|skipped|dropped|not needed|no longer needed",
    "storniert|abgesagt|abgebrochen|archiviert|verloren|abgelehnt|übersprungen|entfällt|entfallen",
    "(?:annulé|archivé|perdu|refusé|rejeté|abandonné)e?s?",
    "(?:cancelad|anulad|archivad|arquivad|perdid|rechazad|rejeitad|recusad|descartad)[oa]s?",
    "(?:annullat|archiviat|rifiutat|respint|scartat)[oaie]|pers[oaie]",
    "geannuleerd|gearchiveerd|afgewezen|vervallen|overgeslagen",
    "avbru[tl]en|avbokad|inställd|arkivera[dt]|förlorad|avvisad|annulleret|aflyst|afvist|avlyst|avvist|arkivert|tapt|tabt",
    "(?:anulowan|zarchiwizowan|odrzucon|stracon|pominięt)[eya]",
    "iptal|iptal edildi|arşivlendi|reddedildi|kaybedildi",
    "(?:отменен|отменён|отклонен|отклонён|потерян|пропущен)[оаы]?|в архиве",
    "dibatalkan|batal|diarsipkan|ditolak|dilewati",
    "(?:đã )?(?:hủy|huỷ|lưu trữ|từ chối|bỏ qua)",
    "रद्द|रद्द किया गया|अस्वीकृत",
    "ரத்து|ரத்து செய்யப்பட்டது|நிராகரிக்கப்பட்டது",
    "రద్దు|రద్దు చేయబడింది|తిరస్కరించబడింది",
    "ملغى|ملغي|ملغاة|تم الإلغاء|مؤرشفة?|مرفوضة?",
    "キャンセル|キャンセル済み|中止|却下|見送り",
    "취소|취소됨|거절|거절됨|보관됨",
    "已?(?:取消|拒绝|拒絕|归档|歸檔|作废|作廢)",
  ].join("|")})$`,
  "u",
);
export const saysDropped = (option: string): boolean => DROPPED.test(plain(option));

/**
 * The field of a table that says how far its work is, as a Board's columns do: a choice called status or stage with an option that
 * says it is finished, else any choice with one, else a yes or no called done. Null when a record has no such state.
 */
export function statusFieldOf(fields: readonly StatusFieldFrom[]): StatusField | null {
  const choices = fields.filter((f) => f.type === "choice" && (f.options?.length ?? 0) >= 2 && doneOptions(f).length > 0);
  const choice = choices.find((f) => STATUS.test(plain(f.name))) ?? choices[0];
  if (choice?.options) return { name: choice.name, kind: "choice", options: choice.options, ...(choice.was && Object.keys(choice.was).length ? { was: choice.was } : {}) };
  const yes = fields.find((f) => f.type === "yesno" && (saysDone(f.name) || saysDone(f.label ?? "")));
  return yes ? { name: yes.name, kind: "yesno" } : null;
}

const WHO = /^(?:owner|assignee|assigned|assigned to|who|person|responsible|in charge|taken by|handled by|lead|done by|with|verantwortlich|zuständig|bearbeiter(?:in)?|wer|responsable|qui|attribué à|assigné à|asignado a|encargad[oa]|quién|responsável|atribuído a|quem|responsabile|assegnato a|chi|verantwoordelijke?|toegewezen aan|wie|ansvarig|vem|odpowiedzialn[ya]|kto|sorumlu|ответственный|исполнитель|penanggung jawab|người phụ trách|担当者?|담당자?|负责人|負責人|المسؤول|जिम्मेदार|பொறுப்பாளர்|బాధ్యులు)$/;
/** A field of this name says whose work something is. */
export const saysWhose = (words: string): boolean => WHO.test(plain(words));
/** The field that says whose a record is: a text called "Owner", "Taken by" or the like, other than the one that names the record. */
export function whoFieldOf<F extends { name: string; type: string; words: string }>(fields: readonly F[], title: string): F | null {
  return fields.find((f) => f.type === "text" && f.name !== title && WHO.test(f.words.trim().toLowerCase())) ?? null;
}

export interface BoardColumns { columns: readonly { id: string; name: string }[]; /** The column where finished tasks are. */ done: string }

/** What the record would say for a task in this column. Null when its status has nothing for it. */
export function statusFor(field: StatusField, board: BoardColumns, column: string): StatusValue | null {
  if (field.kind === "yesno") return column === board.done;
  const at = board.columns.findIndex((c) => c.id === column), here = board.columns[at];
  if (!here) return null;
  const same = field.options.find((o) => plain(o) === plain(here.name));
  if (same !== undefined) return same;
  if (column === board.done) return doneOptions(field)[0] ?? null;
  if (at === 0) return field.options.find((o) => !doneIn(field, o)) ?? null;
  // An answer is somebody's to give: a task that is begun does not approve what it is about.
  const open = field.options.filter((o) => !doneIn(field, o) && !ANSWER.test(plain(o)));
  return open[1] ?? open[0] ?? null;
}
/** Which column a task is in for a record that says this. Null when the Board has none for it. */
export function columnFor(field: StatusField, board: BoardColumns, value: unknown): string | null {
  const open = board.columns.filter((c) => c.id !== board.done), done = board.columns.some((c) => c.id === board.done) ? board.done : null;
  if (field.kind === "yesno") return value === true ? done : (open[0]?.id ?? null);
  if (typeof value !== "string" || !field.options.includes(value)) return null;
  const same = board.columns.find((c) => plain(c.name) === plain(value));
  if (same) return same.id;
  if (doneIn(field, value)) return done;
  return (value === field.options.find((o) => !doneIn(field, o)) ? open[0] : (open[1] ?? open[0]))?.id ?? null;
}
/**
 * The record and the task already say the same, by either's own words. A team with three open options and two open columns would
 * otherwise see each side pull the other back and forth.
 */
export function agree(field: StatusField, board: BoardColumns, value: unknown, column: string): boolean {
  if (field.kind === "yesno") return (value === true) === (column === board.done);
  return value === statusFor(field, board, column) || columnFor(field, board, value) === column;
}

/** The option of a choice that says someone approved the record, or asked for changes, for a table that keeps that itself. */
const APPROVED = /^(?:approved|accepted|agreed|signed off|ok|okay|yes)$/;
const CHANGES = /^(?:needs changes|changes needed|changes requested|needs work|rework|sent back|to fix)$/;
export function approvalValue(fields: readonly StatusFieldFrom[], state: "approved" | "changes"): { field: string; value: string } | null {
  for (const f of fields) {
    if (f.type !== "choice" || !f.options?.some((o) => APPROVED.test(plain(o)))) continue;
    const value = f.options.find((o) => (state === "approved" ? APPROVED : CHANGES).test(plain(o)));
    return value === undefined ? null : { field: f.name, value };
  }
  return null;
}

/** The field that says which other record of its app a record belongs to: `one` is what that is called, "customer". None when it has two
 *  such links: only a person knows which. */
export function linkTo(t: { fields: readonly { name: string; type: string; to?: string }[] }, one: string): string | undefined {
  const all = t.fields.filter((f) => f.type === "link" && f.to === one);
  return all.length === 1 ? all[0]?.name : undefined;
}
