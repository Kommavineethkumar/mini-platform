import { NumberField } from "@mini/kit";
import { useState } from "preact/hooks";
import "./planweek/planweek.css";

const whole = (minutes: number | null) => minutes !== null && minutes >= 60 && minutes % 60 === 0;
/** How long an item takes, kept in minutes and typed in minutes or hours, whichever the person counts in. One of two hours or more opens in hours. */
export function LengthField({ minutes, error, onInput }: { minutes: number | null; error?: string; onInput: (minutes: number | null) => void }) {
  const [unit, setUnit] = useState<"Minutes" | "Hours">(whole(minutes) && Number(minutes) > 60 ? "Hours" : "Minutes");
  // A length that is not whole hours, such as one read from the title, is shown in minutes.
  const hours = unit === "Hours" && (minutes === null || whole(minutes));
  return <div class="length-field"><NumberField label={hours ? "Hours" : "Minutes"} min={1} value={hours && minutes !== null ? minutes / 60 : minutes} error={error} onInput={v => onInput(v === null ? null : hours ? Math.round(v * 60) : v)}/>
    <select aria-label="Count the length in" value={hours ? "Hours" : "Minutes"} onChange={e => {
      const to = e.currentTarget.value === "Hours" ? "Hours" : "Minutes";
      setUnit(to);
      // The number stays in hours that are whole: 90 minutes become 2 hours.
      if (to === "Hours" && minutes !== null && !whole(minutes)) onInput(Math.max(1, Math.ceil(minutes / 60)) * 60);
    }}><option value="Minutes">min</option><option value="Hours">h</option></select></div>;
}
