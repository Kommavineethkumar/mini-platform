// "Run from the keyboard": where Mini has it already. Keys belong to Mini's own shortcuts, which say when one is taken, so there is no
// second list of them here; a row of a search has no key of its own, so the key is for the list of all buttons.
import { Button, Dialog, Icon } from "@mini/kit";

export function KeysHelp({ example, onClose }: { /** The name of one of their buttons. */ example?: string; onClose: () => void }) {
  return (
    <Dialog title="Run from the keyboard" width={460} onClose={onClose} class="pg-dialog" first=".kh-done"
      footer={<Button kind="primary" class="kh-done" onClick={onClose}>Done</Button>}>
      <ul class="kh-list">
        <li><Icon name="search" size={16} /><div><p>Open Mini's command bar and type a button's name{example ? <>, such as <strong>{example}</strong></> : ""}.</p><p>You see what it does first. Return runs it.</p></div></li>
        <li><Icon name="dock" size={16} /><div><p>Type <strong>My buttons</strong> there to see them all.</p><p>Pick one with the arrow keys.</p></div></li>
        <li><Icon name="keyboard" size={16} /><div><p>To give that list a key, select <strong>My buttons</strong> in the command bar, open its actions, and choose <strong>Set a keyboard shortcut</strong>.</p><p>Mini tells you when something else has that key. You can change it later in Settings › General › Shortcuts.</p></div></li>
      </ul>
    </Dialog>
  );
}
