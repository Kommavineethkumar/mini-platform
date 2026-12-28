// The files of an app's shared records (docs/design/builder-team-data.md, "Files"): a photo or a document that a record names.
//
// A record holds a short note of its file. The file goes to the workspace beside the records, in a room of its own,
// `<key>.f-<id>`, in pieces; `<key>.files` lists what was sent, so that everything can be found again when it has to go. The
// record is never kept waiting for its file: that goes in the background, and again later when the connection was lost. A teammate's
// device reads a file when the app shows it, and keeps the ones used last for when it is offline.
//
// Nothing goes along that nobody chose to share: only a file put on a shared record from this version on, or one that was in the
// records when they were shared. One that was added earlier stays where it is until its owner says so (`held`, `shareHeld`).
import { MiniApiError } from "./errors";
import { isRecord } from "./protocol";
import type { Kv } from "./caps";
import type { RecordValue } from "./teamRecords";

/** What a record holds of its file. */
export interface FileNote { id: string; name: string; type: string; size: number }
/** Where this device keeps the files of the records itself. An address is a `data:` one. */
export interface OwnFiles {
  ids(): Promise<string[]>;
  /** Null when it is not here. */
  read(id: string): Promise<string | null>;
  write(id: string, address: string): Promise<void>;
}
export interface TeamFilesOptions { /** The fields of each table that hold a file. */ fields: Readonly<Record<string, readonly string[]>>; own: OwnFiles }

export interface TeamFiles {
  /** The file as an address. A new one that is still on its way is waited for a while. Rejects in words for the person. */
  url(note: unknown): Promise<string>;
  /** Files of the shared records that only this device has, and nobody said to share. */
  held(): number;
  shareHeld(): Promise<void>;
  /** They stay here, and are not offered again. */
  keepHeld(): Promise<void>;
  /** Files that have been on their way for more than a moment. */
  going(): number;
}

/** What `openTeamRecords` gives and what it calls in turn. */
export interface TeamFilesWork extends TeamFiles {
  /** A record is about to go: the files it did not name before go after it. */
  wrote(table: string, value: RecordValue, base?: RecordValue): void;
  /** The records, the connection or what this person may do changed. */
  look(): void;
  /** Something was written in a room of this app. */
  heard(room: string): void;
  /** Copies the files of these records to where this device keeps its own. Rejects when one that is there could not be fetched. */
  keep(values: readonly { table: string; value: RecordValue }[]): Promise<void>;
  /** Deletes all that was sent. */
  erase(): Promise<void>;
  /** The records were deleted at `at`, the Portal's time: what was sent by then goes too. An earlier Mini deletes the records alone. */
  swept(at: number): Promise<void>;
  /** Takes the copies of teammates' files off this device. */
  forget(): Promise<void>;
  /** Another workspace, or the shared records closed. */
  reset(): void;
  close(): void;
}

export interface TeamFilesDeps extends TeamFilesOptions {
  key: string;
  kv: Kv;
  workspace(): string;
  /** Where this device remembers the app in this workspace; null in a personal one. */
  memory(): string | null;
  request<R>(method: string, path: string, body?: unknown): Promise<R>;
  path(room: string, action?: string): string;
  /** The shared records as they are now; null until they are all here. `sent`: the Portal has it. */
  rows(): { table: string; id: string; value: RecordValue; at: number; sent: boolean }[] | null;
  /** A change can go out now and this person may add records. */
  open(): boolean;
  /** This person may change what others put there. */
  edits(): boolean;
  offline(): boolean;
  /** What the line above the app says is different. */
  changed(): void;
  /** Files of this table arrived: what shows them draws again. */
  arrived(table: string): void;
  say(message: string): void;
}

/** One entry of a room takes 64 KB, one request 50 of them (crates/mini-portal/src/service/collab.rs); fewer go at once, so a slow line gets on. */
const PIECE = 60_000, AT_ONCE = 12;
/** The most a file may be here: a room holds 4 MB. */
const MOST = 2_900_000;
/** Copies of teammates' files on this device. */
const COPIES = 60, COPY_CHARS = 32_000_000, KV_PIECE = 900_000;
/** How long a file that a record just named is waited for. */
const WAIT_MS = 60_000, FRESH_MS = 10 * 60_000;
const RETRY_MS = 30_000, SLOW_MS = 4_000, READS = 4, SETTLE_MS = 700, RECORD_MS = 2_000;
/** A file no record names goes after this long: Undo and Put it back find it for a week. */
const SPARE_MS = 8 * 24 * 60 * 60_000, TIDY_MS = 20 * 60 * 60_000;
const ID_RE = /^[a-z0-9]{8,40}$/, TYPE_RE = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/;

