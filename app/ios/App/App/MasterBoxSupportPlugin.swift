import Foundation
import UIKit
import WebKit
import SafariServices
import Capacitor

@objc(MainViewController)
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(MasterBoxSupportPlugin())
    }
}

@objc(MasterBoxSupportPlugin)
public class MasterBoxSupportPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "MasterBoxSupportPlugin"
    public let jsName = "MasterBoxSupport"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "open", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "close", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openExternalUrl", returnType: CAPPluginReturnPromise)
    ]

    private weak var presentedChat: MasterBoxSupportViewController?

    @objc func open(_ call: CAPPluginCall) {
        let link = call.getString("link") ?? "tSUBL-vltmvYVArtvkzXCZxd"
        let locale = call.getString("locale") ?? "zh-Hant"
        let token = call.getString("token")
        let src = call.getString("src") ?? "masterdriver"
        // Always the public https site: MasterBox only talks to an http(s) parent, and the local API origin
        // (dev builds) is not a page that exists.
        let hostOrigin = "https://masterdriverapp.masterappinc.com"

        DispatchQueue.main.async { [weak self] in
            guard let self = self, let presenter = self.bridge?.viewController else {
                call.reject("Bridge view controller unavailable")
                return
            }

            if let existing = self.presentedChat, existing.presentingViewController != nil {
                call.resolve()
                return
            }

            let controller = MasterBoxSupportViewController(
                link: link,
                locale: locale,
                token: token,
                src: src,
                hostOrigin: hostOrigin,
                onUnread: { [weak self] count in
                    self?.notifyListeners("unread", data: ["count": count])
                },
                onClosed: { [weak self] in
                    self?.presentedChat = nil
                    self?.notifyListeners("closed", data: [:])
                }
            )
            controller.modalPresentationStyle = .overFullScreen
            controller.modalTransitionStyle = .coverVertical
            self.presentedChat = controller

            var topPresenter: UIViewController = presenter
            while let next = topPresenter.presentedViewController {
                topPresenter = next
            }
            topPresenter.present(controller, animated: true) {
                call.resolve()
            }
        }
    }

    @objc func close(_ call: CAPPluginCall) {
        DispatchQueue.main.async { [weak self] in
            guard let existing = self?.presentedChat else {
                call.resolve()
                return
            }
            existing.dismissChat {
                call.resolve()
            }
        }
    }

    @objc func openExternalUrl(_ call: CAPPluginCall) {
        guard let raw = call.getString("url")?.trimmingCharacters(in: .whitespacesAndNewlines),
              let url = URL(string: raw),
              url.scheme?.lowercased() == "https" else {
            call.reject("HTTPS URL required")
            return
        }
        DispatchQueue.main.async {
            UIApplication.shared.open(url, options: [:]) { ok in
                if ok {
                    call.resolve()
                } else {
                    call.reject("Unable to open external URL")
                }
            }
        }
    }
}

private final class WeakScriptMessageProxy: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(target: WKScriptMessageHandler) {
        self.target = target
    }
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(userContentController, didReceive: message)
    }
}

