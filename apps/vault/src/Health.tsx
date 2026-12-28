// "Password health": how the saved passwords stand, on the page as one line (HealthStrip), in full above the list of what to do
// (HealthHead, over Tidy.tsx), and as a small mark on a login (StrengthMark). The rules are in healthCore.ts.
import { Button, Chip, Disclosure, Icon, type IconName } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { itemLine, type Item } from "./core";
import { countWords, headline, STRENGTH, WHY, type Overall, type Rated, type Standing, type Tone } from "./healthCore";
import "./health.css";

/** What is known: being read, read, or not to be had just now. */
export type HealthState = "reading" | "failed" | Overall;
const isOverall = (state: HealthState): state is Overall => typeof state === "object";

/** The score as a ring. What it says is said in words beside it, so it is left out for screen readers. */
function Ring({ size, stroke, score, tone, badge, children }: { size: number; stroke: number; score: number | null; tone: Tone | "none"; /** A tick on its edge: nothing to change. */ badge?: boolean; children: ComponentChildren }) {
  const r = (size - stroke) / 2, around = 2 * Math.PI * r;
  return <span class="health-ring" data-tone={tone} style={{ width: `${size}px`, height: `${size}px` }} aria-hidden="true">
    <svg aria-hidden="true" width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
      <circle class="health-track" cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} />
      {!!score && <circle class="health-arc" cx={size / 2} cy={size / 2} r={r} fill="none" stroke-width={stroke} stroke-linecap="round"
        stroke-dasharray={`${around} ${around}`} stroke-dashoffset={around * (1 - score / 100)} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
    </svg>
    <span class="health-in">{children}</span>
    {badge && <span class="health-badge"><Icon name="check" size={14} stroke={2.4} /></span>}
  </span>;
}

/** On the page, over the list: how things stand, and the way in. */
export function HealthStrip({ state, onOpen }: { state: HealthState; onOpen: () => void }) {
  const known = isOverall(state), good = known && state.score === 100;
  const line = known ? (good ? `${state.logins} ${state.logins === 1 ? "login" : "logins"} checked, nothing to change` : countWords(state.counts)) : state === "reading" ? "Checking your passwords…" : "See what is worth a look";
  return <button type="button" class="health-strip" data-tone={known ? state.tone : "none"} onClick={onOpen}>
    <Ring size={38} stroke={4} score={known ? state.score : null} tone={known ? state.tone : "none"}>{good ? <Icon name="check" size={16} /> : known ? state.score : <Icon name="shield" size={15} />}</Ring>
    <span class="item-text"><strong>Password health{known && <span class="sr-only">: {state.score} of 100</span>}</strong><small>{line}</small></span>
    <Icon name="right" size={14} />
  </button>;
}

const PARTS: [Standing, string, IconName][] = [["weak", "Weak", "warn"], ["shared", "Used more than once", "copy"], ["old", "Old", "clock"], ["fine", "Fine", "check"]];

