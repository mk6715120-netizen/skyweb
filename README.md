# Skyweb — 3D City Swing

Mobile-first 3D web-swinging game built with React, TypeScript, Tailwind CSS, and Three.js.

## Android APK Auto-Build (GitHub Sync)

This repository is pre-configured with Capacitor and GitHub Actions (`.github/workflows/build-apk.yml`).

Every time you push or sync changes to GitHub (`main` or `master`), GitHub Actions will automatically:

1. Build the Vite web app (`npm run build`)
2. Wrap it with Capacitor Android
3. Compile **`apk/Skyweb.1.0.apk`**
4. Commit **`apk/Skyweb.1.0.apk`** directly into the `apk/` folder so you can click **View raw** to download it on Android (matching the `apk/<App>.1.0.apk` layout)
5. Upload it as a workflow **Artifact**

## Local Development

```bash
npm install
npm run dev
```
