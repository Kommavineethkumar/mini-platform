// The Bots page: every bot as a card (its avatar in the state it is in now, its name, its line, what it is doing in
// words and the last thing it said), the ones that need the person first; a card opens that bot's chat. Under the
// cards, the templates a new bot can start from: the few anyone could use, the rest behind one press. With no bot yet it says what a bot is, and offers to make one.
import { Button, Empty, Skeleton, useListMotion } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Conversation } from "../../core/types";
import { BotFace, BotLookFace } from "../BotFace";
import type { Controller, UiState } from "../controller";
import { errText, loadBots } from "./actions";
import { type BotTemplate, isEveryday, templateChoices, templateSeed } from "./draft";
import { ForYou } from "./Looks";
import { botRoster, recentBots } from "./roster";
import { teamScope } from "../workScope";

/** What a bot is, in one sentence, for someone who has none. */
const WHAT_A_BOT_IS = "A bot is an assistant with its own name, instructions and limits that you can chat with, and that can also work on a schedule or when something happens.";

/**
 * The templates a new bot can start from, each name once; starting blank is the New bot button. Each row's face is the
 * one the bot it makes starts with: the orb drawn from the template's seed, which a bot made from it keeps (draft.ts),
 * unless a bot that exists already wears a hue near it: then the new bot takes the seed's next variant (`distinctSeed`).
 * Under the tagline, a ready-to-run template says what it brings in plain words, the quietest line of the row.
 */
const TEMPLATES = templateChoices().filter((t) => t.kind !== "blank");
const FIRST = TEMPLATES.filter(isEveryday);
const REST = TEMPLATES.filter((t) => !isEveryday(t));

function TemplateButton({ t, onNew }: { t: BotTemplate; onNew: (template?: string) => void }) {
  return (
    <button type="button" class="bots-template" data-template={t.id} aria-haspopup="dialog" onClick={() => onNew(t.id)}>
      <BotLookFace look={{ seed: templateSeed(t.id) }} size="md" />
      <span class="bots-template-text">
        <b>{t.title}</b>
        <span>{t.tagline}</span>
        {t.brings && <span class="bots-template-brings" title={t.bringsDetail}>{t.brings}</span>}
      </span>
    </button>
  );
}

/** The templates: the few anyone could use, then the rest once asked for. Opening them moves the keyboard to the first new one. */
function Templates({ onNew }: { onNew: (template?: string) => void }) {
  const [all, setAll] = useState(false);
  const rest = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (all) rest.current?.querySelector<HTMLElement>("button")?.focus(); }, [all]);
  return (
    <section class="bots-templates" aria-label="Start from a template">
      <div class="lbl">Start from a template</div>
      <div class="bots-template-grid">{FIRST.map((t) => <TemplateButton key={t.id} t={t} onNew={onNew} />)}</div>
      {all && <div ref={rest} class="bots-template-grid">{REST.map((t) => <TemplateButton key={t.id} t={t} onNew={onNew} />)}</div>}
      <div><Button size="sm" kind="ghost" icon={all ? "up" : "down"} expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer templates" : `Show ${REST.length} more templates`}</Button></div>
    </section>
  );
}

interface Loaded { bots?: Conversation[]; error?: string }

/**
 * Every bot's stored record, read again when a bot is made, changed or removed. The chat that is open is the newest
 * copy of its own bot, so it stands in for the stored one. A read that fails is said, never shown as "no bots".
 */
function useBots(c: Controller, s: UiState): Loaded & { retry: () => void } {
  const [loaded, setLoaded] = useState<Loaded>({});
  const [again, setAgain] = useState(0);
  const stamp = s.convs.filter((x) => x.bot).map((x) => `${x.id}:${x.updatedAt}`).join("|");
  useEffect(() => {
    let on = true;
    void loadBots(c).then(
      (bots) => { if (on) setLoaded({ bots }); },
      (e) => { if (on) setLoaded((cur) => ({ ...cur, error: errText(e) })); },
    );
    return () => { on = false; };
  }, [stamp, again]);
  const open = s.conv?.bot ? s.conv : undefined;
  const bots = loaded.bots?.map((x) => (open && open.id === x.id ? open : x));
  return { ...(bots ? { bots } : {}), ...(loaded.error ? { error: loaded.error } : {}), retry: () => { setLoaded((cur) => (cur.bots ? { bots: cur.bots } : {})); setAgain((n) => n + 1); } };
}

