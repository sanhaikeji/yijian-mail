#!/usr/bin/env python3
"""Open 驿简 Mail in WebKitGTK 4.1 (same engine as Linux Tauri) and read HTML bodies."""
import json
import os
import sys
import gi

gi.require_version("Gtk", "3.0")
gi.require_version("WebKit2", "4.1")
from gi.repository import Gtk, WebKit2, GLib

URL = os.environ.get("YIJIAN_URL", "http://127.0.0.1:4371/")
MODE = os.environ.get("YIJIAN_HTML_MODE", "default")  # default | inline | iframe
TIMEOUT_MS = 25000

INJECT = {
    "inline": "window.__YIJIAN_MAIL_HTML_INLINE = true;",
    "iframe": "window.__YIJIAN_MAIL_HTML_IFRAME = true; window.__YIJIAN_MAIL_HTML_BLOB = true;",
    "default": "",
}.get(MODE, "")

PROBE_JS = r"""
window.__YIJIAN_PROBE = null;
(async () => {
  try {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const deadline = Date.now() + 18000;
    while (Date.now() < deadline) {
      const n = document.querySelectorAll('.mail-item').length;
      if (n >= 3) break;
      await sleep(200);
    }
    const items = [...document.querySelectorAll('.mail-item')];
    const subjects = items.map((el) => (el.querySelector('.mi-subject') || el).textContent.trim());
    const rows = [];
    for (const el of items) {
      const subject = (el.querySelector('.mi-subject') || el).textContent.trim();
      el.click();
      await sleep(80);
      let mounted = false;
      for (let i = 0; i < 25; i++) {
        const host = document.querySelector('.mail-html-host');
        if (host && (host.querySelector('.mail-html-inline, .mail-html-frame') || host.dataset.mounted)) {
          mounted = true;
          break;
        }
        const plain = document.querySelector('.msg-body');
        if (plain && (plain.innerText || '').trim().length > 8 && !document.querySelector('.mail-html-host')) {
          mounted = true;
          break;
        }
        await sleep(120);
      }
      const host = document.querySelector('.mail-html-host');
      const iframe = host && host.querySelector('iframe.mail-html-frame');
      const inline = host && host.querySelector('.mail-html-inline');
      let frameText = '';
      let frameErr = '';
      if (iframe) {
        try {
          const doc = iframe.contentDocument;
          frameText = ((doc && doc.body && (doc.body.innerText || doc.body.textContent)) || '').replace(/\s+/g, ' ').trim();
        } catch (e) {
          frameErr = String(e && e.message || e);
        }
      }
      const inlineText = inline ? (inline.innerText || '').replace(/\s+/g, ' ').trim() : '';
      const bodyText = ((document.querySelector('.msg-body') || {}).innerText || '').replace(/\s+/g, ' ').trim();
      const avatars = document.querySelectorAll('.msg .avatar').length;
      rows.push({
        subject,
        mode: host ? (host.dataset.htmlMode || (iframe ? 'iframe' : (inline ? 'inline' : 'unknown'))) : 'plain',
        mounted,
        avatars,
        iframe: !!iframe,
        inline: !!inline,
        frameText: frameText.slice(0, 240),
        frameErr,
        inlineText: inlineText.slice(0, 240),
        bodyText: bodyText.slice(0, 240),
      });
    }
    window.__YIJIAN_PROBE = JSON.stringify({
      ua: navigator.userAgent,
      linux: /Linux/i.test(navigator.userAgent),
      flags: {
        inline: !!window.__YIJIAN_MAIL_HTML_INLINE,
        iframe: !!window.__YIJIAN_MAIL_HTML_IFRAME,
        blob: !!window.__YIJIAN_MAIL_HTML_BLOB,
        tauri: !!(window.__TAURI__ && window.__TAURI__.core),
      },
      subjects,
      rows,
    });
  } catch (err) {
    window.__YIJIAN_PROBE = JSON.stringify({ error: String(err && err.stack || err) });
  }
})();
'started';
"""

READ_JS = "window.__YIJIAN_PROBE || '';"


def main():
    Gtk.init(None)
    ctx = WebKit2.WebContext.get_default()
    ucm = WebKit2.UserContentManager()
    if INJECT:
        script = WebKit2.UserScript(
            INJECT,
            WebKit2.UserContentInjectedFrames.TOP_FRAME,
            WebKit2.UserScriptInjectionTime.START,
            None,
            None,
        )
        ucm.add_script(script)

    view = WebKit2.WebView.new_with_user_content_manager(ucm)
    win = Gtk.Window()
    win.set_default_size(1280, 840)
    win.add(view)
    win.show_all()

    out = {"ok": False}

    def fail(msg):
        out["ok"] = False
        out["error"] = msg
        Gtk.main_quit()

    def js_string(web, result):
        val = web.run_javascript_finish(result)
        jsval = val.get_js_value()
        return jsval.to_string() if jsval else ""

    poll_tries = {"n": 0}

    def on_read(web, result):
        try:
            text = js_string(web, result)
        except Exception as exc:
            fail("read js: " + str(exc))
            return
        if text:
            try:
                data = json.loads(text)
            except Exception as exc:
                fail("parse: " + str(exc) + " " + text[:200])
                return
            if data.get("error"):
                fail(data["error"])
                return
            out["ok"] = True
            out["data"] = data
            Gtk.main_quit()
            return
        poll_tries["n"] += 1
        if poll_tries["n"] > 80:
            fail("probe never finished")
            return
        GLib.timeout_add(250, lambda: view.run_javascript(READ_JS, None, on_read) or False)

    def on_start(web, result):
        try:
            js_string(web, result)
        except Exception as exc:
            fail("start js: " + str(exc))
            return
        GLib.timeout_add(300, lambda: view.run_javascript(READ_JS, None, on_read) or False)

    def on_load(web, event):
        if event != WebKit2.LoadEvent.FINISHED:
            return
        view.run_javascript(PROBE_JS, None, on_start)

    def on_fail(_web, _event, error):
        fail("load failed: " + str(error))

    view.connect("load-changed", on_load)
    view.connect("load-failed", on_fail)
    GLib.timeout_add(TIMEOUT_MS, lambda: fail("timeout") or False)
    view.load_uri(URL)
    Gtk.main()
    json.dump(out, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")
    return 0 if out.get("ok") else 1


if __name__ == "__main__":
    raise SystemExit(main())
