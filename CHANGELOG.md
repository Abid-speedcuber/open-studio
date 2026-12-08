# Changelog

## 0.10.1

- Restored guest microphone and camera controls for every join choice, including entry without devices. Added an editable guest name, a prominent Join studio button and quieter links for joining without video, audio or both.
- Ending a native-hosted studio now notifies and disconnects guests before closing the tunnel. Guests stop local capture, close peer connections and clear participant video when the studio ends or they are removed.
- Simplified the mobile guest interface with an exclusion-request icon, a stable host-saved/total package counter and ZIP recovery controls when upload is unavailable. Offline leave saves local packages without waiting for an unreachable host.
- Added automatic compilation modes: At the end (default), On the go and Never. Live exports preserve original packages; final/manual compilation shows a blue progress-circle toast, and manual compile controls appear only in Never mode.
- Made cached media-tool setup work after moving or renaming the checkout. OpenH264 metadata is relocatable, stale build intermediates are replaced, and bundled FFmpeg now supports live export pipes.

## 0.10.0

- Calls and source-recording packages use encrypted WebRTC, directly or through a host-configured TURN relay. Ngrok serves invitations and room coordination; bulk media never falls back to the tunnel.
- Added reliable recording data channels with durable host acknowledgements, bounded fragments, backpressure and deduplication across reconnects. Upload pacing adapts to call quality while keeping healthy connections caught up.
- Simplified guest entry to three join choices with recording/livestream disclosure and session permission granted at entry. Recording exclusion remains host-controlled, and guest actions cannot stop the host’s take.
- Added configurable 1.5 GB guest backups, automatically reduced using browser storage estimates to reserve export space and a storage cushion. Unsent packages can be downloaded as ZIP, shared on supported phones and recovered with the included Python helper without replacing originals.
- Removed default session and participant recording-size caps. Optional budgets remain; hitting a participant budget no longer fails other tracks.
- Kept device changes independent of upload backlogs and prevented unrelated peer errors from finalizing an armed host take.
- Clarified OBS monitoring setup to prevent duplicate audio and delayed self-monitoring.
- Added browser, storage-safety, ZIP recovery and call-priority checks to CI. Windows setup and Linux Debian, Fedora, Arch, AppImage and portable packages are built in GitHub Actions.

<!-- marjuk06 start -->

## 0.9.1

- Added Linux GitHub builds with portable archives, SHA-256 checksums, media-tool caching and tagged-release uploads.

- Added `build.ps1` so Windows users can build, audit, package, and generate the NSIS installer directly from PowerShell.
- Updated `scripts/package-windows-installer.mjs` to auto-detect `makensis.exe` from standard and user-local Windows NSIS installation paths when `STUDIO_NSIS` is unset.
- Added `d2d1.dll` and `avicap32.dll` to the Windows 10+ system DLL allowlist in `scripts/windows-dependencies.ts` for packaged LGPL FFmpeg binaries.
- Updated `tests/pending-recovery.test.ts` to resolve `python`, `py`, or `python3` cross-platform instead of failing on the Windows Store `python3` alias.
- Updated `tests/native-storage.test.ts` to use directory junctions on Windows and handle unprivileged `EPERM` symlink restrictions cleanly.
- Added `scripts/windows-signing.mjs` and wired optional automatic code-signing hooks into `scripts/package-desktop.mjs`, `scripts/package-windows-installer.mjs`, and `scripts/windows-installer.nsi` (supports `STUDIO_SIGN_COMMAND` or `STUDIO_CERT_FILE` via `signtool.exe`, including `ffmpeg.exe`, `open-studio.exe`, `Uninstall.exe`, and the final Setup `.exe`).
- Added `.github/workflows/release-windows.yml` to automatically build, verify, optionally sign (SignPath.io / `signtool` / Azure Trusted Signing), and publish `Open-Studio-<version>-Setup-x64.exe` on `main` pushes, `v*` tag pushes, or manual workflow dispatch.
- Added `docs/WINDOWS_SIGNING.md` with step-by-step instructions for setting up free SignPath.io open-source signing, Azure Trusted Signing, or local `.pfx` certificates.

<!-- marjuk06end -->

## 0.9.0

- Host-owned takes continue through guest device changes, exclusion requests, capture failures and departure. Recording exclusion requires host approval; leaving stops the guest’s own capture.
- Replaced repeated pending-backup scans with atomic IndexedDB byte accounting; existing backups migrate without deletion and new uploads do not rescan the backlog.
- Capture changes create timestamped periods in the same take, with compilation and manual recovery support. Added per-track interruption/upload warnings.
- Participant audio popups dismiss on outside taps, Escape or their options toggle, including mobile.
- Replaced compatibility-relay audio scheduling with continuous AudioWorklet playback, bounded jitter buffering and startup/rebuffer fades. Prioritized voice over reduced-rate fallback video.
- Enabled native echo cancellation independently of voice effects; migrated the previous raw preset’s unsafe speaker default once while preserving subsequent choices.
- Persisted recording stop reasons and distinguished lost/replaced host sessions from intentional completion. Added host sleep prevention while a studio is running.
- Fixed playback setup when an existing participant stream gains an audio track.

