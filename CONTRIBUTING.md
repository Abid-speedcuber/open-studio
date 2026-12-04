# Contributing

Open an issue describing the problem or propose a focused pull request. Include what changed, how you checked it, and any remaining limitations. Original contributions are MIT licensed.

## Development

Use Node.js 24+ and `npm ci`. [Build instructions](docs/BUILDING.md) cover native tools and packaging. Run checks relevant to the change; media, persistence, permissions, and recovery changes need meaningful failure-path checks. Do not report an untested platform or simulated transport as verified hardware support.

## Code layout

- `apps/web`: React studio, guest UI, settings, and OBS output pages.
- `apps/desktop`: Electron main process, native IPC, and packaging entry points.
- `native`: embedded host, recording storage, FFmpeg export, private ngrok, and local OBS signaling.
- `packages`: protocol, WebRTC, audio processing, capture/upload, and platform contracts.
- `apps/signaling`: optional legacy Cloudflare calls-only adapter; not required by normal desktop hosting.
- `tests`: unit, browser, and native integration checks.

Keep native filesystem and administration APIs out of browser guests. Validate IPC and public messages. Only acknowledge packages after successful persistence, bound queues/storage, and preserve originals on failures. The public guest endpoint and loopback-only OBS output have separate capabilities and consent.

Review dependency compatibility and licensing before adding a package; update the lockfile and inventory. Never commit credentials, invitations, recordings, application profiles, or personal logs. Use synthetic fixtures for media tests. Do not create public tunnels, deploy, or publish as part of routine testing.
