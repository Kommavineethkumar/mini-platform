// What an app or agent used Mini for, in words. The host writes such a line for developers ("Tester used storage.kv.getMany");
// here it says what was done ("Read what Notes had saved"). Only for what is shown: the log, the search and the export keep the
// host's own line, and the sheet's Technical details keep the exact name.

/** Each call as [what was done, the same as an attempt]. `{app}` is the app whose own things were used. */
const CALLS: Record<string, [string, string]> = {
  "storage.kv.read": ["Read what {app} had saved", "read what {app} had saved"],
  "storage.kv.write": ["Saved something in {app}", "save something in {app}"],
  "storage.kv.delete": ["Removed something {app} had saved", "remove something {app} had saved"],
  "storage.docs.search": ["Searched in {app}", "search in {app}"],
  "storage.docs.put": ["Added to the search in {app}", "add to the search in {app}"],
  "host.fs.read": ["Read a file", "read a file"],
  "host.fs.stat": ["Looked at a file", "look at a file"],
  "host.fs.list": ["Looked in a folder", "look in a folder"],
  "host.fs.write": ["Wrote to a file", "write to a file"],
  "host.fs.create": ["Made a new file", "make a new file"],
  "host.fs.mkdir": ["Made a new folder", "make a new folder"],
  "host.fs.rename": ["Renamed or moved a file", "rename or move a file"],
  "host.fs.remove": ["Removed a file or folder", "remove a file or folder"],
  "host.git.status": ["Checked what changed in a project", "check what changed in a project"],
  "host.git.diff": ["Compared changes in a project", "compare changes in a project"],
  "host.git.log": ["Read a project's history", "read a project's history"],
  "host.git.commit": ["Made a commit", "make a commit"],
  "host.git.push": ["Pushed commits", "push commits"],
  "host.git.pull": ["Pulled the newest commits", "pull the newest commits"],
  "host.git.fetch": ["Looked for new commits", "look for new commits"],
  "host.process.run": ["Ran a program", "run a program"],
  "host.process.kill": ["Stopped a program", "stop a program"],
  "host.pty.spawn": ["Opened a terminal", "open a terminal"],
  "host.pty.write": ["Typed in a terminal", "type in a terminal"],
  "net.fetch.request": ["Contacted a website or service", "contact a website or service"],
  "model.complete": ["Asked an AI model", "ask an AI model"],
  "model.models": ["Looked up the AI models", "look up the AI models"],
  "notify.toast": ["Showed a message", "show a message"],
  "schedule.set": ["Set a reminder or schedule", "set a reminder or schedule"],
  "schedule.list": ["Looked at reminders and schedules", "look at reminders and schedules"],
  "schedule.remove": ["Removed a reminder or schedule", "remove a reminder or schedule"],
  "actions.invoke.list": ["Looked up what apps can do", "look up what apps can do"],
  "actions.invoke.invoke": ["Used another app", "use another app"],
  "shell.views.open": ["Opened an app", "open an app"],
  "activity.read.list": ["Read the activity log", "read the activity log"],
  "vault.list": ["Looked at the names of saved passwords", "look at the names of saved passwords"],
  "vault.fill": ["Filled in a saved login", "fill in a saved login"],
};

/** Any other call, by what it belongs to. Every capability Mini has stands here (plainCalls.test.ts). */
const ANY: Record<string, [string, string]> = {
  "storage.kv": ["Used what {app} had saved", "use what {app} had saved"],
  "storage.docs": ["Used the search in {app}", "use the search in {app}"],
  "storage.person": ["Used your own data from every workspace", "use your own data from every workspace"],
  "host.fs": ["Used your files", "use your files"],
  "host.git": ["Used Git in a project", "use Git in a project"],
  "host.pty": ["Used a terminal", "use a terminal"],
  "host.process": ["Used a program on this computer", "use a program on this computer"],
  "net.fetch": ["Used the network", "use the network"],
  "host.webview": ["Used a web page", "use a web page"],
  vault: ["Used the vault", "use the vault"],
  model: ["Used an AI model", "use an AI model"],
  condense: ["Shortened or translated text", "shorten or translate text"],
  "actions.invoke": ["Used what other apps can do", "use what other apps can do"],
  notify: ["Used notifications", "use notifications"],
  "portal.api": ["Used your organisation's portal", "use your organisation's portal"],
  "shell.views": ["Opened part of Mini", "open part of Mini"],
  "activity.read": ["Used the activity log", "use the activity log"],
  "browser.data": ["Used browser data", "use browser data"],
  schedule: ["Used reminders and schedules", "use reminders and schedules"],
  speech: ["Used speech on this device", "use speech on this device"],
  "device.microphone": ["Used the microphone", "use the microphone"],
  "shell.sidebar": ["Used the sidebar", "use the sidebar"],
  "host.service": ["Used a helper program", "use a helper program"],
  "host.metrics": ["Looked at what Mini itself uses", "look at what Mini itself uses"],
  "system.read": ["Looked at how busy this computer is", "look at how busy this computer is"],
  "collab.messages": ["Used team messages", "use team messages"],
  "channels.read": ["Looked at your connected chats", "look at your connected chats"],
  "channels.send": ["Used your connected chats", "use your connected chats"],
  "host.desktop": ["Used another program", "use another program"],
  "skills.write": ["Used your saved skills", "use your saved skills"],
  "shell.launcher": ["Used the command bar", "use the command bar"],
  "shell.settings": ["Used everyday settings", "use everyday settings"],
  "web.pdf": ["Used a PDF from the web", "use a PDF from the web"],
  "net.listen": ["Used answers to other programs", "use answers to other programs"],
  "web.data": ["Used data from a website", "use data from a website"],
  "web.api": ["Used one of your website APIs", "use one of your website APIs"],
  "shared.data": ["Read data from another app", "read data from another app"],
  "collab.room": ["Read its own team room", "read its own team room"],
};

/** The many storage calls that mean the same to a person. */
const SAME: Record<string, string> = Object.fromEntries([
  ...["get", "getMany", "getPrefix", "getGuarded", "list"].map((op) => [`storage.kv.${op}`, "storage.kv.read"]),
  ...["set", "setMany"].map((op) => [`storage.kv.${op}`, "storage.kv.write"]),
  ["storage.kv.deleteMany", "storage.kv.delete"],
]);

/** Says a `cap:<capability>.<call>` in words, or undefined for one it does not know: that line stays as logged. */
export function plainCall(action: string | null | undefined, app: string | undefined, worked: boolean): string | undefined {
  const m = /^cap:((?:[a-z]+\.)*[a-z]+)\.([A-Za-z]+)$/.exec(action ?? "");
  if (!m?.[1] || !m[2]) return undefined;
  const id = `${m[1]}.${m[2]}`, key = SAME[id] ?? id;
  const words = Object.hasOwn(CALLS, key) ? CALLS[key] : Object.hasOwn(ANY, m[1]) ? ANY[m[1]] : undefined;
  // A function as the replacement: an app's name can hold a "$&".
  return words && (worked ? words[0] : `Tried to ${words[1]}`).replace("{app}", () => app || "the app");
}