## 0.8.0

- Separated device setup from studio-entry progress; media icons now reflect absent, disabled, ended and interrupted tracks. Fixed capture replacement stopping the newly installed track.
- Raw audio is the new-profile default. Voice presets, RNNoise, browser suppression and dynamics remain opt-in and adjustable during calls.
- ngrok checks display “ngrok is up to date” after successful verification and retain the existing installation when no update is needed.
- Added an active OBS indicator, guest meeting layout with a People drawer, and phone-friendly persistent controls.

- Each recording folder gets an OS-specific compilation script and a portable compiler snapshot; older takes are backfilled when opening their destination. Exports preserve original packages.

- Added optional OBS director mode with participant previews, guest-invite copying, per-participant Solo view and automatic Group scene Browser Source links, optional names and video-only output.
- OBS viewers use a separate loopback-only capability/signaling service and no room participant slots, device permissions or recording-upload credentials.
- Added independent guest permission for live OBS output, visible output state, source revocation and link rotation. Native source-recording consent and take controls remain independent.
- Host forwards available live streams; consenting direct guest-to-host video can use up to 2.5 Mbps without another guest connection. OBS output adds host encoding cost and does not replace source-quality recording.
- Reused existing WebRTC instead of embedding VDO.Ninja or depending on its services. Physical OBS/CEF and Windows output validation depend on the installed OBS browser plugin and remain separate from browser-page tests.

## 0.7.0

- Improved direct-call setup with an opt-out public STUN default for remote studios. Local-only mode does not add it.
- Enabled up to 30 fps call/compatibility video, fresh-frame capture and interactive audio playback, with encoder/backpressure pacing. No numerical latency promise is made.
- Guest capture stages packages independently of network ACKs; payloads are loaded one at a time and sent as paced bounded pieces. Added persistent pending-backup indicators and strict failed-transfer completion checks.
- Replaced recording-wide settings locks with live edits, warnings and controlled capture transitions. Folder changes keep the active take in its original root and apply to new takes. Staged tool changes preserve running versions.
- New settings use browser noise reduction by default; saved choices remain. Host-side RNNoise offload was declined and is not implemented.
- Added installation, recovery and network troubleshooting guides with a redacted support checklist.

## 0.6.0

- Added automatic authenticated host HTTPS live-call relay when direct WebRTC cannot connect across routers. No separate TURN account or UDP port forwarding is needed for this compatibility route.
- Preserved independent source-quality recording capture/uploads; compatibility calls use wideband mono audio and 320×180 video at up to 8 fps.
- Added admission-scoped routing, buffer/rate/image bounds, live reconnection and route diagnostics. Kept direct WebRTC and custom STUN/TURN support.
- Windows setup detects an existing version, explains the in-place update and reuses its installation directory without uninstalling or deleting the user profile/recordings.

## 0.5.1

- Keep first ngrok setup and token input usable while opening external account pages or configuring a local studio.
- Explain installed-agent update restrictions and add official-download executable import into isolated app-managed storage.

## 0.5.0

- Confirm Leave and host window-close; drain recording packages before ending the studio.
- Resume authenticated participant identities/admission/consent across short interruptions, keeping WebRTC and local source capture alive; record controls also travel on the media connection.
- Add remembered consent-aware auto-admission, waiting/join notifications, adjustable notification sounds, and targeted/all-guest consent reminders.
- Add local participant mute and amplification to 200%, deafen with volume restoration, shared playback/meter context, optional push-to-talk, guarded shortcuts and compact session activity.
- Stage queued guest packages promptly and serialize retries/persistence acknowledgements; preserve original WAVs for external editing. In-app cleanup was removed from scope by request.

## 0.4.0

- Record continuous local audio/video sources on each device, with ordered fragment transfer and durable host acknowledgements; preserve legacy take exports.
- Default to original microphone recording, with optional processed host audio; constrain call-video load separately from source capture.
- Allow generated editable names and device-free joining, with separate microphone/camera enable controls after entry.
- Require recording consent before late admission and register the newcomer without stopping the existing take.
- Stage unacknowledged guest fragments in bounded IndexedDB storage, drain final uploads before saving, and provide pending-package download/manual recovery.

## Unreleased

- Initial local engineering foundation, static frontend and capability-authenticated Worker signaling.
- Native WebRTC mesh, device preflight, host admission, room locking, call controls and genuine connection diagnostics.
- Protocol tests, browser integration coverage, CI and architecture/security/privacy documentation.
- Recording, source transfer, export, recovery, DSP and synchronization are not implemented.

## Native self-hosted migration (unreleased)

- Preserved renderer design, WebRTC mesh, device controls and original optional-adapter tests.
- Added Electron host with isolated native bridge, on-demand embedded signaling, served browser guest assets and configurable host-managed connectivity/ICE.
- Added native independent incoming-stream recording with guest consent, bounded binary IPC, synchronized segment/journal writes, disk quotas and recovery integrity verification.
- Added Linux portable packaging and native-host/browser-guest media validation. Source-quality recording, aligned exports, real-network/mobile testing and cross-platform release validation remain incomplete.
