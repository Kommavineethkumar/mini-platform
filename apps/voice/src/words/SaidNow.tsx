// Under what was just said and sent: what Voice changed in it, a way to send the exact words instead, and "Fix a word".
import { useEffect, useState } from "preact/hooks";
import { askProblem, type AskResult } from "../core/ownCalls";
import type { VoiceView } from "../ui/useVoice";
import { ChangedLine } from "./ChangedLine";
import { readMade, type Made } from "./made";

export function SaidNow({ id, call, ask, busy, onTeach }: { /** The request, by row. */ id: string; call: VoiceView["call"]; ask: (text: string) => Promise<AskResult | undefined>; /** On a call: what is said goes on, so nothing is sent again from here. */ busy: boolean; onTeach: (said: string) => void }) {
  const [made, setMade] = useState<Made | null>(null), [err, setErr] = useState("");
  useEffect(() => { let live = true; void call("made", { id }).then((r) => { if (live) setMade(readMade(r)); }); return () => { live = false; }; }, [id]);
  if (!made || busy) return null;
  const said = made.as.agent, exact = async () => setErr(askProblem(await ask(made.heard).catch(() => undefined)));
  return <><ChangedLine made={said} undo="Send exact words" onUndo={() => void exact()} onTeach={() => onTeach(said.text)} />{err && <p class="sub" role="alert">{err}</p>}</>;
}
