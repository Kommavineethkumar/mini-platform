// Before something is pinned to a dashboard that is the team's layout: what that does and who will see it. And on a dashboard the
// organization fixed: that nothing can be pinned, with the thing still in hand to send somewhere else.
import { Button, Dialog, Icon } from "@mini/kit";
import { pinTitle, siteOf, noteBody, type Pin } from "../core/pins";
import { useStore } from "./ctx";
import { sendOn } from "./TileMenu";

const again = (pin: Pin) => (pin.kind === "page"
  ? { intent: "share.url" as const, data: { url: pin.url, title: pinTitle(pin), ...(pin.excerpt ? { excerpt: pin.excerpt } : {}) } }
  : pin.kind === "file" ? { intent: "share.file" as const, data: { path: `\${workspace}/${pin.path}`, ...(pin.back ? { back: pin.back } : {}) } }
  : { intent: "share.text" as const, data: { text: pin.text, title: pinTitle(pin) } });

export function PinAsk() {
  const store = useStore();
  const a = store.pins.asking.value;
  if (!a) return null;
  const close = () => { if (store.pins.asking.value === a) store.pins.asking.value = null; };
  const { pin } = a, app = store.pins.appName(pin.from), title = pinTitle(pin);
  const what = (
    <div class="pin-what">
      <Icon name={pin.kind === "page" ? "globe" : pin.kind === "file" ? "file" : "note"} size={15} />
      <span class="pin-what-t"><b>{title}</b><span class="muted">{pin.kind === "page" ? siteOf(pin.url) : pin.kind === "file" ? pin.path : noteBody(pin).replace(/\s+/g, " ").slice(0, 140)}</span></span>
    </div>
  );
  if (a.why === "fixed") return (
    <Dialog title="Your organization sets this dashboard" width={440} onClose={close}
      footer={<>
        {store.host.sendIntent && <Button icon="send" onClick={() => { close(); void sendOn(store, again(pin)); }}>Send to…</Button>}
        <span class="c-spacer" />
        {pin.back && app && <Button onClick={() => { close(); store.pins.openSource(pin); }}>{`Back to ${app}`}</Button>}
        <Button kind="primary" onClick={close}>Close</Button>
      </>}>
      {what}
      <p>{`Every member sees the same one, so nothing can be pinned to it. ${app ? `This is still in ${app}` : "This is still where you sent it from"}, and you can send it somewhere else.`}</p>
    </Dialog>
  );
  return (
    <Dialog title="Pin this to your own Dashboard?" width={440} onClose={close}
      footer={<><Button onClick={close}>Not now</Button><Button kind="primary" icon="pin" onClick={() => store.pins.add(pin)}>Pin it</Button></>}>
      {what}
      <p>Only you will see it. Your dashboard follows your team's layout now; pinning makes it your own, so later changes to the team's layout won't show here. The team's layout itself stays as it is.</p>
    </Dialog>
  );
}
