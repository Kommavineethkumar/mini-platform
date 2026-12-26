// "From your team" on the paired phone: what a teammate handed to the person, who asks them to join, and what they wrote to the person
// (the inbox's rows that can be answered, a question by pressing one of its answers), each with the answers it takes. Only on a paired phone. It names the button that was
// pressed, and sends the reply that was written. The pure part is ../teamcard.ts.
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { Button, TextArea, ago, useListMotion } from "@mini/kit";
import type { RemoteCommandResult } from "../protocol";
import { newCmdId } from "../runcard";
import { TEAM_REPLY_MAX, entrySays, entryWhere, lockedSays, type TeamDigest, type TeamEntry, type TeamPress, type TeamWire } from "../teamcard";
import { useKept } from "./kept";

export interface TeamCardsProps {
  /** What the computer publishes; null while nothing waits. */
  digest: TeamDigest | null;
  /** The link to the computer is up now. */
  online: boolean;
  send(params: TeamWire): Promise<RemoteCommandResult>;
  haptic?(): void;
  /** Test hook: a press's id. */
  newId?: () => string;
}

const NOT_TAKEN = "Your computer did not take that. Try again.";
/** It was paired with less than full access. */
const MAY_NOT = "This phone may not do that. Connect it again with full access to answer from it.";

export function TeamCards({ digest, online, send, haptic, newId = newCmdId }: TeamCardsProps) {
  /** The last press and what the link said of it. What the computer did comes in the digest. */
  const [mine, setMine] = useKept<{ cmd: string; item: string; say: string } | null>("team:press", null);
  const latest = useRef(""), box = useRef<HTMLElement>(null);
  /** The reply being written. The entry is kept with it: it may leave the list meanwhile, and the words must not go with it. */
  const [draft, setDraft] = useKept<{ entry: TeamEntry; text: string } | null>("team", null);
  /** The words of each reply that was begun, for when another one is written first. */
  const [begun, setBegun] = useKept<Readonly<Record<string, string>>>("team:begun", {});
  const write = (entry: TeamEntry, text: string) => { setBegun((all) => ({ ...all, [entry.id]: text })); setDraft({ entry, text }); };
  const letGo = () => { if (draft) setBegun(({ [draft.entry.id]: _, ...rest }) => rest); setDraft(null); };
  // One that was answered leaves, and the rest close up. One that a teammate hands over meanwhile moves nothing.
  useListMotion(box, digest?.items.map((e) => e.id) ?? []);
  const last = digest?.last && digest.last.cmd === mine?.cmd ? digest.last : null;
  /** The press the computer answered. It stays answered when its words go from the digest: another phone was pressed, or the person is somewhere else. */
  const answered = useRef("");
  if (last) answered.current = last.cmd;
  const said = online ? mine?.say || last?.say || "" : "Waiting for your computer.";
  // The reply is on its way to the teammate: the box has done its work.
  const done = last?.ok && draft && mine?.item === draft.entry.id ? last.cmd : "";
  useEffect(() => { if (done) letGo(); }, [done]);
  // The computer sends nothing once nothing waits: what is being written stays all the same.
  const writing = digest?.locked ? null : draft, count = digest?.count ?? 0, waits = digest?.items ?? [];
  if (!writing && (!digest || (!count && !said))) return null;
  const press = (e: TeamEntry, what: TeamPress, more: Pick<TeamWire, "text" | "picks"> = {}) => {
    if (!online) return;
    haptic?.();
    const cmd = newId();
    latest.current = cmd;
    // Asking who reads a reply is not an answer to wait for: what comes of it is in the entry.
    setMine({ cmd, item: what === "look" ? "" : e.id, say: "" });
    const failed = (say: string) => setMine((m) => (m?.cmd === cmd ? { cmd, item: "", say } : m));
    void send({ team: 1, item: e.id, press: what, ...more, cmd }).then((r) => { if (!r.ok) failed(r.error?.code === "forbidden" ? MAY_NOT : r.error?.message ?? NOT_TAKEN); }, () => failed(NOT_TAKEN));
  };
  const items = writing && !waits.some((e) => e.id === writing.entry.id) ? [writing.entry, ...waits] : waits;
  return (
    <section ref={box} class="deck-sec tm" aria-labelledby="team-h">
      <h2 id="team-h" class="m-h">From your team</h2>
      {digest?.locked && count > 0 && <p>{lockedSays(count)}</p>}
      {items.map((e) => {
        // Sent, and not answered yet by the computer.
        const busy = mine?.item === e.id && latest.current === mine.cmd && answered.current !== mine.cmd;
        return (
          <article key={e.id} data-flip-key={e.id} class="tm-one" aria-label={`${entrySays(e)}: ${entryWhere(e)}`} aria-busy={busy || undefined}>
            <span class="tm-who"><span>{entrySays(e)}</span>{e.kind !== "join" && e.at > 0 && <span class="num">{ago(e.at)}</span>}</span>
            <strong class="tm-what">{entryWhere(e)}</strong>
            {e.words && <p class="tm-words">{e.words}</p>}
            {e.over && <p class="tm-sees">{e.over}</p>}
            {e.pick && writing?.entry.id !== e.id && <Picks key={e.pick.answers.join("\n")} who={e.who} pick={e.pick} off={!online || busy} send={(picks) => press(e, "pick", { picks })} />}
            {writing?.entry.id === e.id ? (
              <Reply entry={e} text={writing.text} off={!online || busy} busy={busy} type={(text) => write(e, text)} cancel={letGo} send={() => press(e, "answer", { text: writing.text.trim() })} />
            ) : (
              <div class="pp-acts">
                {(e.kind === "said" ? [
                  e.back && ["back", "Give back"], e.take && ["take", e.back ? "I still have this" : "I have this"], e.good && ["good", "Looks good"], e.nod && ["nod", e.nod], e.reply && ["look", "Reply"], e.read && ["later", "Mark read"],
                ] : [
                  e.reply && ["reply", "On it"], ["open", e.kind === "join" ? "Join on computer" : "Open on computer"], ["later", e.kind === "done" ? "OK" : "Not now"],
                ]).map((b) => b && (
                  <button key={b[0]} type="button" class="tb-btn" disabled={!online || busy} onClick={() => { if (b[0] === "look") write(e, begun[e.id] ?? ""); press(e, b[0] as TeamPress); }}>{b[1]}</button>
                ))}
              </div>
            )}
          </article>
        );
      })}
      {!digest?.locked && count > waits.length && <p>{count - waits.length} more on your computer.</p>}
      <p class="pp-said" role="status">{said}</p>
    </section>
  );
}

