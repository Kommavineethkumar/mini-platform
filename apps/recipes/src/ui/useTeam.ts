// The team's shared recipes, for the views: null in a personal workspace, where nothing of this shows.
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { useEffect, useMemo, useState } from "preact/hooks";
import { type Recipe, type RecipeInput, KEY } from "../core";
import { type Offer, type Suggestion, personName } from "../suggestions";
import { type TeamAsk, askedFor } from "../teamAsks";
import type { NewResult, TeamResult } from "../teamResults";
import type { Cover, CoverOffer, CoverWord, Times } from "../teamCover";
import type { TeamRunner } from "../teamRuns";
import { type DealtWith, keepDealt, readDealt } from "../teamReady";
import { type TeamLink, type TeamLinks, type TeamRecipe, type TeamRecipes, keepTold, openTeamRecipes, readLinks, readTold, recipeDigest, teamKey } from "../teamRecipes";

export interface Team {
  /** Which team, and as whom: what is on screen of one never carries over to another. */
  id: string;
  /** What the team's workspace or project is called. */
  name: string;
  phase: "opening" | "open" | "failed";
  offline: boolean;
  /** False for someone who may only look: they can add copies, but share nothing. */
  canWrite: boolean;
  items: TeamRecipe[];
  links: TeamLinks;
  /** Are `links` and `told` read? Before that, nothing is known of which recipes are copies. */
  linked: boolean;
  /** What people suggest for the shared recipes, newest first. */
  suggestions: Suggestion[];
  /** What runs made, newest first. */
  results: TeamResult[];
  /** Who runs what, whoever said so last first. */
  runners: TeamRunner[];
  /** Who asks for cover and who covers, and who offers to (../teamCover.ts). */
  covers: Cover[];
  offers: CoverOffer[];
  /** What people ask the team, newest first, each with its answers. */
  asks: TeamAsk[];
  /** This person's name, as teammates see it. */
  me: string;
  /** The keys of the shared recipes this person said on this computer that they run. */
  told: ReadonlySet<string>;
  /** Up to when the runs of a shared recipe were shared or put away on this computer. */
  dealt: DealtWith;
  retry(): void;
  /** The person's recipe as they shared it. */
  own(recipeId: string): TeamRecipe | undefined;
  /** The shared recipe that a recipe of the person's was added from. */
  origin(recipeId: string): TeamRecipe | undefined;
  share(recipe: Recipe, o: { defaults: boolean }): Promise<void>;
  stop(item: TeamRecipe): Promise<void>;
  /** Offer the changes this person made to their copy to the one who shares it. */
  suggest(item: TeamRecipe, copy: Recipe, offer: Offer, note: string): Promise<void>;
  withdraw(s: Suggestion): Promise<void>;
  answer(s: Suggestion, did: "taken" | "declined" | null): Promise<void>;
  shareInstead(item: TeamRecipe, recipe: Recipe): Promise<() => Promise<void>>;
  /** Share what the run at `ranAt` made, in place of the person's own `instead`. */
  shareResult(r: NewResult, instead: readonly TeamResult[], ranAt: number): Promise<void>;
  /** Say no more that the result of the run at `ranAt` is ready. */
  putAway(item: TeamRecipe, ranAt: number): Promise<void>;
  stopResult(r: TeamResult): Promise<void>;
  /** Say that this person runs `item`, and `when` in words. */
  tellRuns(item: TeamRecipe, when: string): Promise<void>;
  stopRuns(item: TeamRecipe): Promise<void>;
  offerCover(item: TeamRecipe, to: string): Promise<void>;
  stopOffering(o: CoverOffer): Promise<void>;
  askCover(item: TeamRecipe, times: Times, until: { until: number; day: string }): Promise<void>;
  skipsOwn(c: Cover): Promise<void>;
  stopCover(c: Cover): Promise<void>;
  coverFor(c: Cover): Promise<void>;
  tellCover(c: Cover, word: CoverWord): Promise<void>;
  stopCovering(c: Pick<Cover, "item" | "person">): Promise<void>;
  /** Ask the team for what goes in one input of a recipe, in place of the person's own `instead`. */
  ask(recipe: Recipe, input: RecipeInput, text: string, instead: readonly TeamAsk[]): Promise<void>;
  stopAsking(a: TeamAsk): Promise<void>;
  reply(a: TeamAsk, text: string): Promise<void>;
  takeBack(a: TeamAsk): Promise<void>;
  /** Remember that `copy` holds what `item` shares now. */
  added(item: TeamRecipe, copy: Recipe): Promise<void>;
  /** Put a link back as it was, after an update is undone. */
  relink(recipe: Recipe, link: TeamLink): Promise<void>;
}

