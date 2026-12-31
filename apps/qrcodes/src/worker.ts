import { encodeQr, qrSvg } from "@mini/kit/src/qr";
import { type Design, designOf, drawingOf, drawingSvg, readingOf, styledQr } from "./design";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { type LinkedItem, linkedItems, mineKey, whoAsksLinked } from "@mini/sdk/linked";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { CODES_MAX, type Code, codeOver, type CodeRow, contentOf, countText, type Fields, findByName, KIND_ICONS, KIND_WORDS, type Kind, kindOf, KINDS, newCode, newestFirst, problem, readCode, rowOf, search, SECURITIES } from "./core";

export interface Undo { action: string; input: Record<string, unknown>; title: string }
interface Which { id?: string; name?: string }
export type Actions = {
  "qrcodes.make.v1": { input: Fields & Which & { kind?: Kind; design?: Design }; output: { text: string; svg: string; name?: string; kind?: Kind; fields?: Fields; design?: Design; /** Why a phone may not read it, when that is so. */ warning?: string } };
  "qrcodes.save.v1": { input: Fields & { name?: string; kind?: Kind; design?: Design }; output: { code: CodeRow; undo: Undo | null; /** It was there, asked for again by an assistant, and nothing was added. */ already?: true } };
  "qrcodes.change.v1": { input: Fields & { id: string; name?: string; kind?: Kind; design?: Design }; output: { code: CodeRow; undo: Undo } };
  "qrcodes.list.v1": { input: { query?: string }; output: { summary: string; codes: CodeRow[] } };
  "qrcodes.delete.v1": { input: Which; output: { name: string; undo: Undo } };
  "qrcodes.restore.v1": { input: { id: string; /** Which change or delete to take back, from its undo; the last one when left out. */ change?: string }; output: { code: CodeRow } };
  "qrcodes.widget.saved.v1": { input: Record<string, never>; output: WidgetData };
  "qrcodes.linked.items.v1": { input: { keys?: string[]; query?: string; limit?: number }; output: { items: LinkedItem[] } };
  "qrcodes.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
};

const CODE = "code:", BIN = "bin:", APP = "dev.mini.qrcodes";
/** A deleted code, or a code as it was before a change, may hold a Wi-Fi password, so it does not wait long. */
const BIN_MS = 24 * 60 * 60 * 1000;
/** How many changes to one code can be taken back, the last one first. */
const KEPT_PER_CODE = 8;
const WIDGET_ROWS = 12, SCREEN_ROWS = 100;

/** The code as it was stored, with what cannot be read here. */
interface Binned { v: 1; at: number; code: unknown }

const entriesOf = async (ctx: WorkerCtx, prefix: string) => (await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: 2000 })).entries;
const readAll = async (ctx: WorkerCtx): Promise<Code[]> => (await entriesOf(ctx, CODE)).flatMap((e) => readCode(e.value) ?? []).sort(newestFirst);
const storedAt = async (ctx: WorkerCtx, key: string) => (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value;
/** Asked by an assistant. The same asked for twice is there once then; a person who saves it twice gets two. */
const assists = (ctx: WorkerCtx): boolean => !!ctx.task || ctx.actor?.kind === "agent" || ctx.actor?.kind === "external";
const plain = (c: Code): string => JSON.stringify([c.name, c.kind, Object.entries(c.fields).filter(([, v]) => v !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)), c.design ?? null]);
const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

async function saved(ctx: WorkerCtx, input: Which | undefined): Promise<Code> {
  if (typeof input?.id !== "string" || !input.id) return findByName(await readAll(ctx), input?.name);
  const code = readCode(await storedAt(ctx, CODE + input.id));
  if (!code) throw problem("That code is not saved any more.", "not_found");
  return code;
}

/** What came in, checked: a wrong kind or a number where words belong gets a sentence, never a broken code. */
function given(input: (Fields & { kind?: unknown }) | undefined): { kind: Kind; fields: Fields } {
  const kind = input?.kind === undefined ? "text" : kindOf(input.kind);
  if (!kind) throw problem(`Choose one of these kinds: ${KINDS.join(", ")}.`);
  if (input?.security !== undefined && !SECURITIES.includes(input.security)) throw problem("Choose wpa, wep or none as the Wi-Fi security.");
  if (input?.allDay !== undefined && typeof input.allDay !== "boolean") throw problem("Say allDay as true or false.");
  if (input?.hidden !== undefined && typeof input.hidden !== "boolean") throw problem("Say hidden as true or false.");
  if (kind === "event" && input?.allDay && (input.starts || input.ends)) throw problem("An event that takes all day has no start or end time. Leave out starts and ends, or allDay.");
  return { kind, fields: input ?? {} };
}

