// What stands where a widget's words were while they are covered (state/widgetsCovered.ts): one button that shows just this one for now.
import { Button } from "@mini/kit";
import { showForNow } from "../state/widgetsCovered";

/** Shows one widget. The button that was pressed goes with its cover, so the keyboard moves to what took its place. */
export function uncover(key: string, from: HTMLElement): void {
  const card = from.closest<HTMLElement>("[data-widget]"), on = from === document.activeElement;
  showForNow(key);
  if (on) setTimeout(() => { if (!from.isConnected && document.activeElement === document.body) card?.querySelector<HTMLElement>("button")?.focus(); }, 0);
}

export function WidgetCovered({ k, title }: { /** Its instance key. */ k: string; title: string }) {
  return (
    <div class="wv wv-empty" data-widget-covered="">
      <Button size="sm" kind="ghost" label={`Show what ${title} says for now`} onClick={(e) => uncover(k, e.currentTarget as HTMLElement)}>Show for now</Button>
    </div>
  );
}
