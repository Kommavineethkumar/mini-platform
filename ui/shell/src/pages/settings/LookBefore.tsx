// Settings › Appearance › Before and now: once a choice of look differs from when the page was opened, two small samples show both, and
// each changed row can be put back on its own. The choices are already in use, so Done only closes it.
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, useMakesRoom, type TextFont, type TextSize } from "@mini/kit";
import { useRowMotion } from "../common/hooks";
import { lookChanges, lookNow, putLookBack, sampleStyle, type LookChange, type LookNow } from "./lookBeforeModel";
import { settingEl } from "./SettingsUi";
import "./lookBefore.css";

function Sample({ name, style }: { name: string; style?: Record<string, string> }) {
  return (
    <figure class="lb-one">
      <figcaption>{name}</figcaption>
      <div class="lb-sample" style={style} aria-hidden="true">
        <span class="lb-tx"><span class="lb-t">Plan for Thursday</span><span class="lb-s">Edited 4 minutes ago</span></span>
        <span class="lb-btn">Share</span>
      </div>
    </figure>
  );
}

/** `font` and `textSize` are the ones the page shows, which it follows live. No size is given while Accessibility previews it and puts
 *  it back itself. */
export function LookBefore({ font, textSize = "default" }: { font: TextFont; textSize?: TextSize }) {
  const now = lookNow(font, textSize);
  const [from, setFrom] = useState<{ look: LookNow; style: Record<string, string> }>(() => ({ look: now, style: sampleStyle() }));
  const [said, setSaid] = useState("");
  const changes = lookChanges(from.look, now);
  const box = useRef<HTMLDivElement>(null);
  // The row that was put back goes; the keyboard moves to the next one, or, with none left, to that setting's own control.
  const after = useRef<string>();
  useLayoutEffect(() => {
    const id = after.current;
    after.current = undefined;
    if (!id) return;
    const next = box.current?.querySelector<HTMLElement>(".lb-row button")
      ?? settingEl(id)?.querySelector<HTMLElement>('[role="radio"][aria-checked="true"], select, button:not(.set-help-btn)');
    next?.focus({ preventScroll: true });
  });
  // The first choice brings the card and the last one put back takes it away; between them its rows come and go.
  const room = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  useMakesRoom(room, changes.length ? "card" : "");
  useRowMotion(list, changes.map((c) => c.field));
  const putBack = (c: LookChange) => { after.current = c.id; putLookBack(c.field, from.look); setSaid(`${c.title} is back to ${c.from}.`); };
  const all = () => { after.current = changes[0]?.id; for (const c of changes) putLookBack(c.field, from.look); setSaid("The look is back as it was."); };
  const done = () => { after.current = changes[0]?.id; setFrom({ look: now, style: sampleStyle() }); };
  return (
    <>
      <span class="sr-only" role="status">{said}</span>
      <div ref={room} class="lb-room">{changes.length > 0 && (
        <section class="lb" ref={box} aria-label="Before and now" data-testid="look-before">
          <div class="lb-pair"><Sample name="Before" style={from.style} /><Sample name="Now" /></div>
          <ul ref={list} class="lb-rows">
            {changes.map((c) => (
              <li key={c.field} data-flip-key={c.field} class="lb-row"><span>{c.title}</span><span class="muted">{c.from} → {c.to}</span>
                <Button size="sm" kind="ghost" label={`Put back ${c.title}`} onClick={() => putBack(c)}>Put back</Button></li>
            ))}
          </ul>
          <div class="lb-acts">
            {changes.length > 1 && <Button size="sm" onClick={all}>Put all back</Button>}
            <Button size="sm" onClick={done}>Done</Button>
          </div>
        </section>
      )}</div>
    </>
  );
}