/** One that does not say when it was deleted may be of today: it stays. */
async function sweep(ctx: WorkerCtx): Promise<void> {
  const keys = (await entriesOf(ctx, BIN)).filter((e) => Date.now() - ((e.value as Partial<Binned> | null)?.at ?? Date.now()) >= BIN_MS).map((e) => e.key);
  if (keys.length) await ctx.cap("storage.kv", "deleteMany", { keys: keys.slice(0, 400) });
}

/** What is kept of a code, the oldest first: `bin:<id>:<n>`, or `bin:<id>` from an older version. */
const keptOf = async (ctx: WorkerCtx, id: string) => (await entriesOf(ctx, BIN + id)).filter((e) => e.key === BIN + id || e.key.startsWith(`${BIN}${id}:`)).sort((a, b) => (a.key < b.key ? -1 : 1));
/** Keeps a code as it was: what to write, what to let go of, and the name its undo gives. */
async function keep(ctx: WorkerCtx, id: string, code: unknown): Promise<{ change: string; entry: Record<string, Binned>; past: string[] }> {
  const kept = await keptOf(ctx, id), n = 1 + (Number(kept.at(-1)?.key.split(":")[2]?.slice(0, 6)) || 0);
  // The random end: a number is used again after an undo, and an undo that was used must not fit the next change.
  const change = `${String(n).padStart(6, "0")}${Math.random().toString(36).slice(2, 6)}`;
  return { change, entry: { [`${BIN}${id}:${change}`]: { v: 1, at: Date.now(), code } }, past: kept.slice(0, Math.max(0, kept.length + 1 - KEPT_PER_CODE)).map((e) => e.key) };
}

/** Writes everything in one step, and only while the record at `from` still is what was read, so no code is ever lost halfway. */
async function swap(ctx: WorkerCtx, from: string, was: unknown, entries: Record<string, unknown>, deleteKeys: string[] = []): Promise<void> {
  const { swapped } = await ctx.cap<{ swapped: boolean }>("storage.kv", "compareExchangeMany", { checks: { [from]: { present: true, value: was } }, entries, deleteKeys });
  if (!swapped) throw problem("This was changed somewhere else just now. Try again.", "conflict");
}

