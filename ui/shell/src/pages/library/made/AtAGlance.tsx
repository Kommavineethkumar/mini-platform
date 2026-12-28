// A made app's page: the small live view of what is in the app, for somebody who has it, to put where they look each day.
import { widgetOfApp } from "../../../state/widgetsModel";
import { AddWidget } from "../../widgets/Gallery";
import type { PartProps } from "./parts";

/** Every made app that keeps records has this one (apps/builder/src/core/app/liveWidget.ts). */
const LIVE = "live";

export function AtAGlance({ app }: PartProps) {
  const w = widgetOfApp(app.member.app, LIVE);
  if (!w) return null;
  return (
    <section class="made-part" aria-labelledby="made-glance-h">
      <h2 id="made-glance-h">See it without opening it</h2>
      <p class="made-use">A small live view shows what is in it now. Press a line to open it.</p>
      <AddWidget w={w} />
    </section>
  );
}
