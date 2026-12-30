// Welcome home (Labs, welcome.ts): the greeting at the top of Creative's Home, the sessions on now as tiles to hop into, and
// the deck of templates that start a session with its first cards already in their lanes.
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Icon, type CollabPeerLike } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { shortLinks } from "./CardWords";
import { dateText, KIND_ICON, KIND_LABEL, timeLeft, type Listed, type SessionList } from "./model";
import { hopFrom } from "./hop";
import { PeopleHere } from "./PeopleHere";
import { agoText, insideText, dayPart, greeting, headline, nearness, placedCards, startsText, templateSays, TEMPLATES, welcomeLab, type Template } from "./welcome";
import "./WelcomeHome.css";

/** Creative's `labsWelcome` setting, followed live; off when Creative is not hosted. */
export function useWelcomeLab(): boolean {
  const [on, setOn] = useState(() => { try { return welcomeLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(welcomeLab(s))); } catch { return undefined; } }, []);
  return on;
}

const DATE: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long" };

/** The greeting: the date, "Morning, Asha.", one sentence on what is going on, and the faces of who else is in Creative. */
export function WelcomeHero({ now, name, selfId, list, ended, here, personal, canStart }: {
  now: number; name?: string; selfId?: string; list: SessionList; ended?: ReadonlySet<string>; here: CollabPeerLike[]; personal: boolean; canStart: boolean;
}) {
  const hour = new Date(now).getHours();
  const part = dayPart(hour);
  const names = here.map((p) => p.name);
  return (
    <section class={`welcome-hero ${part}`} data-daypart={part} aria-label="Welcome">
      <div class="welcome-words">
        <p class="welcome-date"><Icon name={part === "night" || part === "dusk" ? "moon" : "sun"} size={12} />{dateText(now, DATE)}</p>
        <h2 class="welcome-hello">{greeting(hour, name)}</h2>
        <p class="welcome-line" aria-live="polite">{headline(list, now, names, personal, selfId, canStart, ended)}</p>
        {here.length > 0 && (
          <div class="welcome-here">
            <PeopleHere peers={here} max={5} />
            <span class="muted">{here.length === 1 ? "in Creative now" : `${here.length} in Creative now`}</span>
          </div>
        )}
      </div>
      {/* Three cards in the kinds' colours drift in the corner: the welcome's picture, never a control. */}
      <div class="welcome-drift" aria-hidden="true">
        <span class="drift-card brainstorm"><Icon name={KIND_ICON.brainstorm} size={16} /></span>
        <span class="drift-card meeting"><Icon name={KIND_ICON.meeting} size={16} /></span>
        <span class="drift-card build"><Icon name={KIND_ICON.build} size={16} /></span>
      </div>
    </section>
  );
}