/** In a team workspace, the way to the Portal's Team bots, where one is added to this Agent. Nothing is read here: the Portal shows the list. */
function TeamBotsLink({ c }: { c: Controller }) {
  const team = teamScope(c.mini);
  if (!team) return null;
  const open = () => c.mini.ui.openView({ app: "dev.mini.portal", view: "main", slot: "pane", newInstance: true, params: { section: "teambots", account: team.account, org: team.org, workspace: team.workspace } });
  return <div><Button size="sm" kind="ghost" icon="org" onClick={open}>See the bots your team publishes</Button></div>;
}

export function BotsHome({ c, s, onOpen, onNew }: { c: Controller; s: UiState; onOpen: (id: string) => void; onNew: (template?: string) => void }) {
  const { bots, error, retry } = useBots(c, s);
  const roster = bots ? botRoster(s, bots) : [];
  const cards = useRef<HTMLUListElement>(null);
  useListMotion(cards, roster.map((b) => b.id));
  if (!bots) {
    return (
      <div class="ag-scroll mini-settle-sm">
        <div class="bots-home">
          {error
            ? <div class="bots-bar"><div role="alert" class="bs-error">Your bots could not be read: {error}</div><Button size="sm" icon="refresh" onClick={retry}>Try again</Button></div>
            : <><Skeleton width="60%" /><Skeleton width="80%" /></>}
        </div>
      </div>
    );
  }
  const newBot = <Button kind="primary" icon="plus" haspopup="dialog" onClick={() => onNew()}>New bot</Button>;
  return (
    <div class="ag-scroll mini-settle-sm">
      <div class="bots-home">
        {error && <div class="bots-bar"><div role="alert" class="bs-error">Your bots could not be read again, so this may be out of date: {error}</div><Button size="sm" icon="refresh" onClick={retry}>Try again</Button></div>}
        {roster.length === 0 ? <Empty icon="agent" title="No bots yet" sub={WHAT_A_BOT_IS} action={newBot} /> : (
          <>
            <div class="bots-bar">
              <h2 class="bots-title">Bots</h2>
              {newBot}
            </div>
            <ForYou c={c} s={s} bots={roster.map((b) => b.conv)} onOpen={onOpen} />
            <ul ref={cards} class="bots-roster" aria-label="Your bots">
              {roster.map((b) => (
                <li key={b.id} data-flip-key={b.id} class="bots-card" data-bot={b.id} data-state={b.state}>
                  <button type="button" class="bots-card-open" onClick={() => onOpen(b.id)}>
                    <BotFace s={s} bot={b.conv} size="lg" />
                    <span class="bots-card-text">
                      <b class="bots-card-name">{b.name}</b>
                      <span class="bots-card-byline">{b.byline}</span>
                      <span class="bots-card-status">{b.status}</span>
                      {b.said && <span class="bots-card-said">{b.said}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        <Templates onNew={onNew} />
        <TeamBotsLink c={c} />
      </div>
    </div>
  );
}

/** How many bots the screen with no chat open offers before it points at the Bots page for the rest. */
export const HERO_BOTS_MAX = 6;

/**
 * "Your bots" on the screen with no chat open: each bot's avatar in the state it is in now with its name, the most
 * recently active first; choosing one opens its chat. Nothing is drawn until there is a bot to offer, and a list that
 * could not be read is left to the Bots page to say.
 */
export function HeroBots({ c, s, onOpen, onAll }: { c: Controller; s: UiState; onOpen: (id: string) => void; onAll: () => void }) {
  const { bots } = useBots(c, s);
  const recent = bots ? recentBots(s, bots) : [];
  if (!recent.length) return null;
  return (
    <section class="hero-skills hero-bots" aria-label="Your bots">
      <div class="hero-skills-h">Your bots</div>
      <ul class="hero-bots-row">
        {recent.slice(0, HERO_BOTS_MAX).map((b) => (
          <li key={b.id}>
            <button type="button" class="hero-chip hero-bot" data-bot={b.id} title={b.status} onClick={() => onOpen(b.id)}>
              <BotFace s={s} bot={b.conv} size="xs" />
              <span class="hero-bot-name">{b.name}</span>
              <span class="visually-hidden">, {b.status}</span>
            </button>
          </li>
        ))}
        {recent.length > HERO_BOTS_MAX && <li><button type="button" class="hero-chip" onClick={onAll}>All {recent.length} bots</button></li>}
      </ul>
    </section>
  );
}