const NONE: ReadonlySet<string> = new Set();
const NOTHING: DealtWith = new Map();

const readScope = (): CollabScope | null => {
  try { const s = mini.collab.scope(); return s.kind === "personal" || !s.self?.id ? null : s; } catch { return null; }
};

export function useTeam(recipes: readonly Recipe[] | null): Team | null {
  const [scope, setScope] = useState(readScope);
  useEffect(() => { try { return mini.collab.onScope(() => setScope(readScope())); } catch { return undefined; } }, []);
  const me = scope?.self?.id ?? "";
  const id = scope ? `${scope.key} ${me}` : "";

  // Each result is kept with the team it is of, so another team's is never drawn, not even once.
  const [opened, setOpened] = useState<{ id: string; room: TeamRecipes | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    setOpened(null);
    if (!id) return;
    let live = true;
    let room: TeamRecipes | null = null;
    let off = () => {};
    openTeamRecipes(mini.collab, (words, item) => mini.shared?.did?.(words, item), (key) => mini.shared?.gone?.(key)).then((r) => {
      if (!live) { r?.close(); return; }
      room = r;
      if (r) off = r.onChange(() => setVersion((n) => n + 1));
      setOpened({ id, room: r });
    }, () => { if (live) setOpened({ id, room: null }); });
    return () => { live = false; off(); room?.close(); };
  }, [id, attempt]);
  const here = opened?.id === id ? opened : null;
  const room = here?.room ?? null;
  const items = useMemo(() => room?.list() ?? [], [room, version]);
  const suggestions = useMemo(() => room?.suggestions() ?? [], [room, version]);
  const results = useMemo(() => room?.results() ?? [], [room, version]);

  const runners = useMemo(() => room?.runners() ?? [], [room, version]);
  const asks = useMemo(() => room?.asks() ?? [], [room, version]);
  const covers = useMemo(() => room?.covers() ?? [], [room, version]);
  const offers = useMemo(() => room?.offers() ?? [], [room, version]);
  // An ask that ends while this is open goes from the screen then.
  const ends = Math.min(...covers.map((c) => c.until));
  useEffect(() => {
    if (!Number.isFinite(ends)) return;
    const t = setTimeout(() => setVersion((n) => n + 1), Math.min(Math.max(0, ends - Date.now()) + 50, 6 * 3_600_000));
    return () => clearTimeout(t);
  }, [ends, version]);

  // Read together: what was told is only out of date for someone whose copies are known.
  const [read, setRead] = useState<{ id: string; links: TeamLinks; told: ReadonlySet<string>; dealt: DealtWith }>({ id: "", links: {}, told: NONE, dealt: NOTHING });
  const [kept, setKept] = useState(0);
  useEffect(() => {
    if (!scope || !recipes) return;
    let live = true;
    Promise.all([readLinks(mini.kv, scope.key, recipes, scope.workspaceId), readTold(mini.kv, scope.key, scope.workspaceId), readDealt(mini.kv, scope.key, scope.workspaceId)]).then(([links, told, dealt]) => { if (live) setRead({ id, links, told, dealt }); }, () => undefined);
    return () => { live = false; };
  }, [id, recipes, kept]);

  if (!scope) return null;
  const links = read.id === id ? read.links : {};
  /** Without the mark a line that is out of date is only offered on the shared recipe itself. */
  const mark = async (item: TeamRecipe, on: boolean) => { await keepTold(mini.kv, scope.key, item.key, on, scope.workspaceId).catch(() => undefined); setKept((n) => n + 1); };
  const deal = async (item: string, ranAt: number) => { await keepDealt(mini.kv, scope.key, item, ranAt, scope.workspaceId); setKept((n) => n + 1); };
  const keep = async (recipe: Recipe, link: Omit<TeamLink, "scope" | "made">) => {
    const row: TeamLink = { ...link, scope: scope.key, ...(recipe.createdAt === undefined ? {} : { made: recipe.createdAt }) };
    await mini.kv.set(KEY.team + recipe.id, row, scope.workspaceId);
    setKept((n) => n + 1);
  };
  const ready = () => { if (!room) throw new Error("What the team shares is not open yet. Try again in a moment."); return room; };
  const status = room?.status();
  const phase = (here && !room) || status === "access-removed" || status === "closed" ? "failed" : !room || status === "loading" ? "opening" : "open";
  return {
    id, phase, items, links, suggestions, results, runners, covers, offers, asks,
    me: personName(scope.self?.name) || "A teammate",
    linked: read.id === id,
    told: read.id === id ? read.told : NONE,
    dealt: read.id === id ? read.dealt : NOTHING,
    name: scope.label.project || scope.label.workspace || "your team",
    offline: status === "offline",
    // Until the room is open the shell's word on the role stands, so nothing jumps in later.
    canWrite: phase === "open" ? !!room?.canWrite() : phase === "opening" && scope.capabilities.canWrite,
    retry: () => setAttempt((n) => n + 1),
    own: (recipeId) => items.find((t) => t.mine && t.key === teamKey(recipeId, me)),
    origin: (recipeId) => { const link = links[recipeId]; return link && items.find((t) => t.key === link.key); },
    share: async (recipe, o) => ready().share(recipe, o),
    stop: async (item) => ready().stop(item.key),
    suggest: async (item, copy, offer, note) => ready().suggest(item.key, offer, links[copy.id]?.digest ?? item.digest, note),
    withdraw: async (s) => ready().withdraw(s),
    answer: async (s, did) => ready().answer(s, did),
    shareInstead: async (item, recipe) => ready().shareInstead(item.key, recipe),
    // Shared already, whatever becomes of the mark: without it the result is only offered once more.
    shareResult: async (r, instead, ranAt) => { await ready().shareResult(r, instead.map((x) => x.key)); if (r.from) await deal(r.from, ranAt).catch(() => undefined); },
    putAway: (item, ranAt) => deal(item.key, ranAt),
    stopResult: async (r) => ready().stopResult(r.key),
    tellRuns: async (item, when) => { await ready().tellRuns(item.key, when); await mark(item, true); },
    stopRuns: async (item) => { await ready().stopRuns(item.key); await mark(item, false); },
    offerCover: async (item, to) => ready().offerCover(item.key, to),
    stopOffering: async (o) => ready().stopOffering(o),
    askCover: async (item, times, until) => ready().askCover(item.key, times, until),
    skipsOwn: async (c) => ready().skipsOwn(c),
    stopCover: async (c) => ready().stopCover(c),
    coverFor: async (c) => ready().coverFor(c),
    tellCover: async (c, word) => ready().tellCover(c, word),
    stopCovering: async (c) => ready().stopCovering(c),
    ask: async (recipe, input, text, instead) => ready().ask(text, askedFor(recipe, input), instead.map((a) => a.key)),
    stopAsking: async (a) => ready().stopAsking(a.key),
    reply: async (a, text) => ready().reply(a.key, text, a.text),
    takeBack: async (a) => ready().takeBack(a.key),
    added: (item, copy) => keep(copy, { key: item.key, digest: item.digest, copy: recipeDigest(copy), base: item.opened.recipe }),
    relink: (recipe, { key, digest, copy, base }) => keep(recipe, { key, digest, copy, ...(base ? { base } : {}) }),
  };
}
