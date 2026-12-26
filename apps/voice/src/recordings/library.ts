// The library as Voice's own view reads it: every recording with its name and highlights, and the words of each. It writes only what the
// person gives a recording there (`mine`); the recording itself is the session's (service.ts).
import { isId, keyOf, kindKey, type Mine, PREFIX, readInfo, readMine, readWords, type PartWords, type Recording, whole } from "./model";
import type { Kv } from "./service";
import { transcriptOf, type Transcript } from "./timing";

export interface Shelf { list: Recording[]; transcripts: ReadonlyMap<string, Transcript> }
export const EMPTY_SHELF: Shelf = { list: [], transcripts: new Map() };

const idIn = (key: string, prefix: string): string => key.slice(prefix.length).split(":")[0] ?? "";

/** Reads all of it. `was` lends the transcripts that did not change, so a part that arrives does not work through every recording again. */
export class Library {
  private made = new Map<string, { sig: string; words: (PartWords | null)[]; t: Transcript }>();
  constructor(private kv: Kv, readonly who: string) {}

  /** `only`: the recordings whose words may have changed; the others keep what was read. */
  async read(only?: ReadonlySet<string>): Promise<Shelf> {
    const at = (k: "info" | "mine" | "words") => kindKey(k, this.who);
    const ids = only ? [...only].filter(isId) : null;
    const [infos, mines, words] = await Promise.all([
      this.kv.getPrefix(at("info")), this.kv.getPrefix(at("mine")),
      ids ? Promise.all(ids.map((id) => this.kv.getPrefix(`${keyOf("words", this.who, id)}:`))).then((x) => x.flat()) : this.kv.getPrefix(at("words")),
    ]);
    const mine = new Map(mines.map((e) => [idIn(e.key, at("mine")), readMine(e.value)]));
    const said = new Map<string, Map<number, PartWords>>();
    for (const e of words) {
      const [id = "", n = ""] = e.key.slice(at("words").length).split(":"), w = readWords(e.value);
      if (!w || !/^\d+$/.test(n)) continue;
      const of = said.get(id) ?? new Map<number, PartWords>();
      of.set(Number(n), w);
      said.set(id, of);
    }
    const list = infos.flatMap((e) => { const i = readInfo(e.value); return i ? [whole(i, mine.get(i.id) ?? readMine(null))] : []; }).filter((r) => !r.gone && r.parts.length > 0).sort((a, b) => b.at - a.at);
    const transcripts = new Map<string, Transcript>();
    for (const r of list) {
      const before = this.made.get(r.id), fresh = !ids || ids.includes(r.id), sig = r.parts.map((p) => p.ms).join();
      if (!fresh && before && before.sig === sig) { transcripts.set(r.id, before.t); continue; }
      const parts = r.parts.map((_, n) => said.get(r.id)?.get(n) ?? (fresh ? null : before?.words[n]) ?? null);
      const t = transcriptOf(r.parts, (n) => parts[n]);
      this.made.set(r.id, { sig, words: parts, t });
      transcripts.set(r.id, t);
    }
    return { list, transcripts };
  }

  /** Change what the person gave a recording: read again first, as another window may have changed it. */
  private turn: Promise<unknown> = Promise.resolve();
  change(id: string, fn: (m: Mine) => Mine): Promise<Mine> {
    const go = this.turn.then(async () => {
      const key = keyOf("mine", this.who, id), next = readMine(fn(readMine(await this.kv.get(key))));
      await this.kv.setMany({ [key]: next });
      return next;
    });
    this.turn = go.catch(() => {});
    return go;
  }
  /** The sound of one part as base64. */
  async sound(id: string, n: number): Promise<string> {
    const v = (await this.kv.get(keyOf("sound", this.who, id, n))) as { audio?: unknown } | null | undefined;
    if (typeof v?.audio !== "string" || !v.audio) throw new Error("The sound of this recording is not here any more.");
    return v.audio;
  }
}

/** What a change in storage means for the library: the recording whose words it is about, "" for names and lists, null for nothing. */
export function changeOf(key: unknown, who: string): string | null {
  if (typeof key !== "string" || !key.startsWith(PREFIX)) return null;
  const words = kindKey("words", who);
  if (key.startsWith(words)) return idIn(key, words);
  return key.startsWith(kindKey("info", who)) || key.startsWith(kindKey("mine", who)) ? "" : null;
}
