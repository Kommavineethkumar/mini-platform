// A titled group of rows on the home page (frame/Home.tsx, frame/DeskHour.tsx).
import type { ComponentChildren } from "preact";
import { useId } from "preact/hooks";

export function HomeSection({ title, name, children, more }: { title: string; /** For styles and tests, not shown. */ name: string; children: ComponentChildren; /** A quiet control at the end of the title's line. */ more?: ComponentChildren }) {
  const id = useId();
  return (
    <section class="home-sec" data-home={name} aria-labelledby={id}>
      <div class="home-sec-head"><h3 class="home-sec-title" id={id}>{title}</h3>{more}</div>
      {children}
    </section>
  );
}
