// The calendar's place and what it shows: the month, the day that is open and the one the keyboard is on. App keeps it, so going to a
// bill, or to another way of looking, and back finds the calendar as it was. The month is read again with every change to a bill.
import { homeWeek } from "@mini/types/region";
import { useEffect, useState } from "preact/hooks";
import { boundsOf, within } from "./calendar";
import { lastDayOf, monthOf } from "./days";
import type { DueDays } from "./dueDays";
import type { PaymentsOut } from "./payments";
import { bills, explain } from "./useBills";

const ROOMY = "(min-width: 1080px)";
/** Whether a day can open beside the calendar and leave the grid room for names. */
export function useRoomy(): boolean {
  const [roomy, setRoomy] = useState(() => matchMedia(ROOMY).matches);
  useEffect(() => {
    const m = matchMedia(ROOMY), on = () => setRoomy(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return roomy;
}

export type MonthData = PaymentsOut & Partial<DueDays>;
export interface Calendar {
  month: string; today: string; first: number; bounds: { first: string; last: string };
  /** The day that is open. */ day: string | null;
  /** The day that has the grid's one tab stop. */ at: string;
  /** Null while the month is being read. */ data: MonthData | null; error: string;
  /** To another month, with the keyboard on `at` of it. An open day closes. */ go: (month: string, at?: string) => void;
  open: (day: string | null) => void; move: (day: string) => void; retry: () => void;
}

/** `on`: the calendar is in front. */
export function useCalendar(on: boolean, today: string, version: number): Calendar {
  const [place, setPlace] = useState<{ month: string; day: string | null; at: string } | null>(null);
  const [read, setRead] = useState<{ month: string; data: MonthData } | null>(null), [since, setSince] = useState<string>();
  const [error, setError] = useState(""), [tries, setTries] = useState(0);
  // Until the person goes somewhere it is this month, also when the month turns while Bills is open.
  const { month, day, at } = place ?? { month: monthOf(today), day: null, at: today };
  useEffect(() => {
    if (!on || !version) return;
    let live = true;
    bills.call("bills.payments.v1", { from: `${month}-01`, to: lastDayOf(month), byDueDay: true }).then((data) => { if (live) { setRead({ month, data }); setSince(data.since); setError(""); } }, (e) => { if (live) setError(explain(e)); });
    return () => { live = false; };
  }, [on, month, today, version, tries]);
  // Another workspace has other bills: nothing of the last one stays.
  useEffect(() => { if (!version) { setPlace(null); setRead(null); setSince(undefined); setError(""); } }, [version]);
  const bounds = boundsOf(since, today);
  return {
    month, day, at, today, first: homeWeek().first, bounds, error, data: read?.month === month ? read.data : null,
    go: (to, on_) => { const next = within(on_ ?? (to === monthOf(today) ? today : `${to}-01`), bounds); setPlace({ month: monthOf(next), day: null, at: next }); },
    open: (d) => setPlace({ month: d ? monthOf(d) : month, day: d, at: d ?? at }),
    move: (d) => setPlace((p) => ({ month: monthOf(d), day: p?.day && monthOf(p.day) === monthOf(d) ? p.day : null, at: d })),
    retry: () => setTries((n) => n + 1),
  };
}
