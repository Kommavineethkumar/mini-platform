// The person's own words for the microphone in the message box. The device hears that dictation, not Voice, but the names, snippets and
// writing style they taught Voice hold here too: Voice gives them over its `voice.words` link when somebody starts to dictate, and the
// shared engine (@mini/sdk/dictation) uses them. Without Voice, or before the answer came, words stay as they are heard.
import type { Mini } from "@mini/sdk";
import type { Dictated, SharedWords } from "@mini/sdk/dictation";
import type { LinkConsumer } from "@mini/sdk/link";

type Engine = typeof import("@mini/sdk/dictation");
const VOICE = "dev.mini.voice";

export class DictationWords {
  private engine: Engine | null = null;
  private words: SharedWords | null = null;
  private link: LinkConsumer | null = null;
  private asked = 0;
  constructor(private mini: Pick<Mini, "link" | "ui">, private load: () => Promise<Engine> = () => import("@mini/sdk/dictation")) {}

  /** Somebody starts to dictate: have the words ready. Called again it only looks for what changed. */
  ready(): void {
    if (this.link) { void this.read(); return; }
    void this.load().then((engine) => {
      this.engine = engine;
      if (this.link) return;
      const link = this.mini.link?.consume(engine.VOICE_WORDS_LINK, { range: "^1.0.0" });
      if (!link) return;
      this.link = link;
      // Voice says only that something changed; the words are asked for.
      link.on("state", () => void this.read());
      link.on("status", (s) => { if (s.state === "up") void this.read(); else this.words = null; });
      void this.read();
    }).catch(() => { /* dictation goes on without them */ });
  }
  private async read(): Promise<void> {
    if (this.link?.status.state !== "up") return;
    const mine = ++this.asked;
    const got = await this.link.call("get").catch(() => undefined);
    if (mine === this.asked && got !== undefined) this.words = this.engine?.parseSharedWords(got) ?? null;
  }

  /** What is settled, spelled their way and with their snippets, and the guess after it as it stands. */
  live(settled: string, guess: string): { settled: string; guess: string } {
    const { engine, words } = this;
    if (!engine || !words) return { settled, guess };
    const gap = /\s*$/.exec(settled)?.[0] ?? "";
    return { settled: settled.trim() ? engine.dictate(settled, words).text + gap : settled, guess: engine.dictateLive("", guess, words) };
  }
  /** All that was said, once listening is over, in the writing style picked for the Agent. Null when nothing was changed. */
  done(said: string, lang: string): Dictated | null {
    const { engine, words } = this;
    if (!engine || !words || !said.trim()) return null;
    const made = engine.dictate(said, words, { style: words.style, lang });
    return made.changes.length ? made : null;
  }
  line(made: Dictated): string { return this.engine?.changedLine(made.changes) ?? ""; }
  /** The page in Voice where the words are. */
  open(): void { this.mini.ui.openView({ app: VOICE, view: "main", params: { page: "words" } }); }
}

const shared = new WeakMap<object, DictationWords>();
/** One for the frame, however many message boxes it has. Undefined without a Mini to ask (a test's fake controller, an older host). */
export function dictationWords(mini: Mini | undefined): DictationWords | undefined {
  if (!mini?.link) return undefined;
  const has = shared.get(mini) ?? new DictationWords(mini);
  shared.set(mini, has);
  return has;
}
