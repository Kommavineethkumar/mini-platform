// Suggesting one of the team's published bots on the card that offers a bot (core/team-bot-offer.ts). The card is already up
// with today's offer when this looks: an answer that comes in time adds the team's bot to it, and one that fails, is refused or
// is late changes nothing. The portal is asked only then, and only on an account the person is signed in to; the requests carry
// nothing about the work. The bot exists only after the person's press.
import type { Mini } from "@mini/sdk";
import { PERSONAL_ACCOUNT_ID } from "@mini/types";
import { readTeamBots, sharesBots, teamBotFor, teamBotInput, type TeamBot } from "../core/team-bot-offer";
import type { Conversation } from "../core/types";
import type { UiState } from "./uiState";

/** How long the look may take. After this the card stays as it is: one that changes while it is being read is worse than one that says less. */
export const TEAM_LOOK_MS = 5000;
/** Most accounts, and organisations of each, asked for one card. */
const ACCOUNTS_MAX = 3;
const ORGS_MAX = 5;

export interface TeamBotHost {
  readonly mini: Pick<Mini, "request" | "portal" | "call" | "context">;
  getState(): UiState;
  set(patch: Partial<UiState>): void;
  isDisposed(): boolean;
  /** The person's bots here, with their instructions. */
  ownBots(): Promise<Conversation[]>;
  /** The offer was taken: this kind of work is not offered again. */
  taken(hintId: string): Promise<void>;
  /** List the chats again and open this one; its own schedule is suggested there, never switched on. */
  show(id: string | undefined, suggest?: { when: string; prompt: string }): Promise<void>;
}

const text = (v: unknown): string => (typeof v === "string" ? v : "");
const list = (v: unknown, key: string): Record<string, unknown>[] => {
  const rows = v && typeof v === "object" ? (v as Record<string, unknown>)[key] : undefined;
  return Array.isArray(rows) ? rows.filter((r): r is Record<string, unknown> => !!r && typeof r === "object") : [];
};

export class TeamBotActions {
  constructor(private readonly h: TeamBotHost) {}

  /** Look for a team bot that does the work on the card. Called once, when the card is shown with a new bot to offer. */
  async look(): Promise<void> {
    const o = this.h.getState().skillOffer;
    const proposal = o?.phase === "offer" && o.bot?.kind === "new" ? o.bot : undefined;
    // Repeated tasks are not counted in an organisation's workspace, so no card is up there and nothing is asked.
    if (!o || !proposal || this.h.mini.context?.org) return;
    let late = false;
    const wanted = () => {
      const now = this.h.getState().skillOffer;
      return !late && !this.h.isDisposed() && now?.hintId === o.hintId && now.convId === o.convId && now.phase === "offer" && now.bot === proposal;
    };
    const timer = setTimeout(() => { late = true; }, TEAM_LOOK_MS);
    try {
      const bots = await this.published(wanted);
      if (!bots.length || !wanted()) return;
      const found = teamBotFor({ proposal, bots, mine: await this.h.ownBots(), actions: this.h.getState().actions });
      const now = this.h.getState().skillOffer;
      if (!found || !now || !wanted()) return;
      this.h.set({ skillOffer: "kind" in found ? { ...now, bot: found } : { ...now, team: found } });
    } catch { /* today's offer stands */ } finally { clearTimeout(timer); }
  }

  /** Every published bot this person may use, from the organisations that share bots. One that fails is left out. */
  private async published(wanted: () => boolean): Promise<TeamBot[]> {
    const { mini } = this.h;
    const ask = async (account: string, path: string): Promise<unknown> => (wanted() ? mini.portal.request<unknown>(account, "GET", path).catch(() => undefined) : undefined);
    // The host's own list, not the portal's: with no one signed in, no portal hears of this.
    const status = await mini.request<unknown>("GET", "/api/v1/status");
    const accounts = list(status, "portals").filter((p) => text(p.id) && p.id !== PERSONAL_ACCOUNT_ID && p.status === "online").slice(0, ACCOUNTS_MAX);
    const found = await Promise.all(accounts.map(async (p) => {
      const account = text(p.id);
      const orgs = list(await ask(account, "/me"), "orgs").filter((o) => text(o.id)).slice(0, ORGS_MAX);
      return Promise.all(orgs.map(async (o) => {
        const path = `/orgs/${encodeURIComponent(text(o.id))}`;
        return sharesBots(await ask(account, path)) ? readTeamBots(await ask(account, `${path}/bots`), o.name) : [];
      }));
    }));
    return found.flat(2);
  }

  /** "Make my own instead": Mini's own proposal, as if no team bot had been found. */
  mine(): void {
    const o = this.h.getState().skillOffer;
    if (o?.phase !== "meet" || !o.team) return;
    const { team: _team, error: _error, ...rest } = o;
    this.h.set({ skillOffer: rest });
  }

  /** Escape: back to the card it came from. */
  back(): void {
    const o = this.h.getState().skillOffer;
    if (o?.phase !== "meet" || !o.team) return;
    const { error: _error, ...rest } = o;
    this.h.set({ skillOffer: { ...rest, phase: "offer" } });
  }

  /** The person admits it: exactly what the card showed is added, through the action the Portal adds one with. */
  async add(): Promise<void> {
    const o = this.h.getState().skillOffer;
    if (o?.phase !== "meet" || !o.team || o.bot?.kind !== "new") return;
    const { error: _error, ...clean } = o;
    const { bot } = o.team, { when, prompt } = o.bot;
    const here = () => !this.h.isDisposed() && this.h.getState().skillOffer?.hintId === o.hintId;
    this.h.set({ skillOffer: { ...clean, phase: "admitting" } });
    let made: { conversationId?: unknown } | undefined;
    try {
      made = await this.h.mini.call<{ conversationId?: unknown }>("agent.bot.create.v1", teamBotInput(bot));
    } catch (e) {
      if (here()) this.h.set({ skillOffer: { ...clean, phase: "meet", error: `Could not add this bot: ${e instanceof Error ? e.message : String(e)}` } });
      return;
    }
    // It exists now, so the card goes before anything else can fail: a second press would make a second bot.
    if (here()) this.h.set({ skillOffer: undefined });
    await this.h.taken(o.hintId);
    if (!this.h.isDisposed()) await this.h.show(text(made?.conversationId) || undefined, bot.scheduleHint ? undefined : { when, prompt });
  }
}
