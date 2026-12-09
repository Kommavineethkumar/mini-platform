import AppKit
import WebKit

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 640, height: 480),
    styleMask: [.titled, .fullSizeContentView], backing: .buffered, defer: false)
window.isReleasedWhenClosed = false
let parent = window.contentView!
let cfg = WKWebViewConfiguration()
cfg.websiteDataStore = .nonPersistent()
for _ in 0..<30 {
    autoreleasepool {
        let container = NSView(frame: NSRect(x: 20, y: 50, width: 400, height: 240))
        container.isHidden = true
        parent.addSubview(container)
        let web = WKWebView(frame: container.bounds, configuration: cfg)
        web.autoresizingMask = [.width, .height]
        container.addSubview(web)
        precondition(web.superview === container && web.window === window)
        container.isHidden = false
        container.frame.size.width = 460
        precondition(web.frame.width == 460)
        container.isHidden = true
        web.removeFromSuperview()
        container.removeFromSuperview()
        precondition(web.superview == nil && container.superview == nil)
    }
}
print("30 hidden AppKit/WKWebView mount, resize, hide and detach cycles passed.")
window.close()