/** The sessions on now, each a tile to hop into: the live mark and time left, the title, who started it, the kind. */
export function LiveTiles({ rows, fresh = [], inside = [], insideCount, now, onOpen, here }: {
  rows: readonly Listed[];
  /** Sessions with no time someone made a few minutes ago: shown after the ones on now, as "Just started". */
  fresh?: readonly Listed[];
  /** Sessions people are inside though their time is not now: shown last, as "People inside". */
  inside?: readonly Listed[];
  insideCount?: ReadonlyMap<string, number>;
  now: number; onOpen: (row: Listed) => void;
  /** Who is in each session, for the live activity work to fill in (faces, a count); nothing by default. */
  here?: (row: Listed) => ComponentChildren;
}) {
  type Mode = "live" | "fresh" | "inside";
  const all: { row: Listed; mode: Mode }[] = [
    ...rows.map((row) => ({ row, mode: "live" as const })), ...fresh.map((row) => ({ row, mode: "fresh" as const })),
    ...inside.map((row) => ({ row, mode: "inside" as const })),
  ];
  if (all.length === 0) return null;
  return (
    <section class={`live-tiles${all.length === 1 ? " one" : ""}`} aria-label="On now">
      <h2 class="sr-only">On now</h2>
      <ul>
        {all.map(({ row, mode }, i) => {
          const left = mode === "fresh" ? agoText(row.at, now)
            : mode === "inside" ? insideText(insideCount?.get(row.session) ?? 1)
            : row.ends !== undefined ? timeLeft(row.ends, now) : "";
          return (
            <li key={row.session} class={`live-tile ${row.kind}${mode === "live" ? "" : ` ${mode}`}`} data-session={row.session} style={{ "--i": i }}>
              <button type="button" class="live-tile-open session-open" aria-label={`Hop into ${shortLinks(row.title)}`} onClick={(e) => { hopFrom((e.currentTarget as Element).closest(".live-tile")); onOpen(row); }}>
                <span class="live-tile-top">
                  <span class="live-mark"><span class="live-dot" aria-hidden="true" />{mode === "fresh" ? "Just started" : mode === "inside" ? "People inside" : "Live"}</span>
                  {left && <span class="live-left">{left}</span>}
                </span>
                <span class="live-tile-title">{shortLinks(row.title)}</span>
                <span class="live-tile-meta">
                  <span class="kind-chip"><Icon name={KIND_ICON[row.kind]} size={12} />{KIND_LABEL[row.kind]}</span>
                  <span class="muted">Started by {row.by.name}</span>
                </span>
                {here && <span class="live-tile-here">{here(row)}</span>}
                <span class="live-tile-go" aria-hidden="true">Hop in<Icon name="right" size={12} /></span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The sessions starting within 12 hours, each a tile whose ring fills over the last hour before it starts. Inside five
 * minutes the tile wakes up; it can be opened early, so people can gather before the time.
 */
export function SoonTiles({ rows, now, onOpen }: { rows: readonly Listed[]; now: number; onOpen: (row: Listed) => void }) {
  if (rows.length === 0) return null;
  return (
    <section class="soon-tiles" aria-label="Starting soon">
      <h2>Starting soon</h2>
      <ul>
        {rows.map((row, i) => {
          const starts = row.starts ?? now;
          const near = nearness(starts, now);
          const imminent = starts - now <= 5 * 60_000;
          return (
            <li key={row.session} class={`soon-tile ${row.kind}${imminent ? " imminent" : ""}`} data-session={row.session} style={{ "--i": i, "--near": near.toFixed(3) }}>
              <button type="button" class="soon-tile-open session-open" aria-label={`Open ${shortLinks(row.title)} early, starts ${startsText(starts, now)}`} onClick={(e) => { hopFrom((e.currentTarget as Element).closest(".soon-tile")); onOpen(row); }}>
                <span class="soon-ring" aria-hidden="true"><Icon name={KIND_ICON[row.kind]} size={14} /></span>
                <span class="soon-words">
                  <span class="soon-when">Starts {startsText(starts, now)}</span>
                  <span class="soon-title">{shortLinks(row.title)}</span>
                  <span class="muted">{KIND_LABEL[row.kind]} · {row.by.name}</span>
                </span>
                <span class="soon-go" aria-hidden="true">Open early</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** One template: a small deck of the cards it starts with. Pointing at it (or the keyboard on it) fans the cards out. */
function TemplateCard({ t, disabled, picked, onPick }: { t: Template; disabled: boolean; picked: boolean; onPick: (t: Template, from: HTMLButtonElement) => void }) {
  const cards = placedCards(t);
  return (
    <li class={`tpl ${t.kind}${picked ? " picked" : ""}`} data-template={t.id}>
      <button type="button" class="tpl-open" disabled={disabled} aria-label={`Start ${t.name}`} aria-describedby={`tpl-says-${t.id}`}
        onClick={(e) => onPick(t, e.currentTarget as HTMLButtonElement)}>
        <span class="tpl-deck" aria-hidden="true">
          {cards.slice(0, 3).map((c, i) => <span key={`${i}-${c.text}`} class="tpl-card" style={{ "--n": i }}>{c.text}</span>)}
        </span>
        <span class="tpl-name">{t.name}</span>
        <span class="tpl-line muted">{t.line}</span>
        <span id={`tpl-says-${t.id}`} class="sr-only">{templateSays(t)}</span>
      </button>
    </li>
  );
}

/** The deck of templates: one press starts a session with its first cards already in their lanes. */
export function TemplateDeck({ disabled, personal, place, onPick }: {
  disabled: boolean; personal: boolean; place: string; onPick: (t: Template, from: HTMLButtonElement) => void;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => { if (!disabled) setPicked(null); }, [disabled]);
  return (
    <section class="templates" aria-label="Start from a template">
      <h2>Start from a template</h2>
      <ul class="tpl-row">
        {TEMPLATES.map((t) => (
          <TemplateCard key={t.id} t={t} disabled={disabled} picked={picked === t.id} onPick={(tt, from) => { setPicked(tt.id); onPick(tt, from); }} />
        ))}
      </ul>
      <p class="tpl-who muted">{personal ? "Sessions here stay on this device." : `Everyone ${place} sees a new session here and can hop in.`}</p>
    </section>
  );
}
