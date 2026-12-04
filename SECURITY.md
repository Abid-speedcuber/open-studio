# Security

Open Studio is an early preview. Use current builds and test your setup before handling sensitive recordings.

Please report vulnerabilities through GitHub’s private vulnerability reporting feature when available. Otherwise ask the maintainer for a private contact without posting exploit details or credentials in a public issue. Do not attach live invitations, private media, authtokens, TURN passwords, or unredacted session logs.

Security-sensitive areas include Electron IPC and renderer isolation, guest admission/consent, media/upload capabilities, recording paths and quotas, tool downloads, and loopback OBS access. Browser guests must never acquire native administration privileges.

Use trusted HTTPS outside loopback. Invitations and OBS URLs grant access to their holders; verify guest identities independently and rotate/close access when finished. Proxy/tunnel TLS termination has the visibility described in [Privacy](PRIVACY.md). Do not disable certificate validation, the Chromium sandbox, or OS security controls to work around connectivity problems.
