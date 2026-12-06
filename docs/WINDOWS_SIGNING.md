<!-- marjuk06 start -->

# Windows Code Signing Setup

Packaged Windows builds (`Open-Studio-<version>-Setup-x64.exe`) are unsigned by default. On Windows 11 systems with **Smart App Control** or **SmartScreen** enabled, unsigned executables may be blocked or show warnings.

The repository is already configured with automatic signing hooks in:

- `scripts/windows-signing.mjs`
- `scripts/package-desktop.mjs`
- `scripts/package-windows-installer.mjs`
- `scripts/windows-installer.nsi`
- `.github/workflows/release-windows.yml`

Only the **repository owner / admin** needs to configure one of the options below once in GitHub **Settings → Secrets and variables → Actions**.

## Option 1: SignPath.io (Free for Open-Source)

SignPath Foundation provides free code signing for qualifying open-source GitHub repositories.

1. Go to [about.signpath.io/product/open-source](https://about.signpath.io/product/open-source) and apply for an Open Source organization, linking this GitHub repository (`Abid-speedcuber/open-studio`).
2. Once approved, in SignPath create:
   - A **Project** linked to the repository
   - A **Signing Policy** (e.g., `release-signing`)
   - An **Artifact Configuration** matching `Open-Studio-*-Setup-x64.exe`
   - A **GitHub Actions CI User** and generate its API token
3. In GitHub **Settings → Secrets and variables → Actions**:
   - **Variables** (`Variables` tab):
     - `SIGNPATH_ENABLED` = `true`
     - `SIGNPATH_ORGANIZATION_ID` = `<your-organization-id>`
     - `SIGNPATH_PROJECT_SLUG` = `<your-project-slug>`
     - `SIGNPATH_SIGNING_POLICY_SLUG` = `<your-signing-policy-slug>`
     - `SIGNPATH_ARTIFACT_CONFIGURATION_SLUG` = `<your-artifact-config-slug>`
   - **Secrets** (`Secrets` tab):
     - `SIGNPATH_API_TOKEN` = `<your-signpath-api-token>`

After this, every `Release Windows Installer` workflow run will automatically submit and sign the installer.

## Option 2: Custom Signing Command (Azure Trusted Signing)

If you use **Azure Trusted Signing** (or another CLI signing tool), set a single secret:

- `WINDOWS_SIGN_COMMAND`: Full signing command with `{file}` as the file placeholder (for example, `TrustedSigningCli ... --file {file}`).

When set, the build automatically signs:

1. `ffmpeg.exe` and `open-studio.exe`
2. `Uninstall.exe`
3. `Open-Studio-<version>-Setup-x64.exe`

## Option 3: Local `.pfx` Certificate (`signtool.exe`)

For local builds with `./build.ps1` or CI using a `.pfx` file:

- `STUDIO_CERT_FILE` (or GitHub secret `WINDOWS_CERT_FILE`): Path to the `.pfx` certificate
- `STUDIO_CERT_PASSWORD` (or GitHub secret `WINDOWS_CERT_PASSWORD`): Certificate password
- `STUDIO_TIMESTAMP_URL` (optional, defaults to `http://timestamp.digicert.com`)

<!-- marjuk06end -->
