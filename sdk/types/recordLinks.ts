// What Mini's own apps know of a record of an app made in Builder (docs/design/made-app-links.md): the task on the Board that was made
// of it, and what a teammate answered when asked for approval. Kept in one room beside the app's shared tables, `<key>.links`, so
// everyone who sees the records sees the same. Mini's window writes it (ui/shell/src/state/recordLinks.ts), the app's page reads it.
// Anyone who may change the records can write it, so whoever reads an entry checks it as someone else's word.
//
// Also here: how a record's own status and a column of the Board say the same thing, for the app, the Board and Mini alike. Pure.
import { oneLine } from "./oneLine";
import { STEP_KEY } from "./recordSteps";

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
/** Somebody who was asked for approval, and what they said. None of what follows the name: they have not answered. */
export interface AskedPerson {
  id: string; name: string;
  said?: "good" | "changes";
  /** What they wrote when they asked for changes. */
  note?: string;
  /** The agent that answered for them. */
  via?: string;
  at?: number;
  /** What the record said when they approved it (`markOf`). */
  mark?: string;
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
  /** Everyone who was asked, in that order. Missing where an older Mini wrote it. */
  people?: AskedPerson[];
  /** Who asked, by id, and the message they asked it with. */
  from?: string;
  ask?: string;
  /** One of them saying yes is enough. */
  any?: true;
  /** The fields that say how far the record is: a change to those is none to what was approved. */
  but?: string[];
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
  const people = Array.isArray(v.people) ? v.people.slice(0, ASKED_MAX).flatMap((p) => readAsked(p) ?? []) : [], but = Array.isArray(v.but) ? v.but.filter((f): f is string => typeof f === "string" && /^[A-Za-z_][\w-]{0,59}$/.test(f)).slice(0, 4) : [];
  return {
    state: v.state, by, ...(to.length ? { to } : {}), ...(note ? { note } : {}), ...(people.length ? { people } : {}), ...(isWord(v.from) ? { from: v.from } : {}), ...(isWord(v.ask) ? { ask: v.ask } : {}),
    ...(v.any === true ? { any: true as const } : {}), ...(but.length ? { but } : {}),
  };
}
const ASKED_MAX = 12;
const isWord = (v: unknown): v is string => typeof v === "string" && /^[^\s:]{1,200}$/.test(v);
function readAsked(v: unknown): AskedPerson | null {
  if (!isObject(v) || !isWord(v.id)) return null;
  const said = v.said === "good" || v.said === "changes" ? v.said : undefined, name = line(v.name, 80) || "A teammate", note = said && line(v.note, 500), via = said && line(v.via, 60);
  return {
    id: v.id, name, ...(said ? { said } : {}), ...(note ? { note } : {}), ...(via ? { via } : {}), ...(said && typeof v.at === "number" && Number.isSafeInteger(v.at) && v.at > 0 ? { at: v.at } : {}),
    ...(said === "good" && typeof v.mark === "string" && /^[a-z0-9]{1,20}$/.test(v.mark) ? { mark: v.mark } : {}),
  };
}

// ---- changed since somebody approved it

/** What says who added a record and when, and nothing of what stands in it. */
const NOT_SAID = new Set(["id", "createdAt", "updatedAt", "addedBy", "addedById", "mine"]);
const empty = (v: unknown): boolean => v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && !v.length);
const spelled = (v: unknown): string => (Array.isArray(v) ? `[${v.map(spelled).join()}]` : isObject(v) ? `{${Object.keys(v).sort().filter((k) => !empty(v[k])).map((k) => `${JSON.stringify(k)}:${spelled(v[k])}`).join()}}` : JSON.stringify(v) ?? "null");
/** A few letters that are the same for two records that say the same, but for these fields. A field that was never filled in says nothing, nor does a step that was ticked. */
export function markOf(value: Record<string, unknown>, but: readonly string[] = []): string {
  const text = spelled(Object.fromEntries(Object.entries(value).filter(([k]) => !NOT_SAID.has(k) && !k.startsWith(STEP_KEY) && !but.includes(k))));
  let a = 0x811c9dc5, b = 0x1000193;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15); }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
