import { Button, Icon } from "@mini/kit";

/** A card over the page area: the page failed to open, or another Browser view holds it. */
export function PageNote({ icon, title, children, action }: { icon: string; title: string; children?: unknown; action?: { label: string; run(): void } }) {
  return (
    <div class="int page-note">
      <div class="page-note-in">
        <span class="page-note-ic"><Icon name={icon} size={20} /></span>
        <div class="page-note-t">{title}</div>
        <div class="muted page-note-s">{children as any}</div>
        {action && <Button onClick={action.run}>{action.label}</Button>}
      </div>
    </div>
  );
}
