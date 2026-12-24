# Mini for Linux

These x86-64 packages target Ubuntu 24.04. The desktop window uses GTK 3 and WebKitGTK 4.1. See the [download page](https://mini-platform-downloads.web.app/) for releases and verification instructions.

## Install and run

- **Debian package** — From the download directory, run `sudo apt install ./FILENAME.deb` with the downloaded filename. APT installs the required libraries.
- **Tarball** — Extract the archive and run `./install.sh` in the extracted directory. It installs Mini under `~/.local`. Keep the extracted directory for uninstall.
- **AppImage** — Give the downloaded file execute permission and run it. The AppImage and tarball use the system libraries from `libgtk-3-0t64` and `libwebkit2gtk-4.1-0`.

The Debian package also installs `dev.mini.Mini.policy`, so Mini can ask for your computer password before it opens again after Lock now or shows a saved secret (Settings, Privacy and data). The AppImage and tarball can't install it, so that setting isn't shown there.

Open Mini from the applications menu after installing the Debian package or tarball. Run `mini --version` to check the installed version, or `mini serve` to start a local host and open its printed address in a browser.

## Uninstall

Run `sudo apt remove mini` for the Debian package, run `./install.sh --uninstall` from the extracted tarball, or delete the AppImage. Your profile stays in `~/.local/share/mini` by default.

Report problems with the package format, Mini version, and Ubuntu version in the [public issue tracker](https://github.com/Kommavineethkumar/mini-releases/issues).