/** The mark of an approval of which it is not known what the record said then: it was changed before that was written down. */
export const MOVED_ON = "moved";
/** Who approved the record as it was, and not as it is now. */
export const changedSince = (a: RecordApproval, value: Record<string, unknown>): AskedPerson[] => {
  const now = markOf(value, a.but);
  return (a.people ?? []).filter((p) => p.said === "good" && p.mark !== undefined && p.mark !== now);
};
/** What is written in the room. */
export const keptLink = <T extends RecordTask | RecordApproval>(link: T): T & { v: 1 } => ({ v: 1, ...link });

/**
 * What was asked about records that are one now (sdk/js/src/joinedRecords.ts), read as one. An ask that is still open comes first, then
 * one that wants changes, so nobody who was asked is forgotten; of two, the one that waits for `me`, then the one they asked.
 */
export function asOne(all: readonly RecordApproval[], me?: string): RecordApproval | null {
  const nth = (a: RecordApproval) => ["asked", "changes", "approved"].indexOf(a.state) * 4 - (a.people?.some((p) => p.id === me && !p.said) ? 2 : 0) - (me && a.from === me ? 1 : 0);
  const of = all.filter((a, i) => !a.ask || all.findIndex((x) => x.ask === a.ask) === i).sort((a, b) => nth(a) - nth(b)), first = of[0];
  if (!first || of.length < 2) return first ?? null;
  const same = of.filter((a) => a.state === first.state), to = [...new Set(same.flatMap((a) => a.to ?? []))], people = new Map<string, AskedPerson>();
  // Somebody asked twice still has to answer the one that is open. In one that is settled nobody is waited for.
  for (const a of of) for (const p of a.people ?? []) {
    const had = people.get(p.id);
    if (p.said ? !had || (had.said && (p.at ?? 0) > (had.at ?? 0)) : a.state === "asked") people.set(p.id, p);
  }
  const { any, to: _to, people: _people, ...rest } = first;
  return { ...rest, ...(to.length ? { to } : {}), ...(people.size ? { people: [...people.values()] } : {}), ...(any && same.length < 2 ? { any } : {}) };
}

