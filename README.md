# Open Studio

A free, open-source, self-hosted remote podcast studio for Windows and Linux.

**Host on your PC. Invite guests by link. Save separate audio and video tracks locally.**

Guests join in a browser without installing an app or creating an account. The host runs the desktop app, controls recording, and receives each participant’s locally captured media. Optional OBS output lets you mix, edit scenes, record, and stream a live programme.

Open Studio is an early preview. Keep the original packages and test your devices/network before an important recording. Windows builds are available, but physical Windows and mobile compatibility still need broader testing.

## What it does

- Separate participant audio/video capture, continuously uploaded to the host.
- Start, pause, resume, markers, recovery, and WAV plus WebM/MP4 exports.
- Raw voice effects by default, echo protection for calls, and optional RNNoise, EQ, expansion, compression, and limiting.
- Browser guests, optional devices, admission controls, consent reminders, and short reconnects.
- Private in-app ngrok setup or your own HTTPS reverse proxy.
- OBS director with solo feeds, group scenes, and separate guest output consent.
- Saved host settings and Windows updates without uninstalling the previous version.

No subscriptions, watermarks, mandatory cloud recording, or maintainer-operated servers. Optional tunnel/relay providers have their own terms and limits.

## Get started

Build from source using the commands below. Build outputs are written to `release/` and are not committed to this repository:

