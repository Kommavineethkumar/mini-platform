// The team's shared recipes, for the views: null in a personal workspace, where nothing of this shows.
import { mini } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Recipe, KEY } from "../core";
import { type TeamLink, type TeamLinks, type TeamRecipe, type TeamRecipes, openTeamRecipes, readLinks, recipeDigest, teamKey } from "../teamRecipes";

export interface Team {
  /** What the team's workspace or project is called. */
  name: string;
  phase: "opening" | "open" | "failed";
  offline: boolean;
  /** False for someone who may only look: they can add copies, but share nothing and leave no name. */
  canWrite: boolean;
  items: TeamRecipe[];
  links: TeamLinks;
  retry(): void;
  /** The person's recipe as they shared it. */
  own(recipeId: string): TeamRecipe | undefined;
  /** The shared recipe that a recipe of the person's was added from. */
  origin(recipeId: string): TeamRecipe | undefined;
  share(recipe: Recipe, o: { defaults: boolean; tell: boolean }): Promise<void>;
  stop(item: TeamRecipe): Promise<void>;
  /** Remember that `copy` holds what `item` shares now. */
  added(item: TeamRecipe, copy: Recipe, tell: boolean): Promise<void>;
  tell(recipe: Recipe, on: boolean): Promise<void>;
  /** The person ran one of their recipes here. The team hears of it only when they said so. */
  ran(recipeId: string): void;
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
  const at = scope ? `${scope.key} ${me}` : "";

  const [opened, setOpened] = useState<TeamRecipes | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [version, setVersion] = useState(0);
  useEffect(() => {
    setOpened(null);
    if (!at) return;
    let live = true;
    let room: TeamRecipes | null = null;
    let off = () => {};
    openTeamRecipes(mini.collab).then((r) => {
      if (!live) { r?.close(); return; }
      room = r;
      if (r) off = r.onChange(() => setVersion((n) => n + 1));
      setOpened(r);
    }, () => { if (live) setOpened("failed"); });
    return () => { live = false; off(); room?.close(); };
  }, [at, attempt]);
  const room = opened === "failed" ? null : opened;
  const items = useMemo(() => room?.list() ?? [], [room, version]);

  const [links, setLinks] = useState<TeamLinks>({});
  const [kept, setKept] = useState(0);
  useEffect(() => {
    if (!scope || !recipes) { setLinks({}); return; }
    let live = true;
    readLinks(mini.kv, scope.key, recipes, scope.workspaceId).then((l) => { if (live) setLinks(l); }, () => undefined);
    return () => { live = false; };
  }, [at, recipes, kept]);
  const now = useRef({ room, links });
  now.current = { room, links };

  if (!scope) return null;
  const keep = async (recipe: Recipe, link: Omit<TeamLink, "scope" | "made">) => {
    const row: TeamLink = { ...link, scope: scope.key, ...(recipe.createdAt === undefined ? {} : { made: recipe.createdAt }) };
    await mini.kv.set(KEY.team + recipe.id, row, scope.workspaceId);
    setKept((n) => n + 1);
  };
  const ready = () => { if (!room) throw new Error("What the team shares is not open yet. Try again in a moment."); return room; };
  const own = (id: string) => items.find((t) => t.mine && t.key === teamKey(id, me));
  const status = room?.status();
  return {
    name: scope.label.project || scope.label.workspace || "your team",
    phase: opened === "failed" || status === "access-removed" || status === "closed" ? "failed" : !room || status === "loading" ? "opening" : "open",
    offline: status === "offline",
    canWrite: room?.canWrite() ?? false,
    items, links, own,
    retry: () => setAttempt((n) => n + 1),
    origin: (id) => (links[id]?.digest ? items.find((t) => t.key === links[id]?.key) : undefined),
    async share(recipe, o) {
      const r = ready(), key = teamKey(recipe.id, me);
      await r.share(recipe, o);
      // Not telling is what holds when this cannot be kept, and the sheet then says nothing else.
      await keep(recipe, { key, tell: o.tell }).catch(() => undefined);
      if (!o.tell) await r.forget(key).catch(() => undefined);
    },
    stop: (item) => ready().stop(item.key),
    added: (item, copy, tell) => keep(copy, { key: item.key, tell, digest: item.digest, copy: recipeDigest(copy) }),
    async tell(recipe, on) {
      const link = links[recipe.id] ?? { key: teamKey(recipe.id, me) };
      await keep(recipe, { ...link, tell: on });
      if (!on) await ready().forget(link.key);
    },
    ran(id) {
      const { room: r, links: l } = now.current;
      const link = l[id];
      if (link?.tell && r?.canWrite()) void r.ran(link.key).catch(() => undefined);
    },
    relink: (recipe, link) => keep(recipe, link),
  };
}

