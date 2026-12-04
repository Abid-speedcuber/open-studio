# Capability spike against the actual system webview used by Tauri on Linux.
import gi
import json

gi.require_version('Gtk', '3.0')
gi.require_version('WebKit2', '4.1')
from gi.repository import Gtk, WebKit2, GLib

view = WebKit2.WebView()
window = Gtk.Window()
window.add(view)
window.show_all()


def complete(webview, result):
    try:
        value = webview.run_javascript_finish(result).get_js_value().to_string()
        print(value, flush=True)
    except Exception as error:
        print(json.dumps({'error': str(error)}), flush=True)
    Gtk.main_quit()


def loaded(webview, event):
    if event == WebKit2.LoadEvent.FINISHED:
        webview.run_javascript('JSON.stringify({webview:navigator.userAgent,secure:isSecureContext,rtc:typeof RTCPeerConnection,mediaDevices:typeof navigator.mediaDevices,mediaRecorder:typeof MediaRecorder,audioWorklet:typeof AudioWorkletNode,webAssembly:typeof WebAssembly,webCodecs:typeof VideoEncoder})', None, complete)

view.connect('load-changed', loaded)
view.load_html('<html><title>Webview capability probe</title></html>', 'http://localhost/')
GLib.timeout_add_seconds(15, lambda: (print('Probe timed out', flush=True), Gtk.main_quit(), False)[-1])
Gtk.main()
