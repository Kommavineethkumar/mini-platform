// The one invitation to fill in an empty profile, over the list of people. Put away once, it stays away for this organisation.
import { useState } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import { mini } from "../host";
import { useResource } from "../kitx";
import "./profile.css";

export function ProfileAsk({ account, org, onOpen }: { account: string; org: string; onOpen: () => void }) {
  const key = `profile-asked:${account}:${org}`;
  const [gone, setGone] = useState(false);
  // Not known yet is not asked yet: the invitation never appears to somebody who has put it away.
  const away = useResource(() => mini.kv.get<boolean>(key).catch(() => true), [key]);
  if (gone || away.data || away.loading) return null;
  const close = () => { setGone(true); void (async () => { try { await mini.kv.set(key, true); } catch { /* it asks once more next time */ } })(); };
  return (
    <div class="pt-prof-ask">
      <div><strong>What can you help with?</strong><span class="muted">Add a few words and colleagues can find you by them.</span></div>
      <Button onClick={onOpen}>Fill in your profile</Button>
      <IconButton icon="x" label="Not now" onClick={close} />
    </div>
  );
}
