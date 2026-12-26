import { createRoot } from "react-dom/client";
import { db, openPage } from "./db/page.ts";
import { mini } from "./mini.js";
import { useRoute } from "./parts/route.ts";
import { SaveState } from "./parts/SaveState.tsx";
import { ItemScreen } from "./screens/ItemScreen.tsx";
import { ListScreen } from "./screens/ListScreen.tsx";

/** One line for each screen. */
function App() {
  const [screen, id] = useRoute();
  return (
    <main className="page">
      <SaveState />
      {screen === "item" && id ? <ItemScreen key={id} id={id} /> : <ListScreen />}
    </main>
  );
}

const root = createRoot(document.getElementById("app")!);
async function show(): Promise<void> {
  root.render(<main className="page"><p role="status">Opening…</p></main>);
  try {
    await openPage();
    root.render(<App key={mini.context.workspace} />);
  } catch (e) {
    root.render(<main className="page"><h1>__TITLE__ could not open its data</h1><p role="alert">{(e as Error).message}</p><p>Nothing was changed.</p><button type="button" className="btn primary" onClick={() => void show()}>Try again</button></main>);
  }
}

mini.ready().then((at) => {
  let workspace = at.context.workspace;
  void show();
  // Each workspace has its own data. Changes that wait stay with the one they were made in, so the page stays there until they are stored.
  mini.on("context", (c) => {
    if (c.workspace === workspace) return void db?.tryNow();
    if (db?.status.waiting) return;
    workspace = c.workspace;
    void show();
  });
}, (e) => root.render(<p role="alert">{e.message}</p>));
