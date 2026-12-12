// Reference Speedometer run in a bare WKWebView: the ceiling for any wry/WKWebView browser on this Mac.
// Usage: swiftc -O scripts/bench/wk-speedometer.swift -o /tmp/wk-speedometer && /tmp/wk-speedometer <out.json> [url]
// Options via env: WK_HOOKS=<path to a JS file injected at document start in all frames> (to cost Mini's page hooks).
import AppKit
import WebKit

let args = CommandLine.arguments
guard args.count >= 2 else { FileHandle.standardError.write("usage: wk-speedometer <out.json> [url]\n".data(using: .utf8)!); exit(2) }
let outPath = args[1]
let url = URL(string: args.count >= 3 ? args[2] : "https://browserbench.org/Speedometer3.1/?startAutomatically=true")!

final class Runner: NSObject, NSApplicationDelegate, WKNavigationDelegate {
    var window: NSWindow!
    var view: WKWebView!
    var timer: Timer?
    let started = Date()

    func applicationDidFinishLaunching(_ note: Notification) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        if let hooks = ProcessInfo.processInfo.environment["WK_HOOKS"],
           let source = try? String(contentsOfFile: hooks, encoding: .utf8) {
            config.userContentController.add(Sink(), name: "ipc")
            let shim = "window.ipc = { postMessage: (m) => window.webkit.messageHandlers.ipc.postMessage(m) };"
            config.userContentController.addUserScript(WKUserScript(source: shim + source, injectionTime: .atDocumentStart, forMainFrameOnly: false))
            log("injecting hooks from \(hooks) (\(source.utf8.count) bytes) into all frames")
        }
        let frame = NSRect(x: 80, y: 80, width: 1400, height: 1000)
        window = NSWindow(contentRect: frame, styleMask: [.titled, .resizable], backing: .buffered, defer: false)
        window.title = "wk-speedometer"
        view = WKWebView(frame: frame, configuration: config)
        view.navigationDelegate = self
        window.contentView = view
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        view.load(URLRequest(url: url))
        timer = Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.poll() }
    }

    func poll() {
        if Date().timeIntervalSince(started) > 1200 { log("timeout"); exit(1) }
        let js = "(() => { const m = globalThis.benchmarkClient && benchmarkClient.metrics; return (m && m.Score) ? JSON.stringify(m) : (location.hash || 'running'); })()"
        view.evaluateJavaScript(js) { [self] result, error in
            guard let text = result as? String else { return }
            guard text.hasPrefix("{") else { return }
            do {
                try text.write(toFile: outPath, atomically: true, encoding: .utf8)
                if let data = text.data(using: .utf8),
                   let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                   let score = obj["Score"] as? [String: Any] {
                    log("Score \(score["mean"] ?? "?") ± \(score["delta"] ?? "?") -> \(outPath)")
                }
                exit(0)
            } catch { log("write failed: \(error)"); exit(1) }
        }
    }

    func log(_ s: String) { FileHandle.standardError.write("[wk-speedometer] \(s)\n".data(using: .utf8)!) }
}

final class Sink: NSObject, WKScriptMessageHandler {
    // Mirrors the host cost roughly: receive and JSON-parse each hook message.
    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage) {
        if let s = message.body as? String, let d = s.data(using: .utf8) { _ = try? JSONSerialization.jsonObject(with: d) }
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let runner = Runner()
app.delegate = runner
app.run()
