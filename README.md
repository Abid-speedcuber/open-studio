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
4. Admit guests or enable auto-admit. Guests can join without a microphone/camera and enable them later.
5. Get recording consent, then start the take. Stop and wait for **Take saved / Saved on host** before closing anything.
6. Compile to independent WAV tracks and WebM or MP4 video. FFmpeg is included in packaged builds.

Guest device access needs trusted HTTPS outside the host computer. The proxy/tunnel serves invite pages and forwards room signaling WebSockets. Live audio/video and source recording packages travel over encrypted WebRTC, directly or through a host-configured TURN server; they never use the tunnel. See [network troubleshooting](docs/TROUBLESHOOTING.md).

## Recording and recovery

Each participant captures Opus audio and VP8 video on their own device. Packages are staged in guest browser storage, transferred continuously, and removed there only after the host acknowledges a verified disk write. Live call quality and source recording quality are separate.

Pending guest storage is bounded to 128 MiB per browser origin, with a 32 MiB capture queue. Keep the guest page open until uploads finish. On failure, use **Download pending packages**; browser storage is not a guarantee against eviction, clearing data, or losing the newest unfinished fragment. Full reload does not automatically resume an old upload session.

Host folders retain original packages and metadata, including the recording stop reason. Lost host sessions are marked incomplete rather than presented as a normal completed take. Each take also includes `compile-recording.sh` (Linux) or `compile-recording.bat` (Windows), compiler helpers, and `COMPILING.txt`. Run the script later if you forgot to compile. Exports go into a new `export-*` directory without overwriting originals. Optional flags: `--mp4`, `--webm`, or `--interrupted` after closing a crashed studio. Older takes receive scripts when their destination is opened.

The app can inspect interrupted takes. To merge a guest’s `.ospack` backup into its matching host take, close the studio and use:

```sh
python3 scripts/recover-pending.py guest.ospack --recordings /path/to/recordings
```

For a crash-interrupted manifest still marked recording, add `--interrupted` only after closing the host. Preserve all originals before recovery.

Added voice effects are off by default. Echo cancellation is independently enabled for speaker calls; turn it off in Voice & sound when using headphones and requiring untreated capture. Upgrading from 0.8 enables speaker protection once for the old raw default, then remembers your choice. **Settings → Voice & sound** enables live processing. Saved microphone tracks remain original unless processed recording is selected. “Original” is still Opus-compressed and may include device firmware processing; exporting WAV does not make the original capture lossless.

## Live podcasts with OBS

1. On the host, open **OBS director** and enable **OBS output**. A green dot appears on its toolbar icon.
2. Each guest checks **Allow my live audio and video in OBS**. This is separate from source-recording consent.
3. Copy a **Solo view** link per participant, or use **Group scene** for an automatic layout.
4. In OBS on the **same host PC**, add a **Browser Source**, paste the URL, and enable **Control audio via OBS**. Use a 1920×1080 canvas; actual picture detail depends on the source.
5. Use solo sources for individual audio filters, mixing, cropping, overlays, and live scene switching. Record or stream with OBS’s own controls.

OBS filters affect its programme, not the guests’ call audio or separately saved originals. Avoid duplicating the same sound through Desktop Audio. Keep sources active across scene changes for faster switching. If audio playback is blocked, use **Interact → Enable playback**. If Browser Source is missing, install OBS with its [browser-source plugin](https://github.com/obsproject/obs-browser).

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
