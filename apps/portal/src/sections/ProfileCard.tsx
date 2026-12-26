// What a person says about themselves, as others meet it: their time of day over their own twenty-four hours, a few words, what
// they can help with and the languages they speak. Only what they wrote is drawn, so an empty profile is no card at all.
import { Icon, Skeleton } from "@mini/kit";
import { useNow } from "../kitx";
import { useSession } from "../session";
import { ofPerson, type Away } from "../timeAway";
import { useTimeAway } from "../useTimeAway";
import { hourBands, saysSomething, timeThere, type Profile, type TimeThere } from "../profile";
import "./profile.css";

const DAYS = { "": "", tomorrow: ", tomorrow", yesterday: ", yesterday" } as const;

/** Their day from midnight to midnight, with their hours and where they are in it. The line above it says all of this in words. */
function DayLine({ t, hours }: { t: TimeThere; hours: Profile["hours"] }) {
  return (
    <div class="pt-prof-day" aria-hidden="true">
      <div class="pt-prof-track" data-off={t.off || undefined}>
        {hours && hourBands(hours).map((b) => <span key={b.left} class="pt-prof-band" style={{ insetInlineStart: `${b.left}%`, width: `${b.width}%` }} />)}
        <span class="pt-prof-now" style={{ insetInlineStart: `${(t.minute / 1440) * 100}%` }} />
      </div>
      <div class="pt-prof-ticks"><Icon name="moon" size={11} /><span>6</span><Icon name="sun" size={12} /><span>18</span><Icon name="moon" size={11} /></div>
    </div>
  );
}

/** The time where somebody is, and whether they are usually here at it. */
export function TimePanel({ t: at, hours, away }: { t: TimeThere; hours: Profile["hours"]; /** They have entered time away over this moment, which goes before their usual hours. */ away?: boolean }) {
  const t: TimeThere = away ? { ...at, inside: false, off: true, state: "Away now" } : at;
  const night = t.sky === "night" || t.sky === "dusk";
  return (
    <div class="pt-prof-time" data-sky={t.sky}>
      <div class="pt-prof-clock">
        <span class="pt-prof-sky" aria-hidden="true"><Icon name={night ? "moon" : "sun"} size={18} /></span>
        <div class="pt-prof-when">
          <div class="pt-prof-big num">{t.time}</div>
          <div class="pt-prof-place">{t.place}{DAYS[t.day]}{t.apart && ` · ${t.apart}`}</div>
        </div>
      </div>
      {t.state && <div class="pt-prof-state" data-in={t.inside ? "" : undefined}><Icon name={t.inside ? "check" : "clock"} size={14} /><span>{t.state}</span></div>}
      {hours && <DayLine t={t} hours={hours} />}
      {t.hours && <div class="pt-prof-hours">Usually {t.hours}, Monday to Friday{t.yours && <span> · {t.yours}</span>}</div>}
    </div>
  );
}

const Tags = ({ label, items, quiet }: { label: string; items: readonly string[]; quiet?: boolean }) => (
  <div class="pt-prof-part">
    <h3>{label}</h3>
    <ul class="pt-prof-tags">{items.map((t) => <li key={t} class={quiet ? "pt-prof-tag quiet" : "pt-prof-tag"}>{t}</li>)}</ul>
  </div>
);

export function ProfileCard({ profile: p, self, loading, away }: { away?: boolean; profile: Profile | null | undefined; self: boolean; /** Their own words are still on the way. */ loading?: boolean }) {
  const now = useNow(15_000);
  const days = useTimeAway(useSession()).data?.away;
  const t = p ? timeThere(p, now, self, undefined, ofPerson(days, p.userId)) : null;
  if (!p || (!saysSomething(p) && !t)) return null;
  return (
    <div class="pt-prof">
      {t && <TimePanel t={t} hours={p.hours} away={away} />}
      {p.about ? <p class="pt-prof-about">{p.about}</p> : loading && <Skeleton height={34} />}
      {p.help.length > 0 && <Tags label="Can help with" items={p.help} />}
      {p.languages.length > 0 && <Tags label="Speaks" items={p.languages} quiet />}
    </div>
  );
}

/** Their time in a table's row: what the clock says there, and in words whether they are usually here. */
export function TimeCell({ profile, now, self, away, days }: { away?: boolean; /** Who is away and when. */ days?: readonly Away[] | undefined; profile: Profile | undefined; now: number; self: boolean }) {
  const t = profile && timeThere(profile, now, self, undefined, ofPerson(days, profile.userId));
  if (!t) return <span class="faint">—</span>;
  return (
    <span class="pt-prof-cell" title={`${t.place}${t.apart ? ` · ${t.apart}` : ""}${away ? ". Away now" : t.state ? `. ${t.state}` : ""}`}>
      <span class="num">{t.time}</span>
      {(away || t.inside !== undefined) && <span class="pt-prof-dot" data-in={t.inside && !away ? "" : undefined}>{away ? "Away" : t.inside ? "Working hours" : "Off hours"}</span>}
    </span>
  );
}
