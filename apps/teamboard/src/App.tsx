import type { ComponentType } from "preact";
import { useEffect, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Empty } from "@mini/kit";
import { inOrganisation } from "./core";
import type { Ctx } from "./core";
import { Board } from "./Board";
import { EVERYWHERE_LAB } from "./labs";
import { useBoardLab } from "./useBoardLabs";
import { followDigest } from "./viewDigest";

export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let cached: ComponentType<P> | null = null;
  let pending: Promise<ComponentType<P>> | null = null;
  return function LazyView(props: P) {
    const [attempt, retry] = useState(0);
    const [failed, setFailed] = useState(false);
    const [Comp, setComp] = useState<ComponentType<P> | null>(() => cached);
    useEffect(() => {
      if (cached) { setComp(() => cached); return; }
      let live = true;
      pending ??= load().then((c) => { cached = c; return c; }, (err) => { pending = null; throw err; });
      pending.then((c) => { if (live) setComp(() => c); }, () => { if (live) setFailed(true); });
      return () => { live = false; };
    }, [attempt]);
    if (Comp) return <Comp {...props} />;
    if (!failed) return null;
    return <div class="tb mini-root center compact">
      <p role="alert">Could not open this Team Board view.</p>
      <Button onClick={() => { setFailed(false); retry(n => n + 1); }}>Retry</Button>
    </div>;
  };
}

const MyTasks = lazyView(() => import("./MyTasks").then((m) => m.MyTasks));
const MyTasksPersonal = lazyView(() => import("./EverywhereList").then((m) => m.MyTasksPersonal));
const Portfolio = lazyView(() => import("./Portfolio").then((m) => m.Portfolio));
const Inbox = lazyView(() => import("./Inbox").then((m) => m.Inbox));

export function App() {
  const [ctx, setCtx] = useState<Ctx>(mini.context as Ctx);
  useEffect(() => mini.on("context", (c) => setCtx(c as Ctx)), []);
  const everywhere = useBoardLab(EVERYWHERE_LAB);
  useEffect(() => followDigest(ctx), [ctx.account, ctx.workspace]);
  const key = `${ctx.account ?? ""}|${ctx.workspace}|${ctx.project ?? ""}`;
  // the inbox is messages, which a personal workspace has too (with its own bots), so it never falls to the personal pointer
  if (mini.view.id === "inbox") return <Inbox key={key} ctx={ctx} />;
  // a local workspace gets the personal board (kept on this device); "My tasks" lists organisation tasks, so it points there
  // portfolios belong to an organisation, so a local workspace gets the same pointer as "My tasks"
  if (mini.view.id === "portfolio") return inOrganisation(ctx) ? <Portfolio key={key} ctx={ctx} /> : <PersonalPointer />;
  // (with My tasks everywhere, Labs, the panel has a list of its own there: this board's tasks and every other place's)
  if (!inOrganisation(ctx)) return mini.view.id === "mine" ? everywhere ? <MyTasksPersonal key={key} ctx={ctx} /> : <PersonalPointer /> : <Board key={key} ctx={ctx} />;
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