- **Windows:** run `Open-Studio-<version>-Setup-x64.exe`. To update, close the app and run the newer installer under the same Windows account. Settings and recordings are preserved.
- **Linux:** builds provide `.deb` (Ubuntu/Debian), `.rpm` (Fedora), `.pkg.tar.zst` (Arch), AppImage, and the portable archive. See [installation and compatibility](docs/BUILDING.md#distributable-builds). Native packages add the Open Studio launcher; AppImage includes the same icon. The baseline is Ubuntu 22.04 / Debian 12 or compatible newer libraries.

1. Choose a recording folder with enough free space.
2. For remote guests, open **Settings → Integrations**, set up ngrok, and enter your own account authtoken. Select **Automatic ngrok tunnel** under **Connection**. You can use your own HTTPS proxy instead.
3. Create a studio and share its fresh invitation. A local-computer-only link will not work on another device.
4. Guests choose **Join studio**, **Join without video**, **Join without mic**, or **Join without mic and video**, with a recording and livestream notice shown before entry. Admit guests or enable auto-admit.
5. Start the take. Joining grants recording and livestream permission for the session. Stop and wait for **Take saved / Saved on host** before closing anything.
6. Compile to independent WAV tracks and WebM or MP4 video. FFmpeg is included in packaged builds.

Guest invitations show an editable name and one prominent **Join studio** button, with quiet links for **Join without video**, **Join without mic**, and **Join without mic and video**. The join screen explains recording and livestreaming before entry; choosing an option grants permission for that session. No separate recording or OBS checkbox is required. Guests receive a generated name and can change it before or after joining. If devices are unavailable, they can still enter and enable devices later. Host admission follows the existing auto-admit setting. Guests may request host-approved recording exclusion or leave; these actions never stop the host’s take.

During the call, microphone and camera controls remain available regardless of the join choice. Recording exclusion uses a slashed-circle button. The bottom-right counter shows packages saved on the host / packages created so far. ZIP recovery appears there when uploads are unavailable, including after a disconnect, kick, studio end or departure with unsent packages. Backup export is also available in Settings. Ending a studio closes guest media and devices before shutting down the public tunnel.

Guest device access needs trusted HTTPS outside the host computer. The proxy/tunnel serves invite pages and forwards room signaling WebSockets. Live audio/video and source recording packages travel over encrypted WebRTC, directly or through a host-configured TURN server; they never use the tunnel. See [network troubleshooting](docs/TROUBLESHOOTING.md).

## Recording and recovery

Each participant captures Opus audio and VP8 video on their own device. Packages are staged in guest browser storage, transferred continuously, and removed there only after the host acknowledges a verified disk write. Live call quality and source recording quality are separate.

Pending guest storage defaults to **1.5 GB per browser origin**, adjustable in **Settings → Guest backups**, with a 32 MiB capture queue. The choice is remembered on that device/origin. Keep the guest page open until uploads finish. After a capture/transfer failure, the app attempts a backup ZIP download; if blocked by the browser, use **Download backup ZIP**. Export keeps the browser originals. The ZIP includes numbered packages, recovery instructions and a Python 3 recovery helper. On supported phones, **Share exported ZIP** opens the system share sheet after export; otherwise share it from Files/Downloads. Keep the studio in the foreground during recording/export. Healthy calls upload continuously with adaptive pacing; elevated loss, jitter or latency makes uploads back off, with severe congestion temporarily pausing uploads. Bandwidth estimates do not permanently hold back a healthy call’s uploads. If a connection cannot sustain both the call and recording transfer, the unsent backlog remains available for ZIP recovery. The effective cap is reduced using the browser’s available-storage estimate, keeping room for a ZIP copy plus at least 256 MiB of reserve; without an estimate, a conservative 128 MiB cap applies. This cannot guarantee device-wide free space. Existing backups are never deleted to make room; browser storage is not a guarantee against eviction, clearing data, or losing the newest unfinished fragment. Full reload does not automatically resume an old upload session.

Recording size is unlimited by default for both sessions and participants; the 256 MiB free-disk reserve still applies. Optional budgets are available in Recording settings and apply to the next studio. Guest browser backlog limits remain separate.

**Settings → Recording → Auto compile recording** defaults to **At the end**. **On the go** produces per-device-period WAV/video exports in `export-live-*` while packages arrive, then produces the normal aligned export at the end; this uses extra CPU and disk space. Live video exports are separate from audio; final MP4 exports include companion audio where available. A live encoder failure never stops source recording; the final export uses original packages. **Never** keeps automatic compilation off and shows manual compile controls. Final/manual exports show a progress-circle toast driven by FFmpeg progress. Original packages are preserved in every mode.

Host folders retain original packages and metadata, including the recording stop reason. Lost host sessions are marked incomplete rather than presented as a normal completed take. Each take also includes `compile-recording.sh` (Linux) or `compile-recording.bat` (Windows), compiler helpers, and `COMPILING.txt`. Run the script later if you forgot to compile. Exports go into a new `export-*` directory without overwriting originals. Optional flags: `--mp4`, `--webm`, or `--interrupted` after closing a crashed studio. Older takes receive scripts when their destination is opened.

The app can inspect interrupted takes. To merge a guest’s `.zip` backup (older `.ospack` files are also supported) into its matching host take, close the studio and use:

```sh
python3 scripts/recover-pending.py guest.zip --recordings /path/to/recordings
```

For a crash-interrupted manifest still marked recording, add `--interrupted` only after closing the host. Preserve all originals before recovery.

Added voice effects are off by default. Echo cancellation is independently enabled for speaker calls; turn it off in Voice & sound when using headphones and requiring untreated capture. Upgrading from 0.8 enables speaker protection once for the old raw default, then remembers your choice. **Settings → Voice & sound** enables live processing. Saved microphone tracks remain original unless processed recording is selected. “Original” is still Opus-compressed and may include device firmware processing; exporting WAV does not make the original capture lossless.

## Live podcasts with OBS

1. On the host, open **OBS director** and enable **OBS output**. A green dot appears on its toolbar icon.
2. Guests agree to recording and livestreaming when they choose a join option. Their permission also covers OBS output enabled later in that studio session.
3. Copy a **Solo view** link per participant, or use **Group scene** for an automatic layout.
4. In OBS on the **same host PC**, add a **Browser Source**, paste the URL, and enable **Control audio via OBS**. In **Advanced Audio Properties**, set **Audio Monitoring → Monitor Off** and listen through Open Studio. Use a 1920×1080 canvas; actual picture detail depends on the source.
5. Use solo sources for individual audio filters, mixing, cropping, overlays, and live scene switching. Record or stream with OBS’s own controls.

OBS filters affect its programme, not the guests’ call audio or separately saved originals. Capture each participant once: use group audio or solo audio sources, and avoid duplicate Desktop Audio or Mic/Aux capture. Use **Video only** links when adding extra visual layouts. Close any source links playing in ordinary browser tabs. Monitoring the group feed plays your own microphone back to you; monitoring guest feeds while listening through Open Studio doubles their sound. Keep sources active across scene changes for faster switching. If audio playback is blocked, use **Interact → Enable playback**. If Browser Source is missing, install OBS with its [browser-source plugin](https://github.com/obsproject/obs-browser).

Output uses a separate loopback-only service; OBS viewers do not consume guest slots. Links expire on studio close, output disable, rotation, or consent revocation. Do not share these private links. Up to eight viewer pages are supported, with extra host encoding load. OBS receives available live-call media, not source-quality packages. VDO.Ninja is not embedded or required.

## Build from source

Requires Node.js 24+, npm, and a desktop environment with Electron’s system libraries.

```sh
npm ci
npm run desktop
```

To create distributable builds:

```sh
./build.sh --linux
./build.sh --windows
./build.sh --all
```

See [building and development](docs/BUILDING.md) for native dependencies, Windows cross-compilation, installers, and focused checks. `npm run dev` runs the frontend; normal hosting uses the desktop app.

## Current limits

Direct WebRTC is preferred; remote studios use optional public STUN. Hosts can configure TURN under **Settings → Connection → Advanced ICE configuration** for networks that block direct connections. Both live media and reliable recording data channels use that configuration. There is no HTTP/WebSocket media fallback: blocked connections show TURN guidance instead. Ngrok handles invite pages, admission, signaling and participant status, so its transfer allowance is not used for call or recording payloads. Page downloads and coordination still count toward provider limits. Direct transfers have no Open Studio monthly cap; TURN providers and internet connections have their own limits and costs. Numerical end-to-end latency improvements have not been established.

Recordings are compressed, source clocks are not drift-corrected, and multi-hour/crash/device testing is still limited. Short signaling interruptions retain identity for up to 60 seconds; a full reload is a fresh join. Device/screen changes split only that person’s local track into timestamped capture periods; the host’s take keeps running. Guests can ask the host for recording exclusion or leave; they cannot stop the take. An upload or source failure marks that track for attention while other tracks continue. Changing storage folders leaves the active take in its original folder and applies the new location to subsequent takes.

WebRTC encrypts media and recording packages in transit, including when TURN relays them. Tunnel/reverse-proxy providers can access the guest pages and room coordination they serve. See [privacy](PRIVACY.md).

## Contribute

Bug reports and contributions are welcome. Start with [troubleshooting](docs/TROUBLESHOOTING.md), [contributing](CONTRIBUTING.md), or the [changelog](CHANGELOG.md). Report vulnerabilities using the process in [security](SECURITY.md).

Original code is [MIT licensed](LICENSE). Bundled components retain their own licenses; see [third-party notices](THIRD_PARTY_NOTICES.md).