export default defineWorker<Actions>({
  async "qrcodes.make.v1"(input, ctx) {
    const old = input?.id || (input?.name && input.kind === undefined) ? await saved(ctx, input) : null;
    const { kind, fields } = old ?? given(input);
    const text = contentOf(kind, fields), title = old ? `QR code: ${old.name}` : "QR code";
    // A saved code can be drawn in another look too, to try one.
    const design = input?.design === undefined ? old?.design : designOf(input.design), reading = readingOf(design);
    const svg = design ? drawingSvg(drawingOf(styledQr(text, design), design), title) : qrSvg(encodeQr(text), { title });
    return { text, svg, ...(old ? { name: old.name, kind, fields } : {}), ...(design ? { design } : {}), ...(reading.state === "good" ? {} : { warning: reading.says }) };
  },

  async "qrcodes.save.v1"(input, ctx) {
    const { kind, fields } = given(input), code = newCode(newId(), input?.name, kind, fields, Date.now(), input?.design);
    const there = assists(ctx) ? (await readAll(ctx)).find((c) => plain(c) === plain(code)) : undefined;
    if (there) return { code: rowOf(there), already: true, undo: null };
    if ((await entriesOf(ctx, CODE)).length >= CODES_MAX) throw problem(`There is room for ${CODES_MAX} saved codes. Delete one you no longer need.`, "conflict");
    await ctx.cap("storage.kv", "set", { key: CODE + code.id, value: code });
    return { code: rowOf(code), undo: { action: "qrcodes.delete.v1", input: { id: code.id }, title: `Delete “${code.name}”` } };
  },

  /** Only what is given changes; of another kind, only what is given is in it. The code as it was goes where deleted ones go, so an undo carries no password. */
  async "qrcodes.change.v1"(input, ctx) {
    const id = String(input?.id ?? ""), value = id ? await storedAt(ctx, CODE + id) : null, old = readCode(value);
    if (!old) throw problem("That code is not saved any more.", "not_found");
    const { design: _look, ...rest } = input, { kind, fields } = given({ ...rest, kind: input.kind ?? old.kind });
    // A time for what took all day makes it an event with times.
    const timed = fields.starts && fields.allDay === undefined ? { allDay: false } : {};
    const code = newCode(id, input.name ?? old.name, kind, kind === old.kind ? { ...old.fields, ...fields, ...timed } : fields, old.made, input.design ?? old.design);
    await sweep(ctx);
    const { change, entry, past } = await keep(ctx, id, value);
    await swap(ctx, CODE + id, value, { [CODE + id]: codeOver(value, old, code), ...entry }, past);
    return { code: rowOf(code), undo: { action: "qrcodes.restore.v1", input: { id, change }, title: `Put “${old.name}” back as it was` } };
  },

  async "qrcodes.list.v1"(input, ctx) {
    await sweep(ctx);
    const rows = (await readAll(ctx)).map(rowOf);
    return { summary: countText(rows.length), codes: search(rows, typeof input?.query === "string" ? input.query : "") };
  },

  async "qrcodes.delete.v1"(input, ctx) {
    const { id } = await saved(ctx, input), value = await storedAt(ctx, CODE + id), code = readCode(value);
    if (!code) throw problem("That code is not saved any more.", "not_found");
    await sweep(ctx);
    const { change, entry, past } = await keep(ctx, id, value);
    await swap(ctx, CODE + id, value, entry, [CODE + id, ...past]);
    return { name: code.name, undo: { action: "qrcodes.restore.v1", input: { id, change }, title: `Bring back “${code.name}”` } };
  },

  /** Only the last change goes back, so none that came after it is lost; then the one before it is the last. */
  async "qrcodes.restore.v1"(input, ctx) {
    const id = String(input?.id ?? ""), kept = id ? await keptOf(ctx, id) : [], last = kept.at(-1), at = input?.change === undefined ? last : kept.find((e) => e.key === `${BIN}${id}:${input.change}`);
    const was = (at?.value as Partial<Binned> | undefined)?.code, code = readCode(was);
    if (!at || !code) throw problem("That was deleted for good, or is already back.", "not_found");
    if (at !== last) throw problem("This code was changed again since. Take that back first.", "conflict");
    await swap(ctx, at.key, at.value, { [CODE + id]: was }, [at.key]);
    return { code: rowOf(code) };
  },

  async "qrcodes.widget.saved.v1"(_input, ctx) {
    const rows = (await readAll(ctx)).map(rowOf);
    if (!rows.length) return { kind: "empty", title: "QR codes", empty: { text: "No saved codes yet. Open QR codes to make one." }, glance: { icon: "qr", text: "No saved codes" } };
    return {
      kind: "list", title: "QR codes", subtitle: rows.length === 1 ? "saved code" : "saved codes", glance: { icon: "qr", text: countText(rows.length) },
      items: rows.slice(0, WIDGET_ROWS).map((r) => ({ id: r.id, title: r.name, subtitle: r.detail, icon: KIND_ICONS[r.kind], open: { app: APP, view: "main", params: { code: r.id } } })),
    };
  },

  // Its name and what kind of code it is, never what is in it: that may be a Wi-Fi name, a number or an address.
  async "qrcodes.linked.items.v1"(input, ctx) {
    whoAsksLinked(ctx.actor, ctx.task);
    return linkedItems(input, (await readAll(ctx)).map((c) => ({ key: mineKey(c.id), title: c.name, kind: "QR code", detail: KIND_WORDS[c.kind] })));
  },
  async "qrcodes.launcher.find.v1"(input, ctx) {
    const rows = (await readAll(ctx)).map(rowOf);
    return {
      screen: "list", search: "app", placeholder: "Name of a saved code",
      items: search(rows, typeof input?.query === "string" ? input.query : "").slice(0, SCREEN_ROWS).map((r) => ({
        id: r.id, title: r.name, subtitle: r.detail, icon: KIND_ICONS[r.kind], keywords: [KIND_WORDS[r.kind]],
        actions: [{ title: "Show the code", icon: "qr", do: "open", view: "main", params: { code: r.id } }],
      })),
      empty: rows.length ? { title: "Nothing fits", text: "Try part of the name." } : { title: "No saved codes yet", text: "Make one with “Make a QR code”, then save it." },
    };
  },
});
