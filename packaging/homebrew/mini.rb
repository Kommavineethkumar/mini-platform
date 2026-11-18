# Homebrew formula for Mini, for YOUR OWN TAP (a GitHub repository named homebrew-mini, file Formula/mini.rb).
# It installs the prebuilt release; nothing is compiled. packaging/render.sh fills in @VERSION@, @REPO@ and the hashes.
class Mini < Formula
  desc "Workspaces, a browser, an agent, a terminal, an editor and notes in one small app"
  homepage "https://github.com/@REPO@"
  version "@VERSION@"
  license "Apache-2.0"

  on_macos do
    url "https://github.com/@REPO@/releases/download/v@VERSION@/Mini-@VERSION@-macos-universal.zip", using: :nounzip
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
      # Extract the original archive with macOS quarantine propagation.
      archive = buildpath/"mini-release.zip"
      system "/usr/bin/ditto", "--extattr", "--qtn", cached_download, archive
      unless quiet_system("/usr/bin/xattr", "-p", "com.apple.quarantine", archive)
        system "/usr/bin/xattr", "-w", "com.apple.quarantine", "0083;#{Time.now.to_i.to_s(16)};Homebrew;", archive
      end
      system "/usr/bin/ditto", "--extattr", "--qtn", "-x", "-k", archive, buildpath
      bundles = ["Mini Platform.app", "Mini.app"].select { |name| File.directory?(name) }
      odie "Expected one Mini app bundle" unless bundles.one?
      app = prefix/"Mini Platform.app"
      prefix.install bundles.first => app.basename.to_s
      unless quiet_system("/usr/bin/xattr", "-p", "com.apple.quarantine", app)
        odie "The destination did not preserve download quarantine"
      end
      system "/usr/bin/codesign", "--verify", "--deep", "--strict", "--all-architectures",
             '-R=identifier "dev.mini.Mini" and info[CFBundleIdentifier] = "dev.mini.Mini"', app
      bin.write_exec_script app/"Contents/MacOS/mini"
    else
      bin.install "bin/mini"
      (share/"applications").install "share/applications/mini.desktop" if File.exist?("share/applications/mini.desktop")
      (share/"icons").install Dir["share/icons/*"] if File.directory?("share/icons")
      (share/"doc/mini").install Dir["share/doc/mini/*"] if File.directory?("share/doc/mini")
    end
  end

  def caveats
    if OS.mac?
      <<~EOS
        Open Mini Platform with:
          open "#{opt_prefix}/Mini Platform.app"
        To link it into your Applications folder for Spotlight and Launchpad:
          mkdir -p "$HOME/Applications"
          ln -s "#{opt_prefix}/Mini Platform.app" "$HOME/Applications/"
        If you previously linked Mini.app, remove the old link only if it points to "#{opt_prefix}/Mini.app".
        For a Finder install, download the release DMG in a browser and drag Mini Platform.app to Applications.
        If macOS blocks the beta, stop and check the release page for a notarized build.
      EOS
    else
      <<~EOS
        Mini's window needs WebKitGTK 4.1 and GTK 3 from your distribution
        (Debian/Ubuntu: sudo apt install libwebkit2gtk-4.1-0 libgtk-3-0). `mini serve` works without them.
      EOS
    end
  end

  test do
    assert_match "mini #{version}", shell_output(%("#{bin}/mini" --version))
  end
end
