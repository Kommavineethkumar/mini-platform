// The quiet "nothing here yet" line inside a settings card whose own row, right above it, already has the button that adds
// one. The kit's full Empty (a 40px tile, a heading, room for an action) took more space than the setting and said it twice.
import type { ComponentChildren } from "preact";
import { Icon } from "@mini/kit";
import "./settingsPages.css";

export function SettingsNone({ icon, title, sub, action }: { icon: string; title: ComponentChildren; sub?: ComponentChildren; /** Only where the way to add one is not in the row above. */ action?: ComponentChildren }) {
  return (
    <div class="set-none">
      <span class="set-none-i" aria-hidden="true"><Icon name={icon} size={16} /></span>
      <div class="set-none-tx">
        <div class="set-none-t">{title}</div>
        {sub && <div class="set-none-s">{sub}</div>}
      </div>
      {action && <div class="set-none-do">{action}</div>}
    </div>
  );
}
