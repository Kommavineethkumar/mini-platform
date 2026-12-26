// Whether the recipes with a part for the agent have a model to answer with. Asked of Platform tools, which lists the person's
// models (`platform.model.list.v1`), so Recipes needs no permission of its own; without that app nothing is said.
import { mini } from "@mini/sdk";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Recipe } from "../core";
import { usesAgent } from "../gallery";
import type { ActionInfo } from "./api";
import type { CatalogueStatus } from "./parts";

const MODELS = "platform.model.list.v1";

/** Null: not known. Read again when the list of actions was (on return to Recipes), until there is a model. */
export function useModel(recipes: readonly Recipe[] | null, actions: readonly ActionInfo[], catalogue?: CatalogueStatus): boolean | null {
  const [model, setModel] = useState<boolean | null>(null);
  const known = useRef<boolean | null>(null);
  const asks = catalogue === "checked" && !!recipes?.some(usesAgent) && actions.some((a) => a.id === MODELS);
  useEffect(() => {
    if (!asks || known.current) return;
    let live = true;
    mini.call<{ models?: unknown }>(MODELS, {}).then((r) => {
      if (!live || !Array.isArray(r?.models)) return;
      known.current = r.models.length > 0;
      setModel(known.current);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [asks]);
  // Another workspace has its own models.
  useEffect(() => mini.on("context", () => { known.current = null; }), []);
  return model;
}

/** Settings, at Models. */
export const connectModel = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "models" } });
