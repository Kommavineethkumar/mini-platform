import { Button, Icon } from "@mini/kit";

/** A card over the page area: the page failed to open, or another Browser view holds it. */
export function PageNote({ icon, title, children, action, secondary }: { icon: string; title: string; children?: unknown; action?: { label: string; run(): void }; secondary?: { label: string; run(): void } }) {
  return (
    <div class="int page-note">
      <div class="page-note-in">
        <span class="page-note-ic"><Icon name={icon} size={20} /></span>
        <div class="page-note-t">{title}</div>
        <div class="muted page-note-s">{children as any}</div>
        {(action || secondary) && <div class="page-note-btns">{secondary && <Button onClick={secondary.run}>{secondary.label}</Button>}{action && <Button kind={secondary ? "primary" : undefined} onClick={action.run}>{action.label}</Button>}</div>}
      </div>
    </div>
  );
}