/** The answers of a teammate's question. One is sent when it is pressed; where several may be picked they are chosen first and sent together. */
function Picks({ who, pick, off, send }: { who: string; pick: NonNullable<TeamEntry["pick"]>; off: boolean; send(picks: number[]): void }) {
  const [chosen, choose] = useState<readonly number[]>([]), id = useId();
  const press = (i: number) => (pick.several ? choose(chosen.includes(i) ? chosen.filter((x) => x !== i) : [...chosen, i].sort((a, b) => a - b)) : send([i]));
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset has a frame and a legend of its own
    <div class="tm-pick" role="group" aria-label={`Answers to ${who}`} aria-describedby={id}>
      <div class="pp-acts">
        {pick.answers.map((a, i) => <button key={a} type="button" class={`tb-btn${chosen.includes(i) ? " on" : ""}`} aria-pressed={pick.several ? chosen.includes(i) : undefined} disabled={off} onClick={() => press(i)}>{a}</button>)}
      </div>
      <p class="tm-sees" id={id}>{pick.several && "Pick one or several. "}Everyone in {pick.sees} sees who picked what.</p>
      {pick.several && <Button kind="primary" disabled={off || !chosen.length} onClick={() => send([...chosen])}>Send answer</Button>}
    </div>
  );
}

/** The box a reply is written in, with who will read it. */
function Reply({ entry, text, off, busy, type, cancel, send }: { entry: TeamEntry; text: string; off: boolean; busy: boolean; type(text: string): void; cancel(): void; send(): void }) {
  const box = useRef<HTMLFormElement>(null);
  useEffect(() => { box.current?.querySelector("textarea")?.focus(); }, []);
  const ready = !off && !entry.closed && !!text.trim();
  return (
    <form ref={box} class="tm-reply" onSubmit={(e) => { e.preventDefault(); if (ready) send(); }} onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); cancel(); } }}>
      <TextArea label={`Reply to ${entry.who}`} rows={3} value={text} maxLength={TEAM_REPLY_MAX} disabled={busy || !!entry.closed} onInput={type} />
      <p>{entry.closed ?? entry.reads ?? "Checking who can read it"}</p>
      <div class="ms-do">
        <Button kind="ghost" onClick={cancel} disabled={busy}>Cancel</Button>
        <Button type="submit" kind="primary" busy={busy} disabled={!ready}>Send</Button>
      </div>
    </form>
  );
}
