// The day it is where the person is, followed while Notes is open: it turns at midnight, after the computer slept through one, and
// when the clock or the time zone changes. Timers stand still while a computer sleeps, so the day is looked at again each minute
// (a comparison of two words, only while Notes is seen and `on`) and whenever the person comes back.
import { frameHidden, onFrameHidden } from "@mini/kit";
import { useEffect, useState } from "preact/hooks";
import { dayOf, untilTomorrow } from "./model";

const LOOK_MS = 60_000;

export function useLocalDay(on: boolean): string {
  const [day, setDay] = useState(() => dayOf(new Date()));
  useEffect(() => {
    if (!on) return;
    let timer = 0;
    const look = () => {
      window.clearTimeout(timer);
      const now = new Date();
      setDay(dayOf(now));
      if (!frameHidden()) timer = window.setTimeout(look, Math.min(LOOK_MS, untilTomorrow(now) + 50));
    };
    look();
    const off = onFrameHidden(look);
    window.addEventListener("focus", look); document.addEventListener("visibilitychange", look);
    return () => { window.clearTimeout(timer); off(); window.removeEventListener("focus", look); document.removeEventListener("visibilitychange", look); };
  }, [on]);
  return day;
}
