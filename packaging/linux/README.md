# Mini for Linux

Mini puts a browser, an AI agent, a terminal and your notes in one window. These packages are for x86-64 computers with Ubuntu 24.04 or a system as new as that (glibc 2.39, WebKitGTK 4.1). The [download page](https://mini-platform-downloads.web.app/) has the releases and explains how to verify a file.

## Install

| Package | What to do | Good to know |
| --- | --- | --- |
| `.deb` (Ubuntu, Debian) | In the download folder: `sudo apt install ./FILENAME.deb` | Installs the libraries Mini needs. |
| `.tar.gz` (any distribution) | Extract it, then run `./install.sh` in the folder | Installs into your home folder, without `sudo`. With `sudo` it installs for everyone. |
| `.AppImage` | Allow it to run (`chmod +x FILENAME.AppImage`), then open it | One file, no install. It adds no menu entry and does not open `mini://` links. |

The tarball and the AppImage use your system's WebKitGTK 4.1 and GTK 3. If they are missing:

| System | Command |
| --- | --- |
| Ubuntu, Debian | `sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0` |
| Fedora | `sudo dnf install webkit2gtk4.1 gtk3` |
| Arch | `sudo pacman -S --needed webkit2gtk-4.1 gtk3` |
| openSUSE | `sudo zypper install libwebkit2gtk-4_1-0 libgtk-3-0` |

## Open

Open Mini from your applications menu, or type `mini`. If it is not in the menu right after a tarball install, log out and in once. `man mini` lists the commands.

The `.deb` also installs `dev.mini.Mini.policy`, so Mini can ask for your computer password before it opens again after Lock now, or shows or uses a saved secret (Settings, Privacy and data). The AppImage and the tarball cannot install it, so that setting is not shown there.

## Update

Install the newer package the same way. If Mini is open, quit it and open it again.

## Uninstall

- `.deb`: `sudo apt remove mini`
- `.tar.gz`: `./install.sh --uninstall` in the extracted folder, with the same `sudo` or `--prefix` you installed with
- `.AppImage`: delete the file

Your notes, tabs and settings stay in `~/.local/share/mini`. Delete that folder to remove them too.

## If something is wrong

Run `mini doctor`, and `mini logs` for the last lines of the log (secrets are removed). Then report the problem in the [public issue tracker](https://github.com/Kommavineethkumar/mini-releases/issues) with the package you used, the output of `mini --version`, and your distribution and desktop.
