// Settings › Appearance: a small drawn window under Theme, Accent colour and Text size. It is made of the kit's own row and button and
// the live tokens, so it follows a choice at once with nothing to keep in step. A picture, not a control: nothing in it can be pressed.
import { Button, Icon } from "@mini/kit";
import "./lookExample.css";

export function LookExample() {
  return (
    <figure class="lx" data-testid="look-example">
      <figcaption>Example</figcaption>
      <div class="lx-win" aria-hidden="true" inert>
        <div class="lx-side">
          <div class="row lx-sel"><Icon name="note" size={14} /><span class="t">Thursday</span></div>
          <div class="row"><Icon name="note" size={14} /><span class="t">Groceries</span></div>
          <div class="row"><Icon name="note" size={14} /><span class="t">Reading list</span></div>
        </div>
        <div class="lx-main">
          <div class="lx-t">Plan for Thursday</div>
          <div class="lx-s">Send the notes, then book the room.</div>
          <Button kind="primary">Share</Button>
        </div>
      </div>
    </figure>
  );
}
