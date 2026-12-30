# DRAIS — Build & Release Pipeline

GitHub Actions pipeline that publishes DRAIS for Windows, Linux and Android on the
repository's Releases page. iOS is a readiness report only because no iOS
Capacitor project exists in this repository.

## 1. Audit summary (what's in the repo)

| Area | Finding |
|------|---------|
| Desktop framework | **Electron 33 + electron-builder 25** (`electron/main.cjs`, `electron/preload.cjs`, `electron/config.cjs`) |
| App server | **Next.js 15, `output: 'standalone'`** — packaged under `resources/standalone`, booted by `main.cjs` |
| Builder config | `electron-builder.yml` (NSIS+portable / AppImage+deb / dmg+zip / snap) |
| Local build cmd | `npm run build:electron` (`next build` + `scripts/postbuild-electron.mjs`) |
| Local package cmds | `dist:win`, `dist:linux`, `dist:mac`, `dist:snap` |
| Native modules | `better-sqlite3` 12.x, compiled for Electron by `scripts/postbuild-electron.mjs` |
| Icons | `build/icon.png` (512×512) present; `.ico`/`.icns` auto-generated from it |
| Lockfile | `package-lock.json` tracked → CI uses `npm ci` |
| Node | `engines.node = 24.x` → CI pins Node 24 |
| Mobile (Android) | **Capacitor 8**, `android/` project. The released app opens the online DRAIS (`mobile/online/`); a private build can carry its own server (`npm run mobile:sync`) |
| Mobile (iOS) | **No `ios/` project** → readiness report only |
| Existing workflows | `release-all.yml` builds and publishes; `build-desktop.yml` is a manual desktop-only fallback |
| Runtime config | env-based (`.env.production` bundled if present, else `userData/drais.env` / system env) |

## 2. Workflows

- **`.github/workflows/release-all.yml`** ("Release DRAIS") builds the Windows installer and
  portable app, the Linux `.deb` and `.AppImage`, and the Android `.apk`, starts each desktop app
  once, then publishes everything as one public release.
- **`.github/workflows/build-desktop.yml`** is a manual desktop-only fallback (also macOS and snap).

Releases are public. `scripts/build/check-release.mjs` looks inside every packaged app and stops
the release if it finds a database password, a private settings file, a database dump or
learners' files. Never put database settings into a workflow or an app that is published.

## 3. Config changes

- `electron-builder.yml`: `win.icon` and `mac.icon` switched from the **missing** `build/icon.ico` to `build/icon.png` (electron-builder generates `.ico`/`.icns` from the 512×512 PNG). This prevents a hard "icon not found" failure in CI. Nothing else changed; all existing targets/behaviour preserved.
- No package.json scripts changed — the existing `build:electron` / `dist:*` / `mobile:*` scripts are reused as-is.

## 4. Desktop targets produced

| OS | Targets | Example artifact (v1.48.0) |
|----|---------|----------------------------|
| Windows | NSIS installer + portable | `DRAIS-1.48.0-x64-win.exe`, `DRAIS-1.48.0-portable.exe` |
| Linux | AppImage + deb (+ snap, best-effort) | `DRAIS-1.48.0-x64.AppImage`, `DRAIS-1.48.0-amd64.deb`, `DRAIS-1.48.0-amd64.snap` |
| macOS | dmg + zip | `DRAIS-1.48.0-arm64.dmg` (+ x64 on Intel runners), `…-arm64.zip` |

(Artifact names come from `electron-builder.yml` `artifactName` and already include product name, version and arch.)

## 4b. How schools download

Schools use `/download` in DRAIS (Settings → Get DRAIS apps, and the sign-in page). The files are
served from DRAIS's own address (`src/lib/downloads/releases.ts`, `src/middleware.ts`) and come from
the newest published release, whose `latest.json` says which file is for which device. The
repository's releases must stay public for this to work. Another place can be set with
`DRAIS_RELEASES_URL`.

## 5. Android

The released app opens the online DRAIS. It holds no database settings, so it needs internet, and
it shows new versions of DRAIS without being reinstalled. `scripts/build/prepare-online-app.mjs`
picks the address: the repository variable `DRAIS_APP_URL` if set, else the first known address
whose sign-in page answers.

Without a signing key each release is signed with a throwaway key, and Android refuses to install
it over an earlier one (uninstall first). To fix that, make one key, keep it safe for good, and save
it under **Settings → Secrets and variables → Actions**:

```bash
keytool -genkeypair -v -keystore drais.keystore -alias drais -keyalg RSA -keysize 2048 -validity 10000
```

```bash
base64 -w0 drais.keystore
```

`ANDROID_KEYSTORE_BASE64` is the output of the second command; `ANDROID_KEYSTORE_PASSWORD` and
`ANDROID_KEY_ALIAS` (`drais`) are what you chose in the first.

A private app with its own server and your database settings can still be made on your own
computer (`npm run mobile:sync`, then `npm run mobile:apk:debug`). Do not publish that one.

## 6. iOS readiness — **NOT READY (no project)**

There is no `ios/` Capacitor project. To enable iOS later:
1. `npx cap add ios` (generates the Xcode project) and commit it.
2. Provide an Apple Developer account + signing assets (secrets below).
3. Add a `build-ios.yml` on `macos-latest` (Xcode build → `xcodebuild -exportArchive`).
Unsigned **simulator** builds are possible for testing without a paid account; a
distributable **`.ipa`** requires signing. No iOS workflow is created until the
project and a signing strategy exist.

## 7. Required GitHub secrets (none needed for current unsigned builds)

Add later, under **Repo → Settings → Secrets and variables → Actions**:

| Purpose | Secrets |
|---------|---------|
| Windows code signing | `WINDOWS_CERTIFICATE_PFX` (base64), `WINDOWS_CERTIFICATE_PASSWORD` |
| macOS signing/notarize | `CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID` |
| Android release signing | `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` |
| iOS signing | `APPLE_TEAM_ID`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `IOS_CERTIFICATE_P12`, `IOS_CERTIFICATE_PASSWORD`, `IOS_PROVISIONING_PROFILE` |
| App runtime config (optional) | `API_BASE_URL`, `DRAIS_MODE`, etc. — wire into the build step env if you want them baked in |

`GITHUB_TOKEN` is provided automatically; no PAT needed for releases.

## 8. How to make a release

On GitHub: **Actions → Release DRAIS → Run workflow**. The version is the one in `package.json`.
Untick *Publish* to only test the build. Pushing a tag that matches the version does the same:

```bash
git tag v2.55.0 && git push origin v2.55.0
```

Running it again for the same version replaces the files of that release.

## 9. Remaining limitations

- All desktop builds are **unsigned** → Windows SmartScreen warning, macOS
  Gatekeeper block ("unidentified developer", right-click → Open to bypass).
  Add signing secrets to remove these.
- macOS dmg is unsigned and **not notarized**.
- The Android app cannot print from inside the app; open DRAIS in the phone's browser for that.
- iOS: no project yet — readiness report only.
- The pipeline assumes `next build` succeeds without runtime DB access (true
  today — API routes are dynamic).
