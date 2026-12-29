// "Move to…" on another app's date that may be moved from here (appDates.ts): the day, and for one with a time the time as well. The
// same as dragging it, for the month, the agenda, the keyboard and a touch screen.
import { Button, DateField, Dialog, TimeField } from "@mini/kit";
import { useState } from "preact/hooks";
import { moveFields, putAt } from "./appDates";
import type { PutAt } from "./appDates";
import { dayOfInput } from "./form";
import { dayFromKey, minuteOfDay } from "./model";
import { isTimed, overlayApp, type OverlayItem } from "./overlays";

export function MoveDateDialog({ item, onMove, onClose }: { item: OverlayItem; onMove: (to: PutAt) => void; onClose: () => void }) {
  const from = isTimed(item) ? putAt(dayFromKey(item.day) ?? item.start, minuteOfDay(item.start)) : { day: item.day };
  const [day, setDay] = useState(from.day), [time, setTime] = useState(from.time ?? ""), [tried, setTried] = useState(false);
  const at = dayOfInput(day), noDay = at === null || new Date(at).getFullYear() < 1900, noTime = isTimed(item) && !/^\d{2}:\d{2}/.test(time);
  const to: PutAt | null = noDay || noTime ? null : { day, ...(isTimed(item) ? { time: time.slice(0, 5) } : {}) };
  const same = to?.day === from.day && to.time === from.time;
  const late = !!to && !same && !moveFields(item, to);
  const go = () => { setTried(true); if (!to || late) return; onClose(); if (!same) onMove(to); };
  return (
    <Dialog title="Move to another day" sub={item.title} width={360} onClose={onClose}
      footer={<><span class="grow" /><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={go}>Move</Button></>}>
      <form onSubmit={(e) => { e.preventDefault(); go(); }}>
        <div class="date-move">
          <DateField label={item.until ? "First day" : "Day"} value={day} onInput={setDay} error={tried && noDay ? "Choose a real day." : undefined} />
          {isTimed(item) && <TimeField label="Time" value={time} onInput={setTime} error={tried && noTime ? "Choose a time." : late ? "It would run past midnight." : undefined} />}
        </div>
        <p class="ad-by">{`The date changes in ${overlayApp(item)}${item.move && "record" in item.move ? ", for everyone who uses it" : ""}.`}</p>
        {/* Enter in a field moves it, as the button does. */}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
