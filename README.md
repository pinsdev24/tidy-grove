# Tidy Grove

Tidy Grove is a free, open-source Mac cleaner. It scans your Mac locally and gives you a list to review before moving selected items to the Trash.

[Product page](https://tidy-grove.wellhamster64.chatgpt.site/) · [Latest Mac release](https://github.com/pinsdev24/tidy-grove/releases/latest)

![Tidy Grove overview with sample data](docs/overview.png)

## What you can clean

| Tool | What it finds |
| --- | --- |
| **Junk files** | User app caches and user log files at least 30 days old. |
| **Large files** | Regular files using at least 100 MB on disk. The scan starts in Downloads. You can choose another personal folder. |
| **App uninstaller** | App bundles in the system-wide and personal Applications folders. Supported related files are exact bundle-ID matches in user caches, logs, preferences, and saved application state. Each entry is selectable on its own. |

The overview shows available space on your home volume. Scan sizes estimate allocated disk space. Shared blocks, hard links, and filesystem snapshots can affect how much space you recover. Items remain recoverable in Finder’s Trash until it is emptied.

### How it handles your files

The app uses standard macOS permissions. It limits scans to the listed locations and skips symbolic links and mounted folders. The large-file scan also skips hidden entries, package-like folders, and the top-level Library and Applications directories. App review lists related files for bundle IDs with a single installed copy.

Every cleanup opens a macOS confirmation. The app verifies the selected paths and file identities again before requesting a move to Trash. If an item changed, you can rescan to review it. Permission failures are shown alongside the outcome for each selected item.

The desktop app ships with its interface, fonts, and artwork on disk. Scans run in the Electron main process, and the sandboxed interface can request cleanup only for items returned by the current scan. Scan results are held in memory for the session.

## Run on a Mac

Tidy Grove requires **macOS 13 Ventura or later**. The Apple Silicon build is labeled `arm64`. The Intel build is labeled `x64`. Extract the matching ZIP and move **Tidy Grove.app** into Applications.

The ZIP builds are ad-hoc signed and require Apple notarization to pass Gatekeeper as a downloaded release. If macOS blocks the downloaded app, build and run it locally from source with Node.js 22.12 or later. [Node.js downloads](https://nodejs.org/)

```sh
npm ci
npm start
```

To build a local ZIP, run `npm run package:mac -- arm64` on Apple Silicon or `npm run package:mac -- x64` on Intel. Artifacts go to `dist/releases`.

On GitHub, the latest release offers separate Apple Silicon and Intel ZIPs and a `SHA256SUMS` file.

## Develop

- `npm run dev` serves a browser preview at `http://localhost:4173` with sample data.
- `npm test` exercises the scanner and cleanup flow in temporary fixture folders with a mock Trash.
- `npm run build` checks TypeScript and builds the desktop renderer, preload, and main process.
- `npm run build:site` builds the static product page in `dist/site`. GitHub Actions sets `GITHUB_REPOSITORY` so the page links to the correct repository and release assets.

## Publish

The CI workflow runs the tests and builds on Linux and macOS for pushes and pull requests to `main`. In the public repository’s Pages settings, select **GitHub Actions** as the source. The Product page workflow then deploys changes to the site from `main`.

Push a `vX.Y.Z` tag that matches the version in `package.json` to release the app. The Release workflow tests the code, builds and ad-hoc signs both architectures on macOS, then publishes the ZIPs and checksums to GitHub Releases. Both download links on the product page follow the latest published release.

Tidy Grove uses the MIT License. Packaged builds include license notices for bundled dependencies. [License](LICENSE)