/** The top of the page: the score, what makes it up, and what a fix did to it. */
export function HealthHead({ state, gained, onGo, onRetry }: {
  state: HealthState;
  /** Points up since Vault was opened. */
  gained: number;
  /** To the part of the list that a count is about. */
  onGo: (part: Standing) => void;
  onRetry: () => void;
}) {
  if (!isOverall(state)) return <div class="health-head" data-tone="none">
    <Ring size={112} stroke={9} score={null} tone="none"><Icon name="shield" size={34} /></Ring>
    <div class="health-say" role="status">
      <h3>{state === "reading" ? "Checking your passwords" : "The passwords could not be checked"}</h3>
      <p>{state === "reading" ? "Mini rates them where they are kept. They never leave the vault." : "There is no score just now. What Vault can tell without it is below."}</p>
      {state === "failed" && <div class="change-actions"><Button size="sm" icon="refresh" onClick={onRetry}>Check again</Button></div>}
    </div>
  </div>;
  const { score, tone, counts, logins, unread } = state;
  const parts = PARTS.filter(([part]) => counts[part] > 0);
  return <div class="health-head" data-tone={tone}>
    <Ring size={112} stroke={9} score={score} tone={tone} badge={score === 100}>
      <span class="health-score">{score}</span>
      <span class="health-of">of 100</span>
    </Ring>
    <div class="health-say">
      <div role="status">
        <h3>{headline(state)}<span class="sr-only">. Score: {score} of 100.</span></h3>
        <p>{score === 100 ? `${logins} ${logins === 1 ? "login" : "logins"} checked. None is weak, used more than once or old. New ones are checked as you save them.` : counts.weak + counts.shared ? "The first one below matters most. The score goes up with each one you change." : "They are strong, so there is no hurry."}
          {unread > 0 && ` ${unread} could not be read.`}</p>
      </div>
      {gained > 0 && <Chip size="sm" tone="ok" icon="up">{`Up ${gained} since you opened Vault`}</Chip>}
      {score < 100 && <><div class="health-bar" aria-hidden="true">{parts.map(([part]) => <span key={part} data-part={part} style={{ flexGrow: counts[part] }} />)}</div>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit takes the list role off a list drawn without bullets */}
      <ul class="health-parts" role="list">{parts.map(([part, name, icon]) => <li key={part}>
        <button type="button" data-part={part} title={`Go to: ${name.toLowerCase()}`} onClick={() => onGo(part)}><Icon name={icon} size={13} /><span>{name}</span><b>{counts[part]}</b></button>
      </li>)}</ul></>}
    </div>
  </div>;
}

/** The logins that need nothing, folded away: here so that the count can be checked, and a way to each. */
export function FineList({ logins, ratings, open, shown, onToggle, onMore, onShow }: {
  logins: Item[];
  ratings: ReadonlyMap<string, Rated>;
  open: boolean;
  shown: number;
  onToggle: (open: boolean) => void;
  onMore: () => void;
  onShow: (item: Item) => void;
}) {
  if (!logins.length) return null;
  return <div class="tidy-group health-fine">
    <Disclosure id="vault-fine" title={`Fine (${logins.length})`} sub="Nothing to change" open={open} onToggle={onToggle}>
      <ul>{logins.slice(0, shown).map(item => <li key={item.id}>
        <button type="button" class="health-row" onClick={() => onShow(item)}>
          <span class="item-text"><strong>{item.name}</strong><small>{itemLine(item)}</small></span>
          <StrengthMark rated={ratings.get(item.id)} />
        </button>
      </li>)}</ul>
      {logins.length > shown && <Button size="sm" kind="ghost" onClick={onMore}>{`Show ${Math.min(PAGE, logins.length - shown)} more`}</Button>}
    </Disclosure>
  </div>;
}
/** How many more rows of a long list a press adds. */
export const PAGE = 50;

/** Four small bars and the word for them. The word is what counts: the colour and the bars only repeat it. */
export function StrengthMark({ rated }: { rated: Rated | undefined }) {
  if (!rated) return null;
  return <span class="strength-mark" data-score={rated.score} title={rated.why ? `${STRENGTH[rated.score]}: ${easy(rated)}` : undefined}>
    <span class="strength-bars" aria-hidden="true">{[1, 2, 3, 4].map(bar => <i key={bar} data-on={bar <= Math.max(1, rated.score) ? "" : undefined} />)}</span>
    <span class="sr-only">Password strength: </span>{STRENGTH[rated.score]}
  </span>;
}
/** The reason as the end of a sentence: "a common word with little added." */
export function easy(rated: Rated): string { const why = WHY[rated.why ?? "short"]; return why.charAt(0).toLowerCase() + why.slice(1); }

/** The page while the vault cannot be read: the same place, so nothing jumps once it can. */
export function HealthShut({ locked, title, body, onRefresh, openSettings }: { locked: boolean; title: string; body: string; onRefresh: () => void; openSettings: () => void }) {
  return <div class="health-head shut" data-tone="none">
    <Ring size={112} stroke={9} score={null} tone="none"><Icon name={locked ? "lock" : "shield"} size={34} /></Ring>
    <div class="health-say" role="status">
      <h3>{title}</h3>
      <p>{body}</p>
      {locked && <div class="change-actions"><Button size="sm" onClick={openSettings}>Open Vault settings</Button><Button size="sm" kind="ghost" icon="refresh" onClick={onRefresh}>Refresh</Button></div>}
    </div>
  </div>;
}
