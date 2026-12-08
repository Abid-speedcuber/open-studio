# Privacy

Open Studio runs on the host’s computer. It has no analytics, advertising, external AI inference, automatic diagnostic uploads, or maintainer-operated recording service. Camera and microphone access begins when a participant enables devices. Voice enhancement runs locally. An explicit studio end or removal closes the guest’s media connections and stops its active microphone/camera capture; already-staged recording packages remain available for recovery.

## Network connections

- The host serves the guest UI and room coordination through its configured endpoint. Live media and recording packages travel over encrypted WebRTC; recording packages use reliable ordered data channels and are acknowledged after native host persistence.
- Direct calls use encrypted WebRTC. Participants may learn each other’s network addresses. Custom STUN/TURN can be configured; remote studios use Cloudflare public STUN by default unless disabled. Local-computer-only studios do not add public STUN. STUN sees discovery requests and addresses, not recordings; TURN relays encrypted WebRTC traffic.
- Optional ngrok downloads/updates contact its vendor. The app keeps a private agent and configuration rather than reusing system credentials. Starting a tunnel exposes the guest service through that provider.
- A tunnel or reverse proxy that terminates TLS can access the pages and room coordination it serves, including names and connection metadata. Live media and recording payloads do not use HTTP/WebSocket tunnel routes. As with any provider serving application code, trust in that provider is still required.
- Endpoint checks contact the configured host URL. The optional legacy Cloudflare adapter contacts its operator only when deliberately configured.

## Stored data

The desktop profile stores the selected recording folder and host/device/audio/network choices. Saved ngrok tokens and TURN credentials use OS encryption when available; otherwise they remain in memory for that run. The app does not encrypt recording files at rest.

The host receives media packages, display names, timing, and integrity metadata in the chosen folder. Originals are preserved during export/recovery. Guests temporarily stage unacknowledged packages in IndexedDB, with a configurable 1.5 GB default allowance per origin, automatically reduced using browser storage estimates to leave room for export and a reserve (128 MiB fallback when estimates are unavailable), and delete them after host persistence is acknowledged. Browser eviction, clearing site data, changing tunnel origins, and crashes can lose undelivered data. The app attempts a ZIP backup download after capture/transfer failure; manual export is also available. Exports keep the IndexedDB originals and contain recording media, so treat them as private files.

Invitations contain bearer capabilities in URL fragments. Do not publish invitations, credentials, or full network logs. A short reconnect can restore identity/admission/consent for up to 60 seconds using a capability held only in session memory. Full reload is a fresh join. Room and bounded activity state are held in host memory and cleared at shutdown.

## Consent and OBS

Source recording requires participant consent and shows a recording indicator. During a take, guests can request host-approved recording exclusion or leave to stop their own capture immediately. The interface shows that recording continues until exclusion is approved. If the host requires recording again, the permission granted when joining covers resuming that guest’s track. Guest consent or device changes never stop the host’s take. Saved files cannot be remotely revoked; hosts and guests should agree on retention and sharing. Other software can record received media independently.

OBS output is separately enabled by the host. Before joining, guests see a recording and livestream notice; choosing any join option grants recording and broadcast permission for that studio session, including OBS output enabled later. Guests can request host-approved recording exclusion or leave the studio. It uses a loopback-only service and private solo/group links, which OBS may save in scene collections. Local viewers receive live media, not raw source packages or room/upload credentials. Disabling output, rotating links, closing the studio, or revoking permission expires the affected access. OBS can record or broadcast independently of Open Studio’s recording controls.

Original microphone recording bypasses app voice effects by default. Processed recording is an explicit choice. Echo cancellation is enabled by default for speaker-safe calls and can affect the recorded input independently of app voice effects. It can be disabled for headphone/untreated capture. Other native capture options or device firmware can also affect the input. Local listening volume/deafen do not alter other participants’ originals or OBS output.
