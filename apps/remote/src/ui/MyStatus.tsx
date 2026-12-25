// "Your status" on the paired phone: what the person's team sees of how things are with them. One button until it is pressed, as on the
// computer (ui/shell/src/frame/MyStatus.tsx). Only on a paired phone. The computer writes it. The pure part is ../mystatus.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Chip, ChipGroup, Field, Select, useMakesRoom } from "@mini/kit";
import { MYSTATUS_TEXT_MAX, type StatusDigest, type StatusPress, type StatusUntil, type StatusWire } from "../mystatus";
import type { RemoteCommandResult } from "../protocol";
import { newCmdId } from "../runcard";
import { usePress } from "./usePress";
import { useKept } from "./kept";

export interface MyStatusProps {
  /** What the computer publishes; null when there is no team to tell. */
  digest: StatusDigest | null;
  /** The link to the computer is up now. */
  online: boolean;
  send(params: StatusWire): Promise<RemoteCommandResult>;
  haptic?(): void;
  /** Test hook: a press's id. */
  newId?: () => string;
}

const UNTIL: { value: StatusUntil; label: string }[] = [
  { value: "hour", label: "For an hour" }, { value: "tomorrow", label: "Until tomorrow" }, { value: "clear", label: "Until I clear it" },
];
/** It was paired with less than full access. */
const MAY_NOT = "This phone may not do that. Connect it again with full access to set your status from it.";

export function MyStatus({ digest, online, send, haptic, newId = newCmdId }: MyStatusProps) {
  const [open, setOpen] = useKept("status:open", false);
  const [text, setText] = useKept("status", "");
  const [until, setUntil] = useKept<StatusUntil>("status:until", "hour");
  const box = useRef<HTMLElement>(null);
  // `done`: said on the computer, so the form has done its work.
  const { busy, done, said, press: go } = usePress({ card: "status", last: digest?.last, online, newId, mayNot: MAY_NOT });
  useEffect(() => { if (done) { setOpen(false); setText(""); setUntil("hour"); } }, [done]);
  // The button gives way to the form, and the form to the words.
  useMakesRoom(box, open ? "form" : digest?.words ?? "", ":scope > :is(.ms-form, .ms-words, .pp-acts)");
  // The button that was pressed is gone: focus goes to what took its place, and never into the field, which would bring up the keyboard.
  const was = useRef(open);
  useEffect(() => {
    if (was.current === open) return;
    was.current = open;
    box.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [open]);
  if (!digest) return null;

  const press = (what: StatusPress) => {
    if (!online || busy) return;
    haptic?.();
    go((cmd) => send({ mystatus: 1, place: digest.place, cmd, ...what }));
  };
  const words = text.trim(), off = !online || busy;
  return (
    <section class="deck-sec ms" aria-labelledby="ms-h" ref={box}>
      <div class="ms-top">
        <h2 id="ms-h" class="m-h">Your status</h2>
        {!open && !digest.words && <button type="button" class="tb-btn" disabled={off} onClick={() => setOpen(true)}>Say how you are</button>}
      </div>
      {open ? (
        <form class="ms-form" onSubmit={(e) => { e.preventDefault(); if (words) press({ press: "say", text: words, until }); }}
          onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.stopPropagation(); setOpen(false); } }}>
          {!words && (
            <ChipGroup label="Ready ones">
              {digest.ready.map((r) => <Chip key={r.text} label={r.ends ? `${r.text}, ${r.ends}` : r.text} disabled={off} onClick={() => press({ press: "ready", text: r.text })}>{r.text}</Chip>)}
            </ChipGroup>
          )}
          <Field label="In your own words" value={text} onInput={(v) => setText([...v].slice(0, MYSTATUS_TEXT_MAX).join(""))} disabled={busy} />
          {words && <Select label="Show it" value={until} options={UNTIL} onChange={setUntil} disabled={busy} />}
          <p>{digest.who}</p>
          <div class="ms-do">
            <Button kind="ghost" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" kind="primary" busy={busy} disabled={off || !words}>Save status</Button>
          </div>
        </form>
      ) : digest.words && (
        <>
          <strong class="ms-words">{digest.words}</strong>
          <div class="pp-acts">
            <button type="button" class="tb-btn" aria-label="Change your status" disabled={off} onClick={() => setOpen(true)}>Change</button>
            <button type="button" class="tb-btn" aria-label="Clear your status" disabled={off} onClick={() => press({ press: "clear" })}>Clear</button>
          </div>
        </>
      )}
      <p class="pp-said" role="status">{said}</p>
    </section>
  );
}
