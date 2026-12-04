# Troubleshooting: change one thing at a time

First note the **version, exact symptom, and stage of failure**. Do not label the operating system as the cause merely because the failing computer runs Windows. Keep firewall, antivirus and TLS verification enabled. Prefer explicit per-app permission corrections over disabling protections wholesale.

| Symptom                                                         | Next useful checks                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The expected settings or buttons are absent                     | Check the footer version and executable/shortcut path. Update the host and any desktop guests; close old windows.                                                                                                                                                                                            |
| ngrok setup will not complete                                   | Check Settings → Integrations for the exact error. Retry on a working Internet connection; distinguish download failure from token/tunnel failure. Official executable import is available if vendor download is blocked. A global ngrok installation is separate from the app’s private agent.              |
| ngrok exits before connecting                                   | Expand connection details and retain the sanitized `ERR_NGROK_…` code. Check the account token belongs to the intended account and inspect existing tunnels/endpoints in that account. Restarting the app cannot fix an account/session/endpoint limit. Do not paste the token into chat.                    |
| Guest cannot open the invitation                                | Confirm a fresh HTTPS invitation, an open host studio and a working tunnel. A localhost address is only reachable on the host computer; private-LAN HTTP usually cannot grant browser media access. Try the URL from mobile data to distinguish public reachability from LAN-only success.                   |
| Guest page opens but cannot join                                | Check room lock/capacity, host admission, the current invitation, host/tunnel status and WebSocket support. Note whether it says Waiting, Reconnecting, or an explicit error. A loaded HTML page is not proof that signaling works.                                                                          |
| Both participants are admitted but media says Connecting/failed | Check each tile’s route/state and device readiness. Allow about seven seconds for host relay. If relay also fails, verify that the proxy forwards `/rooms/<id>/live` WebSockets. Confirm both clients are current. STUN can improve direct connections; custom TURN may be needed for some networks.         |
| Connected but no camera/microphone                              | Enable devices, check mute/camera-off and browser/OS privacy permissions, and verify the intended input in Settings → Devices. Check the local preview/meter before blaming the remote path. Test camera and microphone independently. Close another app holding an exclusive device.                        |
| You can see video but hear nothing                              | Check local deafen, per-participant volume, system output/speaker selection and browser autoplay permission. Tap/click the page if it asks to enable sound. Compare the sender’s input/output meter and microphone test; a moving input meter alone does not prove outgoing processed audio contains speech. |
| Broken live audio, but original recording is better             | Compare RNNoise with browser suppression/bypass on the sender. Try lower recording resolution/bitrate, fewer participants and no simultaneous export. Note CPU load and route. This distinguishes processing pressure from network delivery; it does not prove RNNoise is always responsible.                |
| High latency or frozen video                                    | Compare direct versus host relay, then compare without recording. Note RTT in tile options when available; RTT is not full camera-to-screen delay. Use the remote picture, not the local preview. Try wired networking or another Wi-Fi/mobile connection and reduce capture load.                           |
| Packages keep accumulating                                      | Keep the guest page open. Check host disk space, permissions, recording status and whether `/rooms/<id>/media` upgrades correctly. Reduce recording bitrate/resolution for the next take. Download pending backups before leaving; do not clear site data or change the tunnel hostname as a first step.     |
| Recording stopped or is incomplete                              | Check for withdrawn consent, device termination, buffer/storage failures and upload timeout. Preserve originals and read the visible error/export report. Missing data should not be assumed recoverable merely because some packages exist.                                                                 |
| Compilation fails or files seem missing                         | Look in the folder used for that take, including a previous destination. Verify FFmpeg status and free space. Keep originals/metadata, read `export-report.json` if present and retain the exact error. Importing a custom FFmpeg can change codec availability.                                             |

A public-endpoint check tests HTTP/WebSocket access **from the host computer**. It cannot certify that a guest on another ISP can connect, and it does not measure live-call latency. Open a fresh invitation from a genuinely separate network for that check.

### Isolate computer, browser and network

Use the same build and a short noncritical test session. Record the result of each comparison:

1. Keep the host PC unchanged; have a guest try another current browser with a fresh invitation.
2. Keep both PCs unchanged; change one network, for example connect the failing host to a phone hotspot. Account for hotspot data limits.
3. Put another PC on the failing host’s original network and repeat. Try another PC on the same network before concluding that the operating system is responsible.
4. Swap host/guest roles between the same two machines, noting which public endpoint and account are used.
5. Repeat audio-only, then video, then recording. Turn off optional RNNoise and export for the lightest baseline.

If a machine works on a hotspot but fails on the original network, investigate that network path. If another Windows PC works on the same network, investigate the original PC’s installation, permissions or security software. Neither result proves that all other possibilities are excluded. Do not compare two different builds and call it an OS test.

### Reporting a problem

Copy this template, redact secrets, and attach the exact visible error rather than a paraphrase:

```text
Open Studio version and executable/installer filename:
Host OS/version and guest OS/browser/version:
Host connection mode (local / private ngrok / own HTTPS proxy):
Same LAN or different networks; Wi-Fi/Ethernet/mobile; VPN/proxy present:
Stage reached (page / join / admission / devices / media / recording / export):
Exact visible status/error and sanitized ngrok ERR_NGROK code, if any:
Per-participant route (direct / WebRTC relayed / host relay / unavailable):
Does the local microphone test and camera preview work?
Does it fail without recording and with RNNoise bypassed?
Does audio-only work? Does reversing host/guest work?
Results on another browser, another network and another Windows PC:
Pending-package count/size, free space and local recording destination type:
Steps to reproduce, expected result, actual result:
```

**When troubleshooting:** treat the failing layer as a hypothesis, not an established cause. Ask for the missing items that separate likely causes; offer one reversible test at a time, explain what each outcome means, and avoid requesting credentials or a complete preferences dump. Never ask users to publish invitation URLs, authtokens, TURN passwords or media/resume capabilities. Browser console/network errors can help, but URLs, WebSocket frames and logs must be redacted before sharing. Do not promise that STUN, OBS, an app restart, or a firewall change will solve every connection failure. Do not prescribe disabling antivirus/firewalls, disabling TLS validation, or running permanently as administrator.
