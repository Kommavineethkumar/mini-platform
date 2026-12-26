// The words for an app of Mini's that listens by itself: the Agent's message box takes dictation from the device, not from Voice. Voice
// answers on a link of its own (`voice.words`), so the list has one home. What is published says only that something changed; the words
// are the answer to a call, and only an app named here gets one.
import type { Mini } from "@mini/sdk";
import type { LinkProvider, ProvideOptions } from "@mini/sdk/link";
import { type Place, type SharedWords, VOICE_WORDS_LINK, VOICE_WORDS_VERSION } from "@mini/sdk/dictation";
import type { WordFix } from "../core/wordFixes";
import { ownFixesKey } from "../session/teamOf";
import { wordsKeyBeside, type Taught } from "./lexicon";

/** Who may ask, and the place whose writing style they get. */
const MAY: Readonly<Record<string, Place>> = { "dev.mini.agent": "agent" };

export interface WordSource { fixes(): Promise<WordFix[]>; team(): Promise<WordFix[]>; taught(): Promise<Taught> }

export function shareWords(mini: Pick<Mini, "on" | "collab" | "context">, provide: (link: string, o: ProvideOptions) => LinkProvider, from: WordSource): () => void {
  let n = 0;
  const link = provide(VOICE_WORDS_LINK, {
    version: VOICE_WORDS_VERSION,
    onOpen: ({ appId }) => Object.hasOwn(MAY, appId),
    async onCall(name, _args, who): Promise<SharedWords> {
      const place = who && Object.hasOwn(MAY, who.appId) ? MAY[who.appId] : undefined;
      if (name !== "get" || !place) throw Object.assign(new Error("Voice does not give its words to this app."), { code: "not_found" });
      const [fixes, team, taught] = await Promise.all([from.fixes(), from.team().catch(() => []), from.taught()]);
      return { fixes, team: team.map(({ from: heard, to }) => ({ from: heard, to })), terms: taught.terms, snippets: taught.snippets, style: taught.styles[place] };
    },
  });
  const tell = () => link.publish({ v: 1, n: ++n });
  tell();
  const offs = [mini.on("storage.changed", (e) => { const at = ownFixesKey(mini); if (at && (e.key === at || e.key === wordsKeyBeside(at))) tell(); }), mini.on("context", tell)];
  return () => { for (const off of offs) off(); link.close(); };
}
