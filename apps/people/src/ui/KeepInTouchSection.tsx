// Keep in touch, on a person's page: when they last talked and how often the person wants to, read from that app while the page is
// on screen, or one button that adds them there. It is not here at all while that app is not. Nothing of it is stored.
import { Button, LinkButton, Skeleton, type StackToast } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useRef, useState } from "preact/hooks";
import { explain } from "../client";
import { hasOwnName, type InTouch, sentFor, sentWords } from "../core/keepintouch";
import { addThere, forgetInTouch, loadInTouch, openThere, talkedToday, wasHere } from "../keepintouch-client";
import type { Contact } from "../types";
import { dayOf } from "./days";
import { useWhileShown } from "./useWhileShown";
import { firstWord } from "./words";

/** A longer name gives way to its first word on a button. */
const NAME_FITS = 24;

/** "Last talked 5 December. Say hello every month." */
export function talkWords(w: InTouch, today: string): string {
  const last = w.talkedToday ? "You talked today." : w.last ? `Last talked ${dayOf(w.last, today)}.` : "No talk noted yet.";
  return w.rhythm ? `${last} Say hello ${w.rhythm}.` : last;
}

export interface KeepInTouchProps { contact: Contact; today: string; onSay: (text: string, o: { sub?: string; kind?: StackToast["kind"]; actions?: StackToast["actions"] }) => void }

export function KeepInTouchSection({ contact: c, today, onSay }: KeepInTouchProps) {
  const { found, read, put } = useWhileShown(JSON.stringify([c.name, c.birthday]), (o) => loadInTouch(c, o));
  const [busy, setBusy] = useState(false);
  const root = useRef<HTMLElement>(null);
  const again = () => { forgetInTouch(); read(true); };

  /** A press: what changed there shows here, and the way back is there. The button that was pressed may go, so focus stays in the section. */
  const press = async (run: () => Promise<{ who: InTouch | null; said: string; back?: string }>) => {
    if (busy) return;
    setBusy(true);
    try {
      const { who, said, back } = await run();
      if (who) put({ at: "found", who }); else again();
      onSay(said, { ...(back ? { sub: back } : {}), ...(who ? { actions: [{ label: "Open", run: () => openThere(who.id) }] } : {}) });
    } catch (e) { onSay(explain(e), { kind: "danger" }); again(); }
    finally {
      setBusy(false);
      requestAnimationFrame(() => { if (!document.activeElement || document.activeElement === document.body) root.current?.querySelector<HTMLElement>("button")?.focus(); });
    }
  };
  const talked = (id: string) => press(async () => {
    const { who, already } = await talkedToday(id);
    return already ? { who, said: "That was noted already" } : { who, said: `You talked to ${c.name} today`, back: "Noted in Keep in touch. To take it back, open it there." };
  });
  const add = () => press(async () => ({ who: (await addThere(sentFor(c, today))).who, said: `${c.name} is in Keep in touch`, back: "To take it back, delete them there." }));

  if (!hasOwnName(c) || found?.at === "away" || (!found && !wasHere())) return null;
  let line: ComponentChildren, acts: ComponentChildren = null;
  if (!found) line = <><span class="sr-only" role="status">Looking in Keep in touch</span><Skeleton width="60%" /></>;
  else if (found.at === "found") {
    const { who } = found;
    line = talkWords(who, today);
    acts = <>
      {!who.talkedToday && <Button size="sm" disabled={busy} onClick={() => void talked(who.id)}>We talked today</Button>}
      <Button size="sm" kind="ghost" onClick={() => openThere(who.id)}>Open</Button>
    </>;
  } else if (found.at === "none") {
    line = sentWords(sentFor(c, today));
    acts = <Button size="sm" disabled={busy} onClick={() => void add()}>Keep in touch with <bdi>{c.name.length > NAME_FITS ? firstWord(c.name) : c.name}</bdi></Button>;
  } else if (found.at === "unsure") {
    line = found.why === "birthday" ? <><bdi>{c.name}</bdi> is there with another birthday, so it may be someone else.</> : "Several people there have this name, so it is not clear who is meant.";
    acts = <Button size="sm" kind="ghost" onClick={() => openThere()}>Open</Button>;
  } else line = <>{found.why === "refused" ? "People is not allowed to read Keep in touch." : "Keep in touch could not be read."} <LinkButton size="inline" tone="inherit" onClick={again}>Try again</LinkButton></>;
  return (
    <section class="pp-strip" ref={root} aria-labelledby="kit-heading" data-app="keepintouch">
      <div class="pp-strip-text"><h2 class="pp-h2" id="kit-heading">Keep in touch</h2><p class="pp-quiet">{line}</p></div>
      {acts}
    </section>
  );
}
