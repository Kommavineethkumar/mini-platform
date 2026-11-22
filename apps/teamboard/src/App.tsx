import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Empty } from "@mini/kit";
import { inOrganisation } from "./core";
import type { Ctx } from "./core";
import { Board } from "./Board";
import { MyTasks } from "./MyTasks";
import { Portfolio } from "./Portfolio";

export function App() {
  const [ctx, setCtx] = useState<Ctx>(mini.context as Ctx);
  useEffect(() => mini.on("context", (c) => setCtx(c as Ctx)), []);
  const key = `${ctx.account ?? ""}|${ctx.workspace}|${ctx.project ?? ""}`;
  // a local workspace gets the personal board (kept on this device); "My tasks" lists organisation tasks, so it points there
  // portfolios belong to an organisation, so a local workspace gets the same pointer as "My tasks"
  if (mini.view.id === "portfolio") return inOrganisation(ctx) ? <Portfolio key={key} ctx={ctx} /> : <PersonalPointer />;
  if (!inOrganisation(ctx)) return mini.view.id === "mine" ? <PersonalPointer /> : <Board key={key} ctx={ctx} />;
  return mini.view.id === "mine" ? <MyTasks key={key} ctx={ctx} /> : <Board key={key} ctx={ctx} />;
}

/** "My tasks" in a local workspace: the tasks here are on the personal board, so offer it (and the way to an organisation). */
function PersonalPointer() {
  const board = () => mini.ui.openView({ view: "main" });
  const org = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "accounts" } });
  return (
    <div class="tb mini-root center compact">
      <Empty
        icon="kanban"
        title="Your personal board"
        sub="In this workspace your tasks live on a personal board, kept on this device. Connect an organisation to share a board with your team."
        action={<div class="tb-pointer"><Button kind="primary" icon="kanban" onClick={board}>Open personal board</Button><Button kind="ghost" icon="org" onClick={org}>Connect an organisation</Button></div>}
      />
    </div>
  );
}
