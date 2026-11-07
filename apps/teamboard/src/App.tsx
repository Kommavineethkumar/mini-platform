import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Empty } from "@mini/kit";
import { inOrganisation } from "./core";
import type { Ctx } from "./core";
import { Board } from "./Board";
import { MyTasks } from "./MyTasks";

export function App() {
  const [ctx, setCtx] = useState<Ctx>(mini.context as Ctx);
  useEffect(() => mini.on("context", (c) => setCtx(c as Ctx)), []);
  const key = `${ctx.account ?? ""}|${ctx.workspace}|${ctx.project ?? ""}`;
  if (!inOrganisation(ctx)) return <NotInOrganisation compact={mini.view.id === "mine"} />;
  return mini.view.id === "mine" ? <MyTasks key={key} ctx={ctx} /> : <Board key={key} ctx={ctx} />;
}

/** Personal (local) workspaces have no shared board: say so and point to the way in. */
function NotInOrganisation({ compact }: { compact: boolean }) {
  const open = () => mini.ui.openView({ app: "core", view: "settings", params: { section: "accounts" } });
  return (
    <div class={`tb mini-root center${compact ? " compact" : ""}`}>
      <Empty
        icon="kanban"
        title="The team board lives in an organisation"
        sub="Switch to an organisation workspace in the sidebar to see your team's tasks. Personal workspaces stay on this computer and are never shared."
        action={<Button icon="org" onClick={open}>Connect an organisation</Button>}
      />
    </div>
  );
}
