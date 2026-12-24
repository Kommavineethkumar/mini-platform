// "Also say it in #launch" in the check-in dialog: the tick, the one message it sends once the check-in is posted, and what a
// person is told when that message did not go. Which channels and which words is in ../checkinTell.ts.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { unclear } from "@mini/briefs/answer";
import { Button, Checkbox, Dialog, ErrorNote, Select } from "@mini/kit";
import { userAddress } from "@mini/types";
import * as api from "../portal";
import { mayWriteMessages } from "../answerHere";
import { channelsToTell, whoSeesIt, type TellChannel } from "../checkinTell";
import { useChoice } from "../choice";
import { mini, toPortalError } from "../host";
import { toast, useResource } from "../kitx";
import { messagesFor } from "../messagesClient";
import { canSend, type SendItem } from "../sendTo";
import { useSession, type Session } from "../session";
import { bare } from "../util";
import { meOf } from "./answerParts";

const NONE: TellChannel[] = [];
const OFF = "off";

/** Read when the dialog opens. While it is read, and when it cannot be, there is nothing to tick: the check-in does not need it. */
export function useTellChannels(project: SendItem | null): TellChannel[] {
  const s = useSession(), org = bare(s.org.id), me = userAddress(bare(s.me.user.id));
  const may = !!project && !!me && !!mini.messages && canSend(project) && mayWriteMessages(meOf(s), project.workspaceId ?? null, project.projectId ?? null);
  const res = useResource(async () => (project && me ? channelsToTell(await messagesFor(s).conversations({ kind: "channel" }), org, project.id, me) : NONE),
    [s.account, org, me, project?.id], !may, []);
  return (may && res.data) || NONE;
}

/** The tick, off until this person ticked it for this project on this device. `onChange` gets the channel, or null without the tick. */
export function TellLine({ project, channels, disabled, onChange }: { project: SendItem; channels: TellChannel[]; disabled: boolean; onChange: (to: TellChannel | null) => void }) {
  const s = useSession();
  const [kept, keep] = useChoice<string>(`checkin-tell.${[s.account, s.org.id, s.me.user.id, project.id].map(bare).join(".")}`, [OFF, ...channels.map((c) => c.id)], OFF);
  const [at, setAt] = useState("");
  const here = channels.find((c) => c.id === (at || kept)) ?? channels[0], on = !!here && here.id === kept;
  useLayoutEffect(() => { onChange(on ? here : null); }, [on, here?.id]);
  if (!here) return null;
  const tick = (next: boolean) => { setAt(here.id); keep(next ? here.id : OFF); };
  if (channels.length === 1) return <Checkbox checked={on} disabled={disabled} onChange={tick} label={<span style={{ overflowWrap: "anywhere" }}>Also say it in {here.name}</span>} sub={whoSeesIt(here)} />;
  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-1) var(--sp-2)" }}>
        <Checkbox checked={on} disabled={disabled} onChange={tick} label="Also say it in" />
        <Select ariaLabel="Channel" value={here.id} disabled={disabled} options={channels.map((c) => ({ value: c.id, label: c.name }))}
          onChange={(id) => { setAt(id); if (on) keep(id); }} />
      </div>
      <div class="hint">{whoSeesIt(here)}</div>
    </div>
  );
}

/** The message of one check-in. */
export interface Telling { name: string; account: string; /** Sends it; true when it waits for the connection. Rejects when it was refused. Once it went, or while it goes, no press sends another. */ send: () => Promise<boolean> }

export const whyNot = (e: unknown): string => toPortalError(e).message || "Try again.";

/**
 * Written to Mini's own queue under an id, so a lost connection sends the same message again. A new one goes only after a refusal,
 * or once the Portal said that the try with no clear answer is not there.
 */
export function telling(s: Session, to: TellChannel, body: string): Telling {
  const client = messagesFor(s), from = userAddress(bare(s.me.user.id));
  let going: Promise<boolean> | null = null, unsure: string | null = null;
  const one = async () => {
    const attemptId = crypto.randomUUID(), handle = client.open(to.id);
    let done = false;
    const end = () => { if (!done) { done = true; handle.close(); } };
    handle.subscribe("message", (m) => { if (!m.pending && m.clientId === attemptId) end(); });
    // One that waits may still be refused later, when the dialog is long gone.
    handle.subscribe("error", (f) => { if (f.clientId === attemptId && !done) { end(); going = null; notSaid(self, whyNot(f.error)); } });
    try {
      if (unsure && from && await handle.sendReceipt?.(unsure, from)) { end(); return false; }
      unsure = null;
      const m = await handle.send({ body, attemptId, ...(from ? { from } : {}) });
      if (!m.pending) end();
      return !!m.pending;
    } catch (e) {
      end();
      if (!unsure && unclear(toPortalError(e))) unsure = attemptId;
      throw e;
    }
  };
  const self: Telling = {
    name: to.name, account: s.account,
    send: () => (going ??= one().catch((e) => { going = null; throw e; })),
  };
  return self;
}

/** A channel's name stays with its account, should another one be in front by now. */
const nameNow = (t: Telling) => (api.getAccount() === t.account ? t.name : "its channel");
export const saidWords = (t: Telling, waits: boolean): string =>
  waits ? `Waiting for the connection. Mini says it in ${nameNow(t)} as soon as it can.` : `Said in ${nameNow(t)}`;

/** For someone who has left the check-ins: the same words and the same way back, in a toast. */
export function notSaid(t: Telling, why: string) {
  toast(`Your check-in is posted, but it was not said in ${nameNow(t)}. ${why}`, "error",
    { label: "Try again", run: () => t.send().then((waits) => toast(saidWords(t, waits)), (e) => notSaid(t, whyNot(e))) });
}

export interface Unsaid { tell: Telling; why: string }
/** The check-in is there and its message is not. "Try again" sends the message alone. */
export function NotSaid({ tell, why, onClose }: Unsaid & { onClose: () => void }) {
  const [problem, setProblem] = useState(why);
  const [busy, setBusy] = useState(false);
  const live = useRef(true);
  useLayoutEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const again = async () => {
    if (busy) return;
    setBusy(true); setProblem("");
    try {
      const waits = await tell.send();
      toast(saidWords(tell, waits));
      if (live.current) onClose();
    } catch (e) {
      if (live.current) { setProblem(whyNot(e)); setBusy(false); } else notSaid(tell, whyNot(e));
    }
  };
  return (
    <Dialog title="Your check-in is posted" width={440} onClose={() => { if (!busy) onClose(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Close</Button><Button kind="primary" icon="send" disabled={busy} busy={busy} onClick={() => void again()}>{busy ? "Sending…" : "Try again"}</Button></>}>
      <p style={{ margin: 0, overflowWrap: "anywhere" }}>It was not said in {tell.name}. Try again sends only that message.</p>
      <ErrorNote error={problem} />
    </Dialog>
  );
}
