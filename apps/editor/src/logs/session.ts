// One open log: the file being read, and how the person left it (what is looked for, left out, unfolded and selected), kept while
// its tab is open so that coming back does not read it again. Asks the host only for the file it is about, and only to read it.
import { mini } from "@mini/sdk";
import { toHostPath } from "../paths";
import { LogFile, type Source } from "./file";
import type { LinePlace } from "./lineWindow";
import { type Filter, NO_FILTER } from "./store";

export { looksLikeLog } from "./model";

const fromBase64 = (text: string): Uint8Array => { const bin = atob(text), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; };
class Refused extends Error { constructor(readonly code: string, message: string) { super(message); } }

/** Lets the page draw and answer in between. A timer would wait 4 ms each time. */
function pause(): Promise<void> {
  return new Promise((done) => { const c = new MessageChannel(); c.port1.onmessage = () => { c.port1.close(); done(); }; c.port2.postMessage(0); });
}

export function hostSource(path: string): Source {
  const full = toHostPath(path);
  /** The host hands out bytes as they are; one that can't (an older one, or in between) gives them as text. */
  let raw = typeof mini.fs.fetchBlobRange === "function";
  return {
    async read(offset, length) {
      if (length <= 0) return new Uint8Array(0);
      if (raw) {
        const r = await mini.fs.fetchBlobRange(full, { start: offset, end: offset + length - 1 }).catch(() => null);
        if (r?.status === 206 || (r?.status === 200 && offset === 0)) return new Uint8Array(await r.arrayBuffer()).subarray(0, length);
        if (r?.status === 416) return new Uint8Array(0);
        if (r?.status === 403 || r?.status === 404) { const e = await r.json().catch(() => null) as { error?: { code?: string; message?: string } } | null; throw new Refused(e?.error?.code ?? (r.status === 404 ? "not_found" : "forbidden"), e?.error?.message ?? ""); }
        raw = false;
      }
      return fromBase64((await mini.fs.read(full, { offset, length, encoding: "base64" })).data);
    },
    async stat() { const st = await mini.fs.stat(full); if (st.exists === false) throw new Refused("not_found", ""); return { size: st.size, mtime: st.mtime }; },
    pause, now: () => performance.now(),
  };
}

export type LogMode = "lines" | "problems";
export class LogSession {
  readonly file: LogFile;
  filter: Filter = NO_FILTER;
  typed = "";
  /** Leave out what a search did not find, or only mark it. */
  onlyFound = true;
  mode: LogMode = "lines";
  /** The entry the person is on, and the one a selection began at. */
  sel: number | null = null; mark: number | null = null;
  /** Unfolded entries and their text. */
  readonly open = new Map<number, { text: string; cut: boolean } | null>();
  readonly place: LinePlace = { row: 0, stick: true };
  /** The first entry that came in while the person was reading further up. */
  unseen: number | null = null;
  /** The person has read that the file started over then. */
  told = 0;
  gone = false;
  started = false;
  private readonly heard = new Set<() => void>();
  constructor(readonly path: string, source: Source = hostSource(path)) { this.file = new LogFile(source, () => { for (const f of this.heard) f(); }); }
  listen(f: () => void): () => void { this.heard.add(f); return () => { this.heard.delete(f); }; }
  start(): void { if (this.started) return; this.started = true; void this.file.open(); }
  /** Numbers of entries mean nothing in the file as it is now. */
  forget(): void { this.sel = null; this.mark = null; this.open.clear(); this.unseen = null; this.place.stick = true; if (this.filter.kind >= 0 || this.filter.to) this.filter = { ...this.filter, kind: -1, from: 0, to: 0 }; }
  close(): void { this.heard.clear(); this.file.close(); }
}
