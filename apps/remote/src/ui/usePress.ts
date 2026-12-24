// A press on a card that the computer answers in what it publishes ("Your status", "Your team"): sent once, busy until the answer is
// there, and what to say meanwhile.
import { useRef, useState } from "preact/hooks";
import type { RemoteCommandResult } from "../protocol";

export interface PressLast { cmd: string; ok: boolean; say: string }
const NOT_TAKEN = "Your computer did not take that. Try again.";

/** `last` is the computer's answer in the digest, `mayNot` what to say to a phone paired with less than full access. */
export function usePress({ last, online, newId, mayNot }: { last: PressLast | null | undefined; online: boolean; newId(): string; mayNot: string }) {
  /** The last press and what the link said of it. What the computer did comes in the digest. */
  const [mine, setMine] = useState<{ cmd: string; say: string } | null>(null);
  const latest = useRef("");
  const answer = last && last.cmd === mine?.cmd ? last : null;
  return {
    busy: !!mine && !mine.say && !answer,
    /** The id of the press that went through, for what a card does then. */
    done: answer?.ok ? answer.cmd : "",
    said: online ? mine?.say || answer?.say || "" : "Waiting for your computer.",
    press(send: (cmd: string) => Promise<RemoteCommandResult>): void {
      const cmd = newId();
      latest.current = cmd;
      setMine({ cmd, say: "" });
      const failed = (say: string) => { if (latest.current === cmd) setMine({ cmd, say }); };
      void send(cmd).then((r) => { if (!r.ok) failed(r.error?.code === "forbidden" ? mayNot : r.error?.message ?? NOT_TAKEN); }, () => failed(NOT_TAKEN));
    },
  };
}
