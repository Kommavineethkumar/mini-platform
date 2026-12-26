# Jump to a Mini tab from Raycast

This lets you type a few letters of a tab's name in Raycast and land on that tab in Mini, from any program. It uses one small script and the link Mini already opens from outside; there is no Raycast extension to install and nothing new to switch on in Mini.

## The link

`mini://open?app=dev.mini.browser&view=main&tab=<id>`

Opening it brings Mini forward and shows that one tab in the Browser. If the Browser is not open yet, Mini opens it. The link carries only the tab; it cannot open a web address, move a tab or change anything. It works only for a tab that is open now and is yours: a private tab, a tab the agent opened and a snoozed tab are never opened from a link.

When Mini will not open the tab it says why in a short note: "That tab is closed.", "That tab is snoozed.", "Mini can't open that tab from a link." or "That link's tab is not something the Browser can open."

## The script

`docs/apps/raycast/jump-to-mini-tab.sh` is a Raycast Script Command. Give it part of a tab's name or address; it asks Mini for the open tabs with `mini call browser.tabs.list.v1`, picks the best match, and opens the link above. A title that starts with your text beats one that only contains it, which beats an address match; between equals it picks the tab you used last. It never picks an agent's tab or a snoozed one.

Its answers: "Jumped to <tab>", "No open tab matches …", "Open Mini first (or approve the request in Mini)", "The mini command is not installed".

## Install

1. Install the `mini` command so that it is on your path (the script also looks in `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin`). If it lives somewhere else, set `MINI_BIN` to its full path in the script.
2. In Raycast, open Settings › Extensions › Script Commands › Add Script Directory, and choose the `docs/apps/raycast` folder (or copy the file to a folder you already use).
3. Run "Jump to Mini tab" and type part of a tab's name. Give it a hotkey in Raycast if you like.

## Limits

- The tab must be open now. A tab you closed is not found.
- It jumps to tabs in the workspace Mini is showing; a link without a workspace opens in the one you are in.
- `mini call` may ask for your approval in Mini the first time.
- It reads the first 1,500 tabs of the list; tabs beyond that are not found.
- Private tabs, agent tabs and snoozed tabs are skipped.

Nothing leaves your computer: the list comes from Mini on this machine, and the link is handed to Mini by macOS.
