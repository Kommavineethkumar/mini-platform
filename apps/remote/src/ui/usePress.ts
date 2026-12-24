// A press on a card that the computer answers in what it publishes ("Your status", "Your team"): sent once, busy until the answer is
// there, and what to say meanwhile.
import { useEffect, useRef, useState } from "preact/hooks";
import type { RemoteCommandResult } from "../protocol";

export interface PressLast { cmd: string; ok: boolean; say: string }
const NOT_TAKEN = "Your computer did not take that. Try again.";
/** Its answer can go missing, when it changes workspace or loses its connection just then. */
const NO_ANSWER = "Your computer has not answered yet. Look there before you try again.", WAIT_MS = 20_000;

/** `last` is the computer's answer in the digest, `mayNot` what to say to a phone paired with less than full access. */
export function usePress({ last, online, newId, mayNot }: { last: PressLast | null | undefined; online: boolean; newId(): string; mayNot: string }) {
  /** The last press and what the link said of it. What the computer did comes in the digest. */
  const [mine, setMine] = useState<{ cmd: string; say: string } | null>(null);
  const latest = useRef("");
  const answer = last && last.cmd === mine?.cmd ? last : null;
  const busy = !!mine && !mine.say && !answer;
  useEffect(() => {
    if (!busy) return;
    const t = setTimeout(() => setMine((m) => m && { ...m, say: NO_ANSWER }), WAIT_MS);
    return () => clearTimeout(t);
  }, [busy, mine?.cmd]);
  return {
    busy,
    /** The id of the press that went through, for what a card does then. */
    done: answer?.ok ? answer.cmd : "",
    said: online ? answer?.say || mine?.say || "" : "Waiting for your computer.",
    press(send: (cmd: string) => Promise<RemoteCommandResult>): void {
      const cmd = newId();
      latest.current = cmd;
      setMine({ cmd, say: "" });
      const failed = (say: string) => { if (latest.current === cmd) setMine({ cmd, say }); };
      void send(cmd).then((r) => { if (!r.ok) failed(r.error?.code === "forbidden" ? mayNot : r.error?.message ?? NOT_TAKEN); }, () => failed(NOT_TAKEN));
    },
  };
}
