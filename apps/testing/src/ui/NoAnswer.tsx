// When no answer came: what happened in words, and the one step that helps, right there.
import { Button } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { hostOf, ownNetwork, withScheme } from "../core/address";
import { heldBack, type Outcome, type Trouble } from "../core/run";
import type { Req } from "../core/types";
import type { Tests } from "../model";
import type { Panel } from "./RequestBar";
import { Mark } from "./parts";

interface Words { title: string; hint: string; /** The host's own sentence says it better than the hint. */ said?: true; act?: "certificate" | "certificateOff" | "vault" | "signIn" }
const WORDS: Record<Trouble, (site: string, own: boolean) => Words> = {
  refused: (s) => ({ title: `Nothing answered at ${s}`, hint: "Is the server running, and is the port right? Then send it again." }),
  timeout: (s) => ({ title: `${s} did not answer in time`, hint: "Send it again, or give it longer under More, Options." }),
  certificate: (s, own) => (own ? { title: `${s} made its own certificate`, hint: "That is usual for a test server on your own network. Accept it for this request only if this is a server you know.", act: "certificate" }
    : { title: `The certificate of ${s} could not be checked`, hint: "It may have run out, or belong to another site. Mini sent nothing. Only a server on your own network can be let through without one." }),
  unknownSite: (s) => ({ title: `There is no site called ${s}`, hint: "Look for a typing mistake in the address." }),
  tooLarge: (s) => ({ title: `The answer from ${s} is too large`, hint: "Tests reads answers of up to 10 MB. Ask for less at once, for example with a page or a limit in the query." }),
  saidNo: () => ({ title: "Not sent, because you did not allow it", hint: "Send it again when you want to be asked again." }),
  noReply: () => ({ title: "Not sent, because the question was not answered", hint: "Mini asked whether this request may go out and waited two minutes. Send it again to be asked again." }),
  locked: () => ({ title: "Vault is locked", hint: "This request signs in with a key from Vault. Unlock Vault, then send it again. Nothing was sent.", act: "vault" }),
  keyGone: () => ({ title: "The key is no longer in Vault", hint: "It may have been deleted. Choose another one under Sign-in. Nothing was sent.", act: "signIn" }),
  keyKind: () => ({ title: "This key cannot sign in that way", hint: "A user name and password need a saved login; the other ways take a key or a login. Nothing was sent.", act: "signIn" }),
  insecure: (s) => ({ title: "A saved key is only sent over https", hint: `Over http, anyone on the way to ${s} could read it. Use https in the address. Plain http is fine for a server on your own network. Nothing was sent.` }),
  notOwn: (s) => ({ title: `${s} is not on your own network`, hint: "A certificate a server made itself is only accepted there. Send it with a normal check of the certificate instead.", act: "certificateOff" }),
  packed: (s) => ({ title: "The answer was held back", hint: `${s} packed its answer in a way Mini cannot open. Mini could not check it for your key, so it was not passed on.` }),
  keyPassedOn: (s) => ({ title: `${s} tried to pass your key on`, hint: "It sent the request on to another site with your key in the address, so Mini stopped. Check the address before you send it again." }),
  never: (s) => ({ title: `Mini does not connect to ${s}`, hint: "Some addresses belong to the network itself or to a cloud's own controls. No app in Mini can reach them." }),
  elsewhere: (s) => ({ title: `${s} sent this on to another server`, hint: "The Agent may only reach the servers you said yes to, so Mini stopped there. Send it yourself to follow it." }),
  rule: () => ({ title: "One of your rules blocks this", hint: "You can change it in Settings, under Rules. Nothing was sent." }),
  older: () => ({ title: "This Mini is too old for a key from Vault", hint: "It would send the request without the key, so nothing was sent. Update Mini, or type the key for now under Sign-in.", act: "signIn" }),
  notAllowed: () => ({ title: "This request was not sent", hint: "", said: true }),
  other: (s) => ({ title: `No answer came from ${s}`, hint: "Send it again in a moment." }),
};

export function NoAnswer({ m, req, outcome, side, open }: { m: Tests; req: Req; outcome: Outcome; side: ComponentChildren; open: (p: Panel) => void }) {
  const e = outcome.error, kind = e?.kind ?? "other", url = withScheme(req.url.replace(/\{\{\s*([^{}]*?)\s*\}\}/g, (all, n: string) => m.look(n) ?? all));
  const { title, hint, said, act } = WORDS[kind](hostOf(url) || "that address", ownNetwork(url));
  const certificate = (on: boolean) => { m.change(req.id, (r) => ({ ...r, options: { ...r.options, ownCertificate: on } })); void m.send(req.id); };
  return (
    <section class="ts-sheet" aria-label="Answer">
      {side}
      <div class="ts-stop" role="alert">
        <Mark tone={heldBack(outcome) ? "skip" : "bad"} size={28} />
        <h2>{title}</h2>
        <p>{said ? e?.text : hint}</p>
        {act === "certificate" && <Button icon="lock" onClick={() => certificate(true)}>Accept this server's own certificate</Button>}
        {act === "certificateOff" && <Button onClick={() => certificate(false)}>Check the certificate and send</Button>}
        {act === "vault" && <Button icon="popout" onClick={() => m.host.show("vault")}>Open Vault</Button>}
        {act === "signIn" && <Button onClick={() => open("sign")}>Open Sign-in</Button>}
        {e && !said && !heldBack(outcome) && <details><summary>Technical details</summary><p class="mono">{e.text}</p></details>}
      </div>
    </section>
  );
}