const NOT_HERE_YET = "This file has not reached the team yet. It comes when the person who added it has the app open.";
const NOT_OFFLINE = "You are offline, and this file is not on this computer yet.";
const NO_ROOM = "There is no more room for shared files in this app. Remove records with files nobody needs.";

type Said = "go" | "sent" | "own";
interface Kept { said: Record<string, Said>; /** When the files nobody names were last looked for here. */ tidied?: number; /** The deleting that this device saw to the files of (`swept`). */ swept?: number }
interface Listed { t: string; size: number; /** No record named it any more at this time. */ gone?: number }

export function readFileNote(x: unknown): FileNote | null {
  if (!isRecord(x) || typeof x.id !== "string" || !ID_RE.test(x.id) || typeof x.name !== "string" || typeof x.size !== "number") return null;
  const type = typeof x.type === "string" && TYPE_RE.test(x.type) ? x.type : "application/octet-stream";
  return { id: x.id, name: x.name, type, size: x.size };
}

const piecesOf = (text: string, size: number): string[] => Array.from({ length: Math.max(1, Math.ceil(text.length / size)) }, (_, i) => text.slice(i * size, (i + 1) * size));
const session = () => `file_${Math.random().toString(36).slice(2)}`;

export function teamFiles(d: TeamFilesDeps): TeamFilesWork {
  const LIST = `${d.key}.files`, roomOf = (id: string) => `${d.key}.f-${id}`;
  const tables = Object.keys(d.fields).filter((t) => d.fields[t]?.length);
  let closed = false, turn = 0;
  let kept: Kept | null = null, reading: Promise<Kept> | null = null;
  /** This device's own files that the shared records name, and nobody said a word about. */
  let heldIds: string[] = [];
  const since = new Map<string, number>();

  // ---- what this device knows

  const place = (what: string) => { const at = d.memory(); return at === null ? null : `${at}/${what}`; };
  async function recall(): Promise<Kept> {
    if (kept) return kept;
    const now = turn;
    reading ??= (async () => {
      const k = place("files"), saved = k ? await d.kv.get(k, d.workspace()).catch(() => null) : null;
      const said: Record<string, Said> = {};
      if (isRecord(saved) && isRecord(saved.said)) for (const [id, v] of Object.entries(saved.said)) if (ID_RE.test(id) && (v === "go" || v === "sent" || v === "own")) said[id] = v;
      return { said, ...(isRecord(saved) && typeof saved.tidied === "number" ? { tidied: saved.tidied } : {}), ...(isRecord(saved) && typeof saved.swept === "number" ? { swept: saved.swept } : {}) };
    })();
    const read = await reading;
    if (now === turn) { kept ??= read; reading = null; }
    return kept ?? read;
  }
  let writing: Promise<unknown> = Promise.resolve();
  /** One after another, so an older write never ends up last. When it cannot be kept, a file is offered again instead of lost. */
  const remember = () => (writing = writing.then(async () => { const k = place("files"); if (k && kept) await d.kv.set(k, kept, d.workspace()); }).catch(() => {}));
  const say = async (ids: readonly string[], what: Said | null) => {
    const k = await recall();
    for (const id of ids) { if (what) k.said[id] = what; else delete k.said[id]; }
    await remember();
  };

  const notes = (table: string, value: RecordValue): FileNote[] => (d.fields[table] ?? []).flatMap((f) => { const x = value[f]; return (Array.isArray(x) ? x : [x]).map(readFileNote).filter((n) => n !== null); });
  /** What the shared records name, and in which record. */
  const named = (sent = false): Map<string, { table: string; at: number; note: FileNote }> | null => {
    const rows = d.rows();
    if (!rows) return null;
    const out = new Map<string, { table: string; at: number; note: FileNote }>();
    for (const r of rows) if (!sent || r.sent) for (const note of notes(r.table, r.value)) if (!((out.get(note.id)?.at ?? -1) >= r.at)) out.set(note.id, { table: r.table, at: r.at, note });
    return out;
  };

  // ---- the workspace

  async function post(room: string, ops: Record<string, unknown>[]): Promise<void> {
    const r = await d.request<unknown>("POST", d.path(room, "/ops"), { session: session(), ops });
    const no = isRecord(r) && Array.isArray(r.rejected) && isRecord(r.rejected[0]) ? String(r.rejected[0].code) : "";
    if (no) throw new MiniApiError(no === "too_large" ? "invalid_input" : "forbidden", no, no === "too_large" ? 413 : 403);
  }
  async function entries(room: string): Promise<Record<string, { value: unknown; at?: unknown }>> {
    const r = await d.request<unknown>("GET", d.path(room)), doc = isRecord(r) && isRecord(r.doc) ? r.doc : r;
    const all = isRecord(doc) && isRecord(doc.entries) ? doc.entries : {};
    return Object.fromEntries(Object.entries(all).filter((e): e is [string, { value: unknown; at?: unknown }] => isRecord(e[1]) && e[1].tomb !== true));
  }
  const readListed = (x: unknown): Listed | null => (isRecord(x) && typeof x.t === "string" && typeof x.size === "number" ? { t: x.t, size: x.size, ...(typeof x.gone === "number" ? { gone: x.gone } : {}) } : null);
  /** Null while it is not all there. */
  async function fetchFile(note: FileNote): Promise<string | null> {
    const all = await entries(roomOf(note.id)), first = all.p00?.value;
    const n = isRecord(first) && typeof first.n === "number" && first.n >= 1 && first.n <= 100 ? first.n : 0;
    let body = "";
    for (let i = 0; i < n; i++) {
      const p = all[`p${String(i).padStart(2, "0")}`]?.value;
      if (!isRecord(p) || typeof p.d !== "string" || p.n !== n) return null;
      body += p.d;
    }
    // Written by a teammate's device: only what is a file is taken for one.
    return n && /^[A-Za-z0-9+/]*={0,2}$/.test(body) ? `data:${note.type};base64,${body}` : null;
  }

  // ---- sending

  let sending = false, again = false, retry: ReturnType<typeof setTimeout> | null = null, slow: ReturnType<typeof setTimeout> | null = null;
  const later = (ms = RETRY_MS) => { if (!retry && !closed) retry = setTimeout(() => { retry = null; void send(); }, ms); };
  async function sendOne(id: string, table: string): Promise<"sent" | "none"> {
    const address = await d.own.read(id);
    if (address === null) return "none";
    const cut = address.indexOf(","), body = cut < 0 ? "" : address.slice(cut + 1), size = Math.floor((body.length * 3) / 4);
    if (size > MOST) throw new MiniApiError("invalid_input", "too_large", 413);
    // Listed first: when this device stops halfway, what it sent is still found.
    await post(LIST, [{ op: "set", id, value: { t: table, size } }]);
    const pieces = piecesOf(body, PIECE).map((part, i, all) => ({ op: "set", id: `p${String(i).padStart(2, "0")}`, value: { d: part, n: all.length } }));
    // The first one last, so a file that is there is there whole.
    pieces.reverse();
    for (let i = 0; i < pieces.length; i += AT_ONCE) await post(roomOf(id), pieces.slice(i, i + AT_ONCE));
    return "sent";
  }
  async function send(): Promise<void> {
    if (sending) { again = true; return; }
    if (closed || !d.open()) return;
    sending = true;
    const mine = turn;
    try {
      const k = await recall(), there = named(true), soon = named();
      for (const [id, said] of Object.entries(k.said)) {
        if (mine !== turn || closed || !d.open()) break;
        const at = said === "go" ? there?.get(id) : undefined;
        // Its record is on its way itself: the room does not say when it is there.
        if (!at && said === "go" && soon?.has(id)) later(RECORD_MS);
        if (!at) continue;
        if (!since.has(id)) { since.set(id, Date.now()); tellSlow(); }
        try {
          const did = await sendOne(id, at.table);
          if (mine !== turn) break;
          await say([id], did === "sent" ? "sent" : null);
        } catch (e) {
          if (mine !== turn) break;
          const status = e instanceof MiniApiError ? e.status : 0;
          if (status === 413) { await say([id], "own"); d.say(NO_ROOM); }
          else if (status === 403) { await say([id], "own"); d.say(`"${at.note.name}" was not shared: what you may do here changed.`); }
          else { later(); break; }
        }
        since.delete(id);
        d.changed();
      }
    } catch { later(); }
    finally { sending = false; }
    if (again) { again = false; void send(); }
  }
  /** Say that files are on their way only when that takes a while. */
  const tellSlow = () => { if (since.size && !slow) slow = setTimeout(() => { slow = null; d.changed(); }, SLOW_MS + 100); };

  // ---- what is only here, and what nobody names any more

  let looking = false, looked = "";
  async function look(): Promise<void> {
    if (closed || !tables.length) return;
    const there = named();
    if (!there) return;
    if (away.size && !d.offline()) { const on = new Set([...away].map((id) => there.get(id)?.table)); away.clear(); for (const t of on) if (t) d.arrived(t); }
    if (!d.open()) return;
    void send();
    if (looking) return;
    const ids = [...there.keys()].sort().join(" ");
    if (ids === looked && ids !== "") return;
    looking = true;
    const mine = turn;
    try {
      const k = await recall(), own = there.size ? new Set(await d.own.ids()) : new Set<string>();
      const unsaid = [...there.keys()].filter((id) => own.has(id) && !k.said[id]);
      const listed = unsaid.length ? await entries(LIST) : null;
      if (mine !== turn) return;
      if (listed) {
        const sent = unsaid.filter((id) => listed[id]);
        if (sent.length) await say(sent, "sent");
      }
      const next = listed ? unsaid.filter((id) => !k.said[id]) : [];
      if (mine !== turn) return;
      if (next.join() !== heldIds.join()) { heldIds = next; d.changed(); }
      looked = ids;
      await tidy(k);
    } catch { /* offline, or the workspace moved on: looked at again with the next change */ }
    finally { looking = false; }
  }
  /**
   * Once a day, for whoever may change the records: a file no record names any more is marked, and goes a week later, so a record
   * that is put back still has it. Only tables this version of the app has are judged.
   */
  async function tidy(k: Kept): Promise<void> {
    const now = Date.now(), mine = turn;
    if (!d.edits() || !d.open() || now - (k.tidied ?? 0) < TIDY_MS) return;
    k.tidied = now;
    await remember();
    if (mine !== turn) return;
    const listed = await entries(LIST), ids = Object.keys(listed);
    if (!ids.length || mine !== turn) return;
    // Any note in any field: one that an earlier version of the app had still counts.
    const there = new Set<string>();
    for (const r of d.rows() ?? []) for (const v of Object.values(r.value)) for (const x of Array.isArray(v) ? v : [v]) if (isRecord(x) && typeof x.id === "string") there.add(x.id);
    if (!d.rows()) return;
    // Listed for everyone, so it need not be remembered here too.
    for (const [id, said] of Object.entries(k.said)) if (said === "sent" && !there.has(id)) delete k.said[id];
    const marks: Record<string, unknown>[] = [], out: string[] = [];
    for (const id of ids) {
      const e = readListed(listed[id]?.value);
      if (!e || !tables.includes(e.t)) continue;
      if (there.has(id) ? e.gone !== undefined : e.gone === undefined) marks.push({ op: "set", id, value: { t: e.t, size: e.size, ...(there.has(id) ? {} : { gone: now }) } });
      else if (e.gone !== undefined && !there.has(id) && now - e.gone > SPARE_MS) out.push(id);
    }
    for (let i = 0; i < marks.length; i += 50) await post(LIST, marks.slice(i, i + 50));
    for (const id of out.slice(0, 50)) {
      const pieces = Object.keys(await entries(roomOf(id)));
      for (let i = 0; i < pieces.length; i += 50) await post(roomOf(id), pieces.slice(i, i + 50).map((p) => ({ op: "del", id: p })));
      await post(LIST, [{ op: "del", id }]);
    }
  }

  // ---- copies of what teammates sent

  type Copies = Record<string, { at: number; n: number; chars: number }>;
  const readCopies = (x: unknown): Copies => (isRecord(x) ? Object.fromEntries(Object.entries(x).filter(([, v]) => isRecord(v) && typeof v.at === "number" && typeof v.n === "number" && typeof v.chars === "number")) as Copies : {});
  let copying: Promise<unknown> = Promise.resolve();
  async function fromCopy(id: string): Promise<string | null> {
    const at = place("copies");
    if (!at) return null;
    const ws = d.workspace(), c = readCopies(await d.kv.get(at, ws).catch(() => null))[id];
    if (!c) return null;
    const parts = await Promise.all(Array.from({ length: c.n }, (_, i) => d.kv.get<string>(`${at}/${id}:${i}`, ws).catch(() => null)));
    const whole = parts.every((p) => typeof p === "string") ? parts.join("") : "";
    return whole.length === c.chars && whole.startsWith("data:") ? whole : null;
  }
  const keepCopy = (id: string, address: string) => {
    const at = place("copies"), ws = d.workspace(), mine = turn;
    if (!at || address.length > COPY_CHARS / 4) return;
    copying = copying.then(async () => {
      const all = readCopies(await d.kv.get(at, ws).catch(() => null)), parts = piecesOf(address, KV_PIECE);
      if (mine !== turn) return;
      // The list first, so that whatever is here can be found and taken away.
      all[id] = { at: Date.now(), n: parts.length, chars: address.length };
      let chars = 0;
      const drop: string[] = [];
      Object.entries(all).sort((a, b) => b[1].at - a[1].at).forEach(([k, c], i) => {
        chars += c.chars;
        if (i >= COPIES || chars > COPY_CHARS) { drop.push(...Array.from({ length: c.n }, (_, n) => `${at}/${k}:${n}`)); delete all[k]; }
      });
      await d.kv.set(at, all, ws);
      for (const [i, p] of parts.entries()) await d.kv.set(`${at}/${id}:${i}`, p, ws);
      for (const k of drop) await d.kv.delete(k, ws);
    }).catch(() => {});
  };

  /** What was shown last stays at hand: an app that draws again asks for the same pictures. */
  const recent = new Map<string, string>();
  const atHand = (id: string, address: string) => {
    recent.delete(id); recent.set(id, address);
    let chars = 0;
    for (const [k, v] of [...recent].reverse()) { chars += v.length; if (chars > 24_000_000) recent.delete(k); }
  };
  const asked = new Map<string, Promise<string>>(), waits = new Map<string, Set<() => void>>();
  /** Files that could not be shown: they had not arrived, or this device was offline. What shows them asks again when they can be. */
  const missed = new Set<string>(), away = new Set<string>(), settling = new Map<string, ReturnType<typeof setTimeout>>();
  let busy = 0;
  const calm = () => { for (const t of settling.values()) clearTimeout(t); settling.clear(); missed.clear(); away.clear(); };
  const line: (() => void)[] = [];
  const inLine = async <R>(fn: () => Promise<R>): Promise<R> => {
    if (busy >= READS) await new Promise<void>((go) => line.push(go));
    busy++;
    try { return await fn(); } finally { busy--; line.shift()?.(); }
  };
  const arrives = (id: string, ms: number) => new Promise<void>((go) => {
    const set = waits.get(id) ?? new Set();
    waits.set(id, set);
    const done = () => { clearTimeout(t); set.delete(done); if (!set.size) waits.delete(id); go(); }, t = setTimeout(done, ms);
    set.add(done);
  });
  async function find(note: FileNote): Promise<string> {
    const mine = turn;
    const copy = await fromCopy(note.id);
    if (copy) return copy;
    const until = Date.now() + WAIT_MS;
    for (;;) {
      if (d.offline()) throw new Error(NOT_OFFLINE);
      let got: string | null;
      try { got = await inLine(() => fetchFile(note)); }
      catch (e) {
        const status = e instanceof MiniApiError ? e.status : 0;
        throw new Error(status === 403 || status === 404 ? "This file is not shared with you." : NOT_OFFLINE);
      }
      if (mine !== turn) throw new Error("The shared records were closed.");
      if (got) { keepCopy(note.id, got); return got; }
      const left = until - Date.now(), at = named()?.get(note.id)?.at;
      // Its record is new, or on its way itself: the file comes right after it.
      if (left <= 0 || closed || at === undefined || (at > 0 && Date.now() - at > FRESH_MS)) throw new Error(NOT_HERE_YET);
      await arrives(note.id, Math.min(left, 15_000));
      if (mine !== turn) throw new Error("The shared records were closed.");
    }
  }

  const url = (x: unknown): Promise<string> => {
    const note = readFileNote(x);
    if (!note) return Promise.reject(new Error("There is no file here."));
    const here = recent.get(note.id);
    if (here) { atHand(note.id, here); return Promise.resolve(here); }
    let p = asked.get(note.id);
    if (!p) {
      const mine = turn;
      p = find(note).then((a) => { if (mine === turn) { atHand(note.id, a); missed.delete(note.id); } return a; }, (e: unknown) => {
        const why = e instanceof Error ? e.message : "";
        if (mine === turn) { if (why === NOT_HERE_YET) missed.add(note.id); else if (why === NOT_OFFLINE) away.add(note.id); }
        throw e;
      }).finally(() => { if (asked.get(note.id) === p) asked.delete(note.id); });
      asked.set(note.id, p);
    }
    return p;
  };

  return {
    url,
    held: () => (d.open() ? heldIds.length : 0),
    async shareHeld() {
      const ids = heldIds;
      heldIds = [];
      for (const id of ids) since.set(id, Date.now());
      await say(ids, "go");
      d.changed(); tellSlow();
      await send();
    },
    async keepHeld() { const ids = heldIds; heldIds = []; await say(ids, "own"); d.changed(); },
    going: () => [...since.values()].filter((at) => Date.now() - at > SLOW_MS).length,
    wrote(table, value, base) {
      const had = new Set(base ? notes(table, base).map((n) => n.id) : []), ids = notes(table, value).map((n) => n.id).filter((id) => !had.has(id));
      if (!ids.length) return;
      void (async () => {
        const own = new Set(await d.own.ids()), k = await recall(), mine: string[] = [];
        // A teammate's file put on another record is with the team already.
        // Sent before, unless an admin deleted all that was shared since.
        const listed = ids.some((id) => k.said[id] === "sent") ? await entries(LIST) : {};
        for (const id of ids) if (!listed[id] && (own.has(id) || (await d.own.read(id)) !== null)) mine.push(id);
        if (!mine.length) return;
        for (const id of mine) since.set(id, Date.now());
        heldIds = heldIds.filter((id) => !mine.includes(id));
        await say(mine, "go");
        tellSlow();
        await send();
      })().catch(() => later());
    },
    look: () => void look(),
    heard(room) {
      if (!room.startsWith(`${d.key}.f-`)) return;
      const id = room.slice(d.key.length + 3);
      if (!waits.has(id) && !missed.has(id)) return;
      // It comes in parts: looked at once they stop coming.
      clearTimeout(settling.get(id));
      settling.set(id, setTimeout(() => {
        settling.delete(id);
        const set = waits.get(id), at = named()?.get(id);
        if (set) for (const go of [...set]) go();
        else if (at && !asked.has(id)) void url(at.note).then(() => d.arrived(at.table), () => {});
      }, SETTLE_MS));
    },
    async keep(values) {
      const own = new Set(await d.own.ids());
      for (const { table, value } of values) for (const note of notes(table, value)) {
        if (own.has(note.id)) continue;
        own.add(note.id);
        let address: string;
        try { address = await url(note); }
        catch (e) {
          // One that never arrived cannot be kept by anyone else either.
          if (e instanceof Error && e.message === NOT_HERE_YET) continue;
          throw e;
        }
        await d.own.write(note.id, address);
      }
    },
    async erase() {
      const ids = Object.keys(await entries(LIST));
      for (let i = 0; i < ids.length; i += 6) await Promise.all(ids.slice(i, i + 6).map((id) => d.request("DELETE", d.path(roomOf(id)))));
      await d.request("DELETE", d.path(LIST));
      const k = await recall();
      k.said = {};
      heldIds = []; looked = ""; since.clear();
      await remember();
    },
    async swept(at) {
      const mine = turn, k = await recall();
      if (closed || mine !== turn || k.swept === at) return;
      const ids = Object.entries(await entries(LIST)).filter(([, e]) => typeof e.at !== "number" || e.at <= at).map(([id]) => id);
      for (let i = 0; i < ids.length && mine === turn; i += 6) await Promise.all(ids.slice(i, i + 6).map((id) => d.request("DELETE", d.path(roomOf(id)))));
      for (let i = 0; i < ids.length && mine === turn; i += 50) await post(LIST, ids.slice(i, i + 50).map((id) => ({ op: "del", id })));
      if (mine !== turn) return;
      for (const id of ids) delete k.said[id];
      k.swept = at;
      await remember();
    },
    async forget() {
      const at = place("copies");
      recent.clear();
      if (!at) return;
      const ws = d.workspace();
      await copying;
      const all = readCopies(await d.kv.get(at, ws).catch(() => null));
      await Promise.all(Object.entries(all).flatMap(([id, c]) => Array.from({ length: c.n }, (_, i) => d.kv.delete(`${at}/${id}:${i}`, ws))));
      await d.kv.delete(at, ws);
    },
    reset() {
      turn++;
      kept = null; reading = null; heldIds = []; looked = "";
      since.clear(); recent.clear(); asked.clear(); calm();
      if (retry) { clearTimeout(retry); retry = null; }
      for (const set of [...waits.values()]) for (const go of [...set]) go();
    },
    close() {
      closed = true; turn++;
      if (retry) clearTimeout(retry);
      if (slow) clearTimeout(slow);
      calm();
      for (const set of [...waits.values()]) for (const go of [...set]) go();
    },
  };
}