final class MasterBoxSupportViewController: UIViewController, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    private static let storageDefaultsKey = "md.masterbox.localStorage"

    private let link: String
    private let locale: String
    private let token: String?
    private let src: String
    private let hostOrigin: String
    private let onUnread: (Int) -> Void
    private let onClosed: () -> Void

    private var webView: WKWebView!
    private var didNotifyClose = false

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return .darkContent
    }

    init(
        link: String,
        locale: String,
        token: String?,
        src: String,
        hostOrigin: String,
        onUnread: @escaping (Int) -> Void,
        onClosed: @escaping () -> Void
    ) {
        self.link = link
        self.locale = locale
        self.token = token
        self.src = src
        self.hostOrigin = hostOrigin
        self.onUnread = onUnread
        self.onClosed = onClosed
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    deinit {
        webView?.configuration.userContentController.removeScriptMessageHandler(forName: "masterbox")
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .white

        let contentController = WKUserContentController()
        contentController.add(WeakScriptMessageProxy(target: self), name: "masterbox")

        let storedMap = (UserDefaults.standard.dictionary(forKey: Self.storageDefaultsKey) as? [String: String]) ?? [:]
        if let storedJson = try? JSONSerialization.data(withJSONObject: storedMap),
           let storedString = String(data: storedJson, encoding: .utf8) {
            let preloadScript = """
            (function() {
              try {
                var initial = \(storedString);
                Object.keys(initial).forEach(function(k) {
                  if (initial[k]) localStorage.setItem(k, initial[k]);
                });
              } catch (e) {}
              try {
                var origSet = Storage.prototype.setItem;
                var origRemove = Storage.prototype.removeItem;
                Storage.prototype.setItem = function(k, v) {
                  origSet.call(this, k, v);
                  if (this === window.localStorage && String(k).indexOf('masterbox-chat') === 0) {
                    window.webkit.messageHandlers.masterbox.postMessage({ event: 'storageSet', key: String(k), value: String(v) });
                  }
                };
                Storage.prototype.removeItem = function(k) {
                  origRemove.call(this, k);
                  if (this === window.localStorage && String(k).indexOf('masterbox-chat') === 0) {
                    window.webkit.messageHandlers.masterbox.postMessage({ event: 'storageRemove', key: String(k) });
                  }
                };
              } catch (e) {}
            })();
            """
            contentController.addUserScript(
                WKUserScript(source: preloadScript, injectionTime: .atDocumentStart, forMainFrameOnly: true)
            )
        }

        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.userContentController = contentController

        let wv = WKWebView(frame: view.bounds, configuration: config)
        wv.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        wv.backgroundColor = .white
        wv.isOpaque = true
        wv.scrollView.backgroundColor = .white
        wv.scrollView.bounces = false
        wv.scrollView.contentInsetAdjustmentBehavior = .never
        wv.navigationDelegate = self
        wv.uiDelegate = self
        view.addSubview(wv)
        self.webView = wv

        loadHostDocument()
    }

    private func loadHostDocument() {
        let isSimplified = locale.lowercased().hasPrefix("zh-hans")
        let loadingText = isSimplified ? "正在开启对话…" : "正在開啟對話…"
        let failedText = isSimplified ? "客服暂时打不开，请检查网络后再试" : "客服暫時打不開，請檢查網路後再試"
        let retryText = isSimplified ? "重试" : "重試"
        let closeLabel = isSimplified ? "关闭" : "關閉"

        let payload: [String: Any?] = [
            "link": link,
            "locale": locale,
            "token": token,
            "src": src
        ]
        let jsonData = (try? JSONSerialization.data(withJSONObject: payload.compactMapValues { $0 })) ?? Data("{}".utf8)
        let configJson = String(data: jsonData, encoding: .utf8) ?? "{}"

        let html = """
        <!doctype html>
        <html lang="\(locale)">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover" />
          <title>MasterBox</title>
          <style>
            * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
            html, body {
              margin: 0;
              padding: 0;
              width: 100%;
              height: 100%;
              background: #ffffff;
              overflow: hidden;
              font-family: -apple-system, 'PingFang TC', 'PingFang SC', sans-serif;
              color: #142033;
            }
            .shell {
              position: fixed;
              inset: 0;
              display: flex;
              flex-direction: column;
              background: #ffffff;
            }
            .shell__bar {
              display: flex;
              align-items: center;
              justify-content: flex-end;
              padding-top: env(safe-area-inset-top, 0px);
              height: calc(44px + env(safe-area-inset-top, 0px));
              flex-shrink: 0;
            }
            .shell__close {
              width: 44px;
              height: 44px;
              border: 0;
              background: transparent;
              color: #6b6b6b;
              display: flex;
              align-items: center;
              justify-content: center;
              cursor: pointer;
              padding: 0;
            }
            .shell__body {
              flex: 1;
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              gap: 14px;
              padding: 24px;
              text-align: center;
            }
            .shell__spinner {
              width: 26px;
              height: 26px;
              border: 2.5px solid #e2e8ef;
              border-top-color: #475569;
              border-radius: 50%;
              animation: spin 0.85s linear infinite;
            }
            .shell__text {
              margin: 0;
              font-size: 14px;
              color: #8f9db0;
            }
            .shell__error {
              display: none;
              flex-direction: column;
              align-items: center;
              gap: 16px;
            }
            .shell.is-failed .shell__loading { display: none; }
            .shell.is-failed .shell__error { display: flex; }
            .shell.is-failed .shell__text { color: #556579; }
            .shell__retry {
              min-height: 40px;
              padding: 0 24px;
              border: 0;
              border-radius: 999px;
              background: #1f5fd6;
              color: #ffffff;
              font: inherit;
              font-size: 14px;
              font-weight: 600;
              cursor: pointer;
            }
            @keyframes spin { to { transform: rotate(360deg); } }
          </style>
        </head>
        <body>
          <div id="shell" class="shell">
            <div class="shell__bar">
              <button id="close-btn" type="button" class="shell__close" aria-label="\(closeLabel)">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12"/>
                </svg>
              </button>
            </div>
            <div class="shell__body">
              <div class="shell__loading" style="display:flex;flex-direction:column;align-items:center;gap:14px;">
                <div class="shell__spinner" aria-hidden="true"></div>
                <p class="shell__text">\(loadingText)</p>
              </div>
              <div class="shell__error">
                <p class="shell__text">\(failedText)</p>
                <button id="retry-btn" type="button" class="shell__retry">\(retryText)</button>
              </div>
            </div>
          </div>
          <script>
            (function() {
              var cfg = \(configJson);
              var shell = document.getElementById('shell');
              var ready = false;
              var timer = null;

              function post(msg) {
                try { window.webkit.messageHandlers.masterbox.postMessage(msg); } catch (e) {}
              }
              function fail() {
                if (ready) return;
                clearTimeout(timer);
                shell.classList.add('is-failed');
              }

              document.getElementById('close-btn').addEventListener('click', function() {
                post({ event: 'close' });
              });
              document.getElementById('retry-btn').addEventListener('click', function() {
                post({ event: 'reload' });
              });

              window.MasterBoxChat = window.MasterBoxChat || [];
              window.MasterBoxChat.push(
                ['on', 'ready', function() {
                  ready = true;
                  clearTimeout(timer);
                  shell.style.display = 'none';
                }],
                ['on', 'close', function() {
                  post({ event: 'close' });
                }],
                ['on', 'unread', function(count) {
                  post({ event: 'unread', count: Number(count) || 0 });
                }],
                ['open']
              );

              timer = setTimeout(fail, 10000);
              var script = document.createElement('script');
              script.src = 'https://masterboxapp.masterappinc.com/c/widget.js';
              script.async = true;
              script.setAttribute('data-link', cfg.link);
              script.setAttribute('data-button', 'none');
              script.setAttribute('data-src', cfg.src || 'masterdriver');
              if (cfg.locale) script.setAttribute('data-locale', cfg.locale);
              if (cfg.token) script.setAttribute('data-token', cfg.token);
              script.onerror = fail;
              document.body.appendChild(script);
            })();
          </script>
        </body>
        </html>
        """

        let baseUrl = URL(string: "\(hostOrigin)/support") ?? URL(string: "https://masterdriverapp.masterappinc.com/support")!
        webView.loadHTMLString(html, baseURL: baseUrl)
    }

    func dismissChat(completion: (() -> Void)? = nil) {
        guard !didNotifyClose else {
            completion?()
            return
        }
        didNotifyClose = true
        dismiss(animated: true) { [onClosed] in
            onClosed()
            completion?()
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let event = body["event"] as? String else { return }

        switch event {
        case "close":
            dismissChat()
        case "reload":
            loadHostDocument()
        case "unread":
            if let count = body["count"] as? Int {
                onUnread(max(0, count))
            }
        case "storageSet":
            if let key = body["key"] as? String, let value = body["value"] as? String {
                var stored = (UserDefaults.standard.dictionary(forKey: Self.storageDefaultsKey) as? [String: String]) ?? [:]
                stored[key] = value
                UserDefaults.standard.set(stored, forKey: Self.storageDefaultsKey)
            }
        case "storageRemove":
            if let key = body["key"] as? String {
                var stored = (UserDefaults.standard.dictionary(forKey: Self.storageDefaultsKey) as? [String: String]) ?? [:]
                stored.removeValue(forKey: key)
                UserDefaults.standard.set(stored, forKey: Self.storageDefaultsKey)
            }
        default:
            break
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else {
            decisionHandler(.allow)
            return
        }

        let isMainFrame = navigationAction.targetFrame?.isMainFrame ?? true
        let isMasterBoxChatFrame = (url.host?.lowercased() == "masterboxapp.masterappinc.com") && url.path.hasPrefix("/c/")
        if navigationAction.navigationType == .linkActivated,
           !isMasterBoxChatFrame,
           let scheme = url.scheme?.lowercased(),
           (scheme == "http" || scheme == "https") {
            presentInAppBrowser(url)
            decisionHandler(.cancel)
            return
        }

        // The host document itself (loadHTMLString with the public base URL) and about:blank load in place.
        if isMainFrame,
           navigationAction.navigationType != .other,
           let host = url.host?.lowercased(),
           !host.hasSuffix("masterdriverapp.masterappinc.com") && url.scheme != "about" {
            presentInAppBrowser(url)
            decisionHandler(.cancel)
            return
        }

        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = navigationAction.request.url,
           let scheme = url.scheme?.lowercased(),
           (scheme == "http" || scheme == "https") {
            presentInAppBrowser(url)
        }
        return nil
    }

    private func presentInAppBrowser(_ url: URL) {
        let safari = SFSafariViewController(url: url)
        safari.modalPresentationStyle = .pageSheet
        present(safari, animated: true)
    }
}
