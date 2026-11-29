# Tidy Grove

Tidy Grove is a free, open-source Mac cleaner. It scans your Mac locally and gives you a list to review before moving selected items to the Trash.

[Product page on GitHub Pages](https://pinsdev24.github.io/tidy-grove/) · [Interactive demo](https://pinsdev24.github.io/tidy-grove/demo/) · [Source versions](https://github.com/pinsdev24/tidy-grove/tags)

![Tidy Grove overview with sample data](docs/overview.png)

## Build from source

Tidy Grove runs on **macOS 13 Ventura or later** with Apple Silicon or Intel. Install Node.js 22.12 or later and the Apple Command Line Tools. The tools include Git and compile the small AppKit helper that loads app icons. If you need the tools, run `xcode-select --install` once and finish the Apple installer. [Node.js downloads](https://nodejs.org/en/download) · [Apple Command Line Tools](https://developer.apple.com/documentation/xcode/installing-the-command-line-tools)

In Terminal, clone and build the app.

```sh
git clone https://github.com/pinsdev24/tidy-grove.git
cd tidy-grove
npm ci
npm run app:mac
```

Finder reveals **Tidy Grove.app** when the build finishes. Move it to Applications and open it. Choose **Disk access** if you want to scan protected folders.

### Update an existing clone

Quit the running app and run the following inside your `tidy-grove` folder.

```sh
git pull --ff-only
npm ci
npm run app:mac
```

Use the build revealed in Finder to update the copy in Applications. To reproduce a specific version, build from a source tag and use `npm ci` to install the versions in the lockfile. [Source versions](https://github.com/pinsdev24/tidy-grove/tags) · [npm ci documentation](https://docs.npmjs.com/cli/v11/commands/npm-ci)

## What you can do

| Tool | What it does |
| --- | --- |
| **Full disk scan** | Measures the readable system and data volumes of the startup disk. Drill into the largest folders, see denied locations and review eligible files in your own home folder. The map is read-only. |
| **Quick scan** | Measures user caches, old logs, Xcode builds, installed apps and large files in Downloads or your chosen personal folder. |
| **Junk cleanup** | Reviews caches, recognized log and diagnostic files at least 30 days old, and generated Build directories inside Xcode DerivedData. |
| **Large files** | Finds personal files using at least 100 MB on disk and downloaded disk images or installer packages at least 30 days old. Results are ranked by size. |
| **Duplicates** | Compares regular files of at least 1 MB in a chosen personal folder. Size and sample checks narrow the search before full SHA-256 verification. Choose which copy to keep. |
| **App uninstaller** | Sorts apps by footprint, shows their version and last use when Spotlight has it, and can filter for apps unused for 90 days. Review matching data across nine user Library folders. Possible unmatched caches have their own review list. |

Scans run locally. Progress shows the phase, entry count and current location. Stopping a scan keeps the previous completed report. Duplicate hashing runs only from the Duplicates tool. The full disk scan uses file metadata to build its map, and reads app property lists to identify installed apps.

### Disk access and coverage

Run a full scan with your current permissions. Choose **Storage map → Scan coverage** to see read errors and examples of denied paths. For broader coverage, **Disk access → Open Full Disk Access** opens macOS System Settings. Choose the folders or app access appropriate for your Mac. Quit Tidy Grove, reopen it and scan again after changing permissions. A locally packaged Tidy Grove.app gives you a dedicated app to select. [Apple’s disk access guide](https://support.apple.com/en-us/149699)

The map skips symlinks, other mounted devices, mount gateways and backup trees. It measures allocated blocks, counts hard links once, and summarizes the largest folders near the top of the tree. APFS snapshots and shared blocks can make these totals differ from macOS Storage. Large-file and duplicate review skip hidden entries, app and document packages, and the top-level Library and Applications folders.

### Reviewing a cleanup

Select individual items and confirm the move in a native macOS dialog. Tidy Grove checks file identities again and moves selected items to Finder’s Trash. Files in Trash still occupy space until you decide to empty it. Scan snapshots stay in memory for the session.

App review checks caches, logs, preferences, saved state, HTTP storage, WebKit data, app support, containers and application scripts. Support data and containers can hold documents and accounts. Select those rows individually. Related files require an exact identifier and a single known installation in the scanned Applications folders. Group containers stay outside this lookup. Possible unmatched caches may belong to helpers or apps installed elsewhere. Chrome, Chromium and Visual Studio Code also have named profile directories. Tidy Grove checks for a recognizable profile inside each supported path and presents it as individually selectable app data. [Chromium profile locations](https://chromium.googlesource.com/chromium/src/+/HEAD/docs/user_data_dir.md) · [VS Code data locations](https://code.visualstudio.com/docs/setup/uninstall)

The interface uses a sandboxed Electron renderer and a restricted preload bridge. The desktop renderer works offline. Only current cleanup candidates receive IDs accepted by the Trash operation. The storage map never issues cleanup IDs for arbitrary system files.

## Develop

- `npm run dev` serves an interactive browser preview at `http://localhost:4173` with sample data.
- `npm test` exercises full disk traversal, permissions, duplicate verification and keeper protection, app ownership, cancellation, file identity checks and partial cleanup failures using temporary fixtures.
- `npm run build` checks TypeScript and builds the renderer, preload and main process. On macOS it builds the AppKit icon helper. `npm start` builds and starts the development app.
- `npm run build:site` builds the public page and interactive demo. `npm run test:preview` exercises that build in Chrome.
- On macOS, `npm run test:mac` exercises the built Electron app, including a real Trash operation on a temporary test file and cancellation of a live startup-volume scan.
- `npm run bench:scan` times a metadata scan over a freshly created fixture of 12,000 files and 122 directories. It prints the platform, count and elapsed time. Real disk times depend on the Mac, folder structure and permissions.

## Publish

The CI workflow runs tests and builds on Linux and on Apple Silicon and Intel Macs for pushes and pull requests to `main`. A manual CI run with `full_disk` enabled also completes a read-only startup-disk scan on the hosted Apple Silicon Mac and reports aggregate timing and coverage. In the public repository’s Pages settings, select **GitHub Actions** as the source. The Product page workflow then deploys changes to the site from `main`.

### Sign and notarize a Mac release

An authorized member of an Apple Developer team can configure a Developer ID Application certificate and a team App Store Connect API key that can submit notarization requests. Add the following under **Settings → Secrets and variables → Actions** in the GitHub repository. [Apple’s notarization documentation](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)

| Secret | Value |
| --- | --- |
| `MACOS_CERTIFICATE_BASE64` | Base64-encoded `.p12` export of the Developer ID Application certificate and its private key |
| `MACOS_CERTIFICATE_PASSWORD` | Password for the `.p12` export |
| `APPLE_NOTARY_KEY_BASE64` | Base64-encoded App Store Connect team API key `.p8` file |
| `APPLE_NOTARY_KEY_ID` | Key ID for the `.p8` file |
| `APPLE_NOTARY_ISSUER_ID` | Team API issuer ID |

Source tags are available as soon as they are pushed. Once signing credentials are configured, run `gh workflow run release.yml --ref vX.Y.Z` for a tag that matches `package.json`. The Release workflow signs both architectures with Hardened Runtime, submits the apps to Apple and staples the tickets. It extracts the ZIPs and runs macOS distribution checks before publishing them.

Tidy Grove uses the MIT License. Packaged builds include license notices for bundled dependencies. [License](LICENSE)
