// "Ask the Agent to make cards from your notes", where there are no cards yet and only while the Agent is installed and on. It opens
// the Agent with a question filled in (`ask.agent`, docs/CONTRACT.md § 3.8): the person changes it, and sends it or not. Mini tells
// which apps are installed only to an app that declares `actions.invoke`, so the manifest does, and names one action of its own there.
import { Button } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useState } from "preact/hooks";
import type { Tell } from "./App";
import { words } from "./api";

const AGENT = "dev.mini.agent";
const APPS = "/api/v1/apps?context=current";

export const askPrompt = (deck?: string): string =>
  `Read my notes about … and make flashcards from them${deck ? `, in the deck “${deck}”` : ""}. One fact on each card, a short question on the front and a short answer on the back. Use only what the notes say.`;

export function AskAgent({ deck, tell }: { deck?: string; tell: Tell }) {
  const [there, setThere] = useState(false);
  useEffect(() => {
    let live = true;
    mini.request<unknown>("GET", APPS).then((apps) => { if (live) setThere(Array.isArray(apps) && apps.some((a: { id?: unknown; enabled?: unknown } | null) => a?.id === AGENT && a.enabled !== false)); }, () => { /* not offered */ });
    return () => { live = false; };
  }, []);
  async function ask() {
    try {
      const r = await mini.intents.send({ intent: "ask.agent", data: { prompt: askPrompt(deck) } });
      if (!r.ok && r.status !== "cancelled") tell(r.error?.message ?? "The Agent could not be opened. Try again.");
    } catch (e) { tell(words(e)); }
  }
  return there ? <Button icon="agent" label="Ask the Agent to make cards from your notes" onClick={ask}><span>Ask the Agent to make cards<span class="wide"> from your notes</span></span></Button> : null;
}
