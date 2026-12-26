// "Your team" on the paired phone: who is here now, and a direct message to one of them or to anybody else there. While
// a shared item is in front on the computer, one who is here can be asked to look at it. One row until it is
// pressed. Only on a paired phone. The computer sends the message. The pure part is ../mates.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Field, TextArea } from "@mini/kit";
import { MATES_MAX, MATES_TEXT_MAX, hereSays, type Mate, type MatesDigest, type MatesWire } from "../mates";
import type { RemoteCommandResult } from "../protocol";
import { newCmdId } from "../runcard";
import { usePress } from "./usePress";
import { useKept } from "./kept";

export interface MatesProps {
  /** What the computer publishes; null when there is no team in front. */
  digest: MatesDigest | null;
  /** The link to the computer is up now. */
  online: boolean;
  send(params: MatesWire): Promise<RemoteCommandResult>;
  haptic?(): void;
  /** Test hook: a press's id. */
  newId?: () => string;
}

/** It was paired with less than full access. */
const MAY_NOT = "This phone may not do that. Connect it again with full access to reach your team from it.";
/** With more people than this, a name is quicker to type than to look for. */
const FIND_FROM = 8;

export function Mates({ digest, online, send, haptic, newId = newCmdId }: MatesProps) {
  const [open, setOpen] = useKept("mates:open", false);
  const [find, setFind] = useState("");
  /** Whom the message is for, kept with the place: the same words must not go to somebody of another team. */
  const [to, setTo] = useKept<{ place: string; mate: Mate } | null>("mates:to", null);
  const [text, setText] = useKept("mates", "");
  const [looking, setLooking] = useKept("mates:look", "");
  const box = useRef<HTMLElement>(null);
  const { busy, done, said, press } = usePress({ card: "mates", last: digest?.last, online, newId, mayNot: MAY_NOT });
  const place = digest?.place ?? "";
  const mate = to && to.place === place ? to.mate : null;
  useEffect(() => { if (done && done !== looking) { setOpen(false); setTo(null); setText(""); setFind(""); } }, [done]);
  // What was pressed is gone: focus goes to what took its place.
  const step = !open ? "rest" : mate ? "write" : "pick", was = useRef(step);
  useEffect(() => {
    if (was.current === step) return;
    was.current = step;
    box.current?.querySelector<HTMLElement>(step === "write" ? ".mt-ask button, textarea" : "button:not(:disabled)")?.focus({ preventScroll: true });
  }, [step]);
  if (!digest) return null;

  const off = !online || busy;
  /** Not everybody could be read, which another try may mend. */
  const short = digest.read === "part" && digest.people.length < MATES_MAX;
  const show = () => {
    haptic?.();
    setOpen(true);
    // Each time: someone may have joined or left since the computer last looked.
    if (online) press((cmd) => { setLooking(cmd); return send({ mates: 1, place, cmd, press: "look" }); });
  };
  const words = text.trim(), q = find.trim().toLowerCase();
  const write = () => {
    if (off || !mate || !words) return;
    haptic?.();
    press((cmd) => send({ mates: 1, place, cmd, press: "write", to: mate.id, text: words }));
  };
  // As the computer has it now, not as it was when the name was pressed: what they have open, and what they can be asked to look at.
  const now = mate ? digest.people.find((p) => p.id === mate.id) : undefined, theirs = now?.at, item = now?.ask ? digest.item : undefined;
  const line = theirs && now?.line.startsWith(theirs.title) ? "" : (now ?? mate)?.line;
  const together = (what: "ask" | "go", id: string) => {
    if (off || !mate) return;
    haptic?.();
    press((cmd) => send({ mates: 1, place, cmd, press: what, to: mate.id, item: id }));
  };
  /** Whom the computer follows, and one press to start or stop that. */
  const led = digest.people.find((p) => p.id === digest.follows);
  const lead = (to?: Mate) => {
    if (off) return;
    haptic?.();
    press((cmd) => send({ mates: 1, place, cmd, ...(to ? { press: "follow", to: to.id } : { press: "stop" }) }));
  };
  const ledRow = led && (
    <div class="mt-ask">
      <p id="mt-led">Your computer follows <strong>{led.name}</strong>.</p>
      <Button describedBy="mt-led" onClick={() => lead()} disabled={off}>Stop following</Button>
    </div>
  );
  const people = q ? digest.people.filter((p) => p.name.toLowerCase().includes(q)) : digest.people;
  const back = () => { if (mate) setTo(null); else { setOpen(false); setFind(""); } };
  return (
    <section class="deck-sec ms mt" aria-labelledby="mt-h" ref={box} onKeyDown={(e) => { if (open && e.key === "Escape" && !e.isComposing) { e.stopPropagation(); back(); } }}>
      <div class="ms-top">
        <div>
          <h2 id="mt-h" class="m-h">Your team</h2>
          {!open && <p class="mt-here">{hereSays(digest.people)}</p>}
        </div>
        {!mate && <button type="button" class="tb-btn" aria-expanded={open} disabled={!open && !online} onClick={open ? back : show}>{open ? "Close" : "Write to someone"}</button>}
      </div>
      {!open && ledRow}
      {open && (mate ? (
        <>
        {theirs && (
          <div class="mt-ask">
            <p id="mt-go">{mate.name} has <strong>{theirs.title}</strong> open.</p>
            <Button describedBy="mt-go" onClick={() => together("go", theirs.id)} disabled={off}>Open it on your computer</Button>
          </div>
        )}
        {item && (
          <div class="mt-ask">
            <p id="mt-ask">You have <strong>{item.title}</strong> open on your computer.{item.shows && ` ${mate.name} will see that.`}</p>
            <Button describedBy="mt-ask" onClick={() => together("ask", item.id)} disabled={off}>Ask {mate.name} to look at it with you</Button>
          </div>
        )}
        {led?.id === mate.id ? ledRow : now?.here && (
          <div class="mt-ask">
            <p id="mt-lead">Your computer can open what {mate.name} opens, as they go.</p>
            <Button describedBy="mt-lead" onClick={() => lead(mate)} disabled={off}>Follow {mate.name} on your computer</Button>
          </div>
        )}
        <form class="ms-form" onSubmit={(e) => { e.preventDefault(); write(); }}>
          <TextArea label={`Message to ${mate.name}`} rows={3} value={text} maxLength={MATES_TEXT_MAX} disabled={busy} onInput={setText} />
          <p>{line ? `${line}. ` : ""}Only {mate.name} can read it.</p>
          <div class="ms-do">
            <Button kind="ghost" onClick={back} disabled={busy}>Back</Button>
            <Button type="submit" kind="primary" busy={busy} disabled={off || !words}>Send</Button>
          </div>
        </form>
        </>
      ) : (
        <>
          {digest.people.length > FIND_FROM && <Field label="Find someone" value={find} onInput={setFind} />}
          <ul class="mt-list" aria-label={digest.where ? `People in ${digest.where}` : "People"}>
            {people.map((p) => (
              <li key={p.id}>
                <button type="button" class="mt-one" onClick={() => { haptic?.(); setTo({ place, mate: p }); }}>
                  <Avatar name={p.name} size={28} />
                  <span><strong>{p.name}</strong>{p.line && <span class="mt-line">{p.line}</span>}</span>
                </button>
              </li>
            ))}
          </ul>
          {q && !people.length && <p class="mt-line">Nobody here by that name.</p>}
          {!digest.people.length && digest.read !== "some" && <p class="mt-line">Nobody else is in {digest.where || "this workspace"} yet.</p>}
          {digest.read === "part" && !busy && <p class="mt-line">{short ? "Not everyone could be read. Close this and open it again to try once more." : `The first ${MATES_MAX} people are listed.`}</p>}
          {busy && digest.read !== "all" && <p class="mt-line">Reading who else is there</p>}
        </>
      ))}
      <p class="pp-said" role="status">{[said, digest.heard].filter(Boolean).join(" ")}</p>
    </section>
  );
}
