// What is ahead in a project, on its home page: "Coming up" (HomeComing.tsx) and "Work on these" (HomeWork.tsx), under each other or, in
// a wide pane, side by side. Both are asked for in one go (state/homeWorkStore.ts). With neither, nothing is drawn.
import type { RefObject } from "preact";
import { useProjectAhead } from "../state/homeWorkStore";
import type { Project } from "../state/projects";
import { HomeComing } from "./HomeComing";
import { HomeWork } from "./HomeWork";

/** `page`: what the rows below are on. Nothing comes in over them while the person is there. */
export function HomeAhead({ p, page, open }: { p: Project; page: RefObject<HTMLElement>; /** Opens an app in this pane. */ open: (appId: string, params: unknown) => unknown }) {
  const section = (name: string) => page.current?.querySelector(`[data-home="${name}"]`);
  const on = (name: string) => { const el = section(name); return !!el && (el.matches(":hover") || el.contains(document.activeElement)); };
  // "Coming up" stands before the tasks, so where it was not there yet it would move those as well.
  const { coming, work } = useProjectAhead(p, (some) => !on("project") && !(some && !section("coming") && on("work")));
  if (!coming && !work) return null;
  return (
    <div class="home-ahead">
      {coming && <HomeComing rows={coming} open={open} />}
      {work && <HomeWork work={work} open={open} />}
    </div>
  );
}