/** What Mini knows of one record, out of the room's entries. `was`: the records it was joined from, whose asks go with it, and whose task where it has none. */
export function linksOf(get: (id: string) => unknown, on: RecordAt, was: readonly string[] = [], me?: string): RecordLinks {
  const task = [on.id, ...was].reduce<RecordTask | null>((had, id) => had ?? readRecordTask(get(taskEntry({ table: on.table, id }))), null);
  return { task, approval: asOne([on.id, ...was].flatMap((id) => readRecordApproval(get(approvalEntry({ table: on.table, id }))) ?? []), me) };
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
const DONE = /^(?:all )?(?:done|complete|completed|finished|closed|resolved|solved|fixed|shipped|delivered|released|published|paid|bought|returned|received|sorted|won|hired|taught|renewed|over)$/;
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

/** The option of a choice that says someone approved the record, asked for changes or has still to say, for a table that keeps that itself. */
const APPROVED = new RegExp(`^(?:${[
  "approved|accepted|agreed|signed off|ok|okay|yes",
  "genehmigt|freigegeben|akzeptiert|angenommen|approuvée?|validée?|acceptée?|aprobad[oa]|aceptad[oa]|aprovad[oa]|aceit[oa]|approvat[oa]|accettat[oa]|goedgekeurd|akkoord|geaccepteerd",
  "godkän[dt]|godkendt|godkjent|accepterad|zatwierdzon[eya]|zaakceptowan[eya]|onaylandı|kabul edildi|(?:одобрен|утвержден|утверждён|согласован|принят)[оаы]?|disetujui|đã (?:duyệt|phê duyệt)|được duyệt",
  "स्वीकृत|मंज़ूर|मंजूर|அங்கீகரிக்கப்பட்டது|ఆమోదించబడింది|معتمدة?|تمت الموافقة|承認済み?|承認|승인|승인됨|승인 완료|已?(?:批准|核准)|审批通过|已通过",
].join("|")})$`, "u");
const CHANGES = new RegExp(`^(?:${[
  "needs changes|changes needed|changes requested|needs work|rework|sent back|to fix",
  "änderungen (?:nötig|erforderlich|gewünscht)|überarbeiten|zu überarbeiten|zurückgegeben|à (?:modifier|corriger|revoir)|modifications demandées|requiere cambios|necesita cambios|cambios solicitados|por corregir|precisa de (?:alterações|ajustes)|alterações solicitadas|devolvid[oa]",
  "da (?:modificare|correggere|rivedere)|modifiche richieste|aanpassen|aanpassing nodig|wijzigingen nodig|behöver ändras|ändringar krävs|skal rettes|må endres|do poprawy|düzeltilecek|düzeltme gerekli|на доработку|на доработке|нужны правки|perlu (?:revisi|perubahan|diperbaiki)|cần (?:sửa|chỉnh sửa)",
  "बदलाव चाहिए|सुधार चाहिए|மாற்றங்கள் தேவை|మార్పులు అవసరం|يحتاج إلى تعديل|تحتاج إلى تعديل|要修正|修正依頼|差し戻し|差戻し|수정 필요|수정 요청|需要?修改|待修改|已?退回",
].join("|")})$`, "u");
const WAITS = new RegExp(`^(?:${[
  "(?:waiting|awaiting|waits|pending|needs|to|for|in|under)?(?: for)? ?(?:approval|review|approve)|pending|requested|submitted|asked",
  "wartet auf (?:freigabe|genehmigung)|zur (?:freigabe|genehmigung|prüfung)|in prüfung|beantragt|eingereicht|en attente(?: d['’](?:approbation|accord)| de validation)?|à (?:valider|approuver)|demandée?|pendiente(?: de (?:aprobación|aprobar))?|por aprobar|en revisión|solicitad[oa]",
  "pendente|aguardando aprovação|em (?:análise|aprovação)|in attesa(?: di approvazione)?|da approvare|richiest[oa]|wacht op (?:goedkeuring|akkoord)|ter goedkeuring|aangevraagd|väntar på godkännande|afventer godkendelse|venter på godkjenning|oczekuje(?: na (?:zatwierdzenie|akceptację))?|do (?:zatwierdzenia|akceptacji)",
  "onay bekliyor|onayda|на (?:согласовании|утверждении|одобрении)|ожидает (?:одобрения|согласования|утверждения)|menunggu persetujuan|chờ (?:duyệt|phê duyệt)|स्वीकृति लंबित|लंबित|ஒப்புதலுக்கு காத்திருக்கிறது|ఆమోదం కోసం వేచి ఉంది|بانتظار الموافقة|في انتظار الموافقة",
  "承認待ち|申請中|審査中|승인 대기(?:중| 중)?|승인 요청|待(?:批准|审批|審批|审核|審核)|审批中|審批中",
].join("|")})$`, "u");
/** Whether an option says so, or did under the word it had before a person gave it another. */
const saysSo = (f: Pick<StatusFieldFrom, "was"> | null | undefined, what: RegExp, o: unknown): boolean =>
  typeof o === "string" && (what.test(plain(o)) || Object.entries(f?.was ?? {}).some(([old, now]) => now === o && what.test(plain(old))));
/** The field of a table that says whether somebody approved the record. */
export const approvalFieldOf = (fields: readonly StatusFieldFrom[]): (StatusFieldFrom & { options: readonly string[] }) | null => {
  const f = fields.find((x) => x.type === "choice" && x.options?.some((o) => saysSo(x, APPROVED, o)));
  return f?.options ? { ...f, options: f.options } : null;
};
/**
 * What that field says from now on, or null where it stays. `now`: what it says. Asked again it no longer says what was answered
 * before: it waits, where it has an option for that, else it goes back to its first one.
 */
export function approvalValue(fields: readonly StatusFieldFrom[], state: RecordApproval["state"], now?: unknown): { field: string; value: string } | null {
  const f = approvalFieldOf(fields), is = (what: RegExp) => f?.options.find((o) => saysSo(f, what, o)), said = (o: unknown) => saysSo(f, APPROVED, o) || saysSo(f, CHANGES, o);
  const value = state === "approved" ? is(APPROVED) : state === "changes" ? is(CHANGES) : is(WAITS) ?? (said(now) ? f?.options.find((o) => !said(o)) : undefined);
  return f && value !== undefined && value !== now ? { field: f.name, value } : null;
}

/** The field that says which other record of its app a record belongs to: `one` is what that is called, "customer". None when it has two
 *  such links: only a person knows which. */
export function linkTo(t: { fields: readonly { name: string; type: string; to?: string }[] }, one: string): string | undefined {
  const all = t.fields.filter((f) => f.type === "link" && f.to === one);
  return all.length === 1 ? all[0]?.name : undefined;
}
