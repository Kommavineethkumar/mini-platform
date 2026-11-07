# Homebrew formula for Mini, for YOUR OWN TAP (a GitHub repository named homebrew-mini, file Formula/mini.rb).
# It installs the prebuilt release; nothing is compiled. packaging/render.sh fills in @VERSION@, @REPO@ and the hashes.
# Why a formula and not a cask: see packaging/homebrew/README.md (Homebrew no longer lets casks bypass Gatekeeper).
class Mini < Formula
  desc "Workspaces, a browser, an agent, a terminal, an editor and notes in one small app"
  homepage "https://github.com/@REPO@"
  version "@VERSION@"
  license :cannot_represent

  on_macos do
    url "https://github.com/@REPO@/releases/download/v@VERSION@/Mini-@VERSION@-macos-universal.zip"
    sha256 "@SHA_MACOS_ZIP@"
    depends_on macos: :ventura
  end

  on_linux do
    on_intel do
      url "https://github.com/@REPO@/releases/download/v@VERSION@/Mini-@VERSION@-linux-x64.tar.gz"
      sha256 "@SHA_LINUX_X64@"
    end
  end

  livecheck do
    url :homepage
    strategy :github_latest
  end

  def install
    if OS.mac?
      # The whole signed bundle goes into the keg; `mini` on the PATH is a tiny wrapper that runs the binary inside it
      # by its real path, so macOS still finds the bundle (and its Info.plist and microphone description).
      prefix.install "Mini.app"
      bin.write_exec_script prefix/"Mini.app/Contents/MacOS/mini"
    else
      bin.install "bin/mini"
      (share/"applications").install "share/applications/mini.desktop" if File.exist?("share/applications/mini.desktop")
      (share/"icons").install Dir["share/icons/*"] if File.directory?("share/icons")
      (share/"doc/mini").install Dir["share/doc/mini/*"] if File.directory?("share/doc/mini")
    end
  end

  def caveats
    on_macos do
      <<~EOS
        Mini.app is in #{opt_prefix}. Open it with:
          open #{opt_prefix}/Mini.app
        or put it in your Applications folder (Spotlight and Launchpad then find it):
          ln -sfn #{opt_prefix}/Mini.app ~/Applications/Mini.app
        This build is not notarized by Apple. Installed with Homebrew it is downloaded by curl, which does not mark it
        as quarantined, so macOS does not show the "unidentified developer" dialog. If it does anyway:
        System Settings > Privacy & Security > Open Anyway.
      EOS
    end
    on_linux do
      <<~EOS
        Mini's window needs WebKitGTK 4.1 and GTK 3 from your distribution
        (Debian/Ubuntu: sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0). `mini serve` works without them.
      EOS
    end
  end

  test do
    assert_match "mini #{version}", shell_output("#{bin}/mini --version")
  end
end
