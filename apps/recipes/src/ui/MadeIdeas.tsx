// Above the recipes, once there is an app the person made: what Recipes could do with it (../madeIdeas.ts). A press opens it filled in
// and not saved; what is put away stays away on this device.
import { AppIcon, LinkButton } from "@mini/kit";
import { mini } from "@mini/sdk";
import { useEffect, useMemo, useState } from "preact/hooks";
import type { Recipe } from "../core";
import { madeTables } from "../made";
import { type MadeIdea, madeIdeas } from "../madeIdeas";
import type { ActionInfo } from "./api";
import { madeIcon } from "./madeIcon";

const AWAY = "made-ideas-away";

export function MadeIdeas({ recipes, actions, onOpen }: { recipes: readonly Recipe[]; actions: ActionInfo[]; onOpen: (idea: MadeIdea) => void }) {
  const [away, setAway] = useState<string[] | null>(null);
  const tables = useMemo(() => madeTables(actions), [actions]);
  useEffect(() => { if (tables.length) void Promise.resolve().then(() => mini.kv.get<unknown>(AWAY)).then((v) => setAway(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []), () => setAway([])); }, [tables.length > 0]);
  const ideas = useMemo(() => (away ? madeIdeas(tables, (id) => actions.some((a) => a.id === id), recipes).filter((i) => !away.includes(i.appId)) : []), [tables, actions, recipes, away]);
  if (!ideas.length) return null;
  const hide = () => {
    const next = [...new Set([...(away ?? []), ...ideas.map((i) => i.appId)])].slice(-50);
    setAway(next);
    void mini.kv.set(AWAY, next).catch(() => undefined);
  };
  return (
    <section class="rc-made" aria-labelledby="rc-made-h" data-mini-region="made-ideas" data-mini-region-label="For the apps you made">
      <div class="rc-sec-h"><h2 id="rc-made-h">For the apps you made</h2><LinkButton label="Hide ideas for the apps you made" title="Do not suggest recipes for these apps again" onClick={hide}>Hide</LinkButton></div>
      <ul class="rc-made-list">
        {ideas.map((i) => (
          <li key={i.key}>
            <button type="button" class="rc-made-row" onClick={() => onOpen(i)}>
              <AppIcon src={madeIcon(i.appId)} size={20} />
              <span class="rc-made-what"><span>{i.says}</span><span class="rc-sub">{i.app}</span></span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
