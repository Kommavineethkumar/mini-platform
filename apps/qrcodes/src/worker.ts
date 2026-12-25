import { encodeQr, qrSvg } from "@mini/kit/src/qr";
import type { LauncherAnswer, WidgetData } from "@mini/types";
import { defineWorker, type WorkerCtx } from "@mini/sdk/worker";
import { CODES_MAX, type Code, type CodeRow, contentOf, countText, type Fields, findByName, KIND_ICONS, KIND_WORDS, type Kind, kindOf, KINDS, newCode, newestFirst, problem, readCode, rowOf, search, SECURITIES } from "./core";

export interface Undo { action: string; input: Record<string, unknown>; title: string }
interface Which { id?: string; name?: string }
export type Actions = {
  "qrcodes.make.v1": { input: Fields & Which & { kind?: Kind }; output: { text: string; svg: string; name?: string; kind?: Kind; fields?: Fields } };
  "qrcodes.save.v1": { input: Fields & { name?: string; kind?: Kind }; output: { code: CodeRow; undo: Undo } };
  "qrcodes.change.v1": { input: Fields & { id: string; name?: string; kind?: Kind }; output: { code: CodeRow; undo: Undo } };
  "qrcodes.list.v1": { input: { query?: string }; output: { summary: string; codes: CodeRow[] } };
  "qrcodes.delete.v1": { input: Which; output: { name: string; undo: Undo } };
  "qrcodes.restore.v1": { input: { id: string }; output: { code: CodeRow } };
  "qrcodes.widget.saved.v1": { input: Record<string, never>; output: WidgetData };
  "qrcodes.launcher.find.v1": { input: { query?: string }; output: LauncherAnswer };
};

const CODE = "code:", BIN = "bin:", APP = "dev.mini.qrcodes";
/** A deleted code, or a code as it was before a change, may hold a Wi-Fi password, so it does not wait long. */
const BIN_MS = 24 * 60 * 60 * 1000;
const WIDGET_ROWS = 12, SCREEN_ROWS = 100;

interface Binned { v: 1; at: number; code: Code }

const entriesOf = async (ctx: WorkerCtx, prefix: string) => (await ctx.cap<{ entries: { key: string; value: unknown }[] }>("storage.kv", "getPrefix", { prefix, limit: 2000 })).entries;
const readAll = async (ctx: WorkerCtx): Promise<Code[]> => (await entriesOf(ctx, CODE)).flatMap((e) => readCode(e.value) ?? []).sort(newestFirst);
const storedAt = async (ctx: WorkerCtx, key: string) => (await ctx.cap<{ value: unknown }>("storage.kv", "get", { key })).value;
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
  return { kind, fields: input ?? {} };
}

/** One that does not say when it was deleted may be of today: it stays. */
async function sweep(ctx: WorkerCtx): Promise<void> {
  const keys = (await entriesOf(ctx, BIN)).filter((e) => Date.now() - ((e.value as Partial<Binned> | null)?.at ?? Date.now()) >= BIN_MS).map((e) => e.key);
  if (keys.length) await ctx.cap("storage.kv", "deleteMany", { keys: keys.slice(0, 400) });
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
    const text = contentOf(kind, fields);
    return { text, svg: qrSvg(encodeQr(text), { title: old ? `QR code: ${old.name}` : "QR code" }), ...(old ? { name: old.name, kind, fields } : {}) };
  },

  async "qrcodes.save.v1"(input, ctx) {
    const { kind, fields } = given(input), code = newCode(newId(), input?.name, kind, fields, Date.now());
    if ((await entriesOf(ctx, CODE)).length >= CODES_MAX) throw problem(`There is room for ${CODES_MAX} saved codes. Delete one you no longer need.`, "limit");
    await ctx.cap("storage.kv", "set", { key: CODE + code.id, value: code });
    return { code: rowOf(code), undo: { action: "qrcodes.delete.v1", input: { id: code.id }, title: `Delete “${code.name}”` } };
  },

  /** Only what is given changes; of another kind, only what is given is in it. The code as it was goes where deleted ones go, so an undo carries no password. */
  async "qrcodes.change.v1"(input, ctx) {
    const id = String(input?.id ?? ""), value = id ? await storedAt(ctx, CODE + id) : null, old = readCode(value);
    if (!old) throw problem("That code is not saved any more.", "not_found");
    const { kind, fields } = given({ ...input, kind: input.kind ?? old.kind });
    const code = newCode(id, input.name ?? old.name, kind, kind === old.kind ? { ...old.fields, ...fields } : fields, old.made);
    await sweep(ctx);
    await swap(ctx, CODE + id, value, { [CODE + id]: code, [BIN + id]: { v: 1, at: Date.now(), code: old } satisfies Binned });
    return { code: rowOf(code), undo: { action: "qrcodes.restore.v1", input: { id }, title: `Put “${old.name}” back as it was` } };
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
    await swap(ctx, CODE + id, value, { [BIN + id]: { v: 1, at: Date.now(), code } satisfies Binned }, [CODE + id]);
    return { name: code.name, undo: { action: "qrcodes.restore.v1", input: { id }, title: `Bring back “${code.name}”` } };
  },

  async "qrcodes.restore.v1"(input, ctx) {
    const id = String(input?.id ?? ""), value = await storedAt(ctx, BIN + id), code = readCode((value as Partial<Binned> | null)?.code);
    if (!code) throw problem("That was deleted for good, or is already back.", "not_found");
    await swap(ctx, BIN + id, value, { [CODE + id]: code }, [BIN + id]);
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
