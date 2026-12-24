// The team's shared recipes, for the views: null in a personal workspace, where nothing of this shows.
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { useEffect, useMemo, useState } from "preact/hooks";
import { type Recipe, KEY } from "../core";
import type { Offer, Suggestion } from "../suggestions";
import type { NewResult, TeamResult } from "../teamResults";
import { type TeamLink, type TeamLinks, type TeamRecipe, type TeamRecipes, openTeamRecipes, readLinks, recipeDigest, teamKey } from "../teamRecipes";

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
  /** What people suggest for the shared recipes, newest first. */
  suggestions: Suggestion[];
  /** What runs made, newest first. */
  results: TeamResult[];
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
  /** Share what a run made, in place of the person's own `instead`. */
  shareResult(r: NewResult, instead: readonly TeamResult[]): Promise<void>;
  stopResult(r: TeamResult): Promise<void>;
  /** Remember that `copy` holds what `item` shares now. */
  added(item: TeamRecipe, copy: Recipe): Promise<void>;
  /** Put a link back as it was, after an update is undone. */
  relink(recipe: Recipe, link: TeamLink): Promise<void>;
}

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
    openTeamRecipes(mini.collab).then((r) => {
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

  const [read, setRead] = useState<{ id: string; links: TeamLinks }>({ id: "", links: {} });
  const [kept, setKept] = useState(0);
  useEffect(() => {
    if (!scope || !recipes) return;
    let live = true;
    readLinks(mini.kv, scope.key, recipes, scope.workspaceId).then((links) => { if (live) setRead({ id, links }); }, () => undefined);
    return () => { live = false; };
  }, [id, recipes, kept]);

  if (!scope) return null;
  const links = read.id === id ? read.links : {};
  const keep = async (recipe: Recipe, link: Omit<TeamLink, "scope" | "made">) => {
    const row: TeamLink = { ...link, scope: scope.key, ...(recipe.createdAt === undefined ? {} : { made: recipe.createdAt }) };
    await mini.kv.set(KEY.team + recipe.id, row, scope.workspaceId);
    setKept((n) => n + 1);
  };
  const ready = () => { if (!room) throw new Error("What the team shares is not open yet. Try again in a moment."); return room; };
  const status = room?.status();
  const phase = (here && !room) || status === "access-removed" || status === "closed" ? "failed" : !room || status === "loading" ? "opening" : "open";
  return {
    id, phase, items, links, suggestions, results,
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
    shareResult: async (r, instead) => ready().shareResult(r, instead.map((x) => x.key)),
    stopResult: async (r) => ready().stopResult(r.key),
    added: (item, copy) => keep(copy, { key: item.key, digest: item.digest, copy: recipeDigest(copy) }),
    relink: (recipe, { key, digest, copy }) => keep(recipe, { key, digest, copy }),
  };
}
