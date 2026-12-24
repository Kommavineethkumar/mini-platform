// Renders parsed markdown blocks as elements (never as HTML strings).
import { LinkButton } from "@mini/kit";
import type { Block, Inline } from "../core/notebook";

type OpenTitle = (title: string) => void;

function Inlines({ parts, onOpenTitle }: { parts: Inline[]; onOpenTitle: OpenTitle }) {
  return (
    <>
      {parts.map((x) => {
        switch (x.type) {
          case "text": return x.text;
          case "bold": return <strong>{x.text}</strong>;
          case "italic": return <em>{x.text}</em>;
          case "code": return <code>{x.text}</code>;
          case "link": return <a href={x.href} title={x.href} target="_blank" rel="noopener noreferrer">{x.label}</a>;
          case "wiki": return <LinkButton size="inline" onClick={() => onOpenTitle(x.title)}>{x.title}</LinkButton>;
        }
      })}
    </>
  );
}

export function RichText({ blocks, onOpenTitle }: { blocks: Block[]; onOpenTitle: OpenTitle }) {
  return (
    <>
      {blocks.map((b) => {
        switch (b.type) {
          case "heading": { const H = (["h3", "h4", "h5"] as const)[b.level - 1]; return <H><Inlines parts={b.inline} onOpenTitle={onOpenTitle} /></H>; }
          case "paragraph": return <p><Inlines parts={b.inline} onOpenTitle={onOpenTitle} /></p>;
          case "quote": return <blockquote><Inlines parts={b.inline} onOpenTitle={onOpenTitle} /></blockquote>;
          case "codeFence": return <pre class="sf-fence"><code>{b.text}</code></pre>;
          case "list": {
            const List = b.ordered ? "ol" : "ul";
            return <List>{b.items.map((it) => <li><Inlines parts={it} onOpenTitle={onOpenTitle} /></li>)}</List>;
          }
        }
      })}
    </>
  );
}
