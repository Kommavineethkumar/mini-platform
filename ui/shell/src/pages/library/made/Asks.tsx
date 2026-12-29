// A made app's page: whoever made it sees how much it is used, as numbers, and everybody has the way to what people ask of it.
import { useEffect, useState } from "preact/hooks";
import { Button } from "@mini/kit";
import { openAppAsks } from "../../../state/appAsksOpen";
import { type AppUse, readUse, useWords } from "../../../state/appUse";
import { sharedFromBuilder } from "../../../state/builderHook";
import type { PartProps } from "./parts";

export function Asks({ app, scope }: PartProps) {
  const [use, setUse] = useState<AppUse | null | "old">(null);
  const manifest = app.member.app?.manifest ?? (app.entry as { manifest?: { publisher?: { id?: string } } }).manifest ?? {};
  const asks = sharedFromBuilder({ id: app.id, source: app.entry.source, manifest }), counts = asks && app.mine;
  useEffect(() => {
    let up = true;
    setUse(null);
    if (counts && scope.account) void readUse(scope.account, app.id).then((u) => { if (up) setUse(u); }, () => { /* the page is as good without it */ });
    return () => { up = false; };
  }, [app.id, scope.account, counts]);
  if (!asks || app.retired) return null;
  return (
    <section class="made-part" aria-labelledby="made-asks-h">
      <h2 id="made-asks-h">{app.mine ? "How it is going" : "Something wrong or missing?"}</h2>
      {app.mine ? use && use !== "old" && <p class="made-use">{useWords(use)}</p> : <p class="made-use">{app.by || "Whoever made it"} gets a message, and answers you.</p>}
      <Button size="sm" onClick={() => openAppAsks(app.id)}>{app.mine ? "What people ask for…" : "Report a problem or ask for a change…"}</Button>
    </section>
  );
}
