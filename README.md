# COLOSSEUM

An AI software engineering agent. The first app is for **Android**: you describe a change, and the agent reads and edits files in the app's workspace using free models from [OpenRouter](https://openrouter.ai). You approve every file change from a diff before it is saved.

## What works today (`apps/mobile`)

- **Chat agent**: a tool-calling loop with `list_files`, `read_file`, `write_file` and `edit_file`. It stops after 25 steps, and you can stop it at any time.
- **Approval**: every write or edit shows a line diff with Apply and Reject.
- **Free models only**: Settings lists only models whose OpenRouter prices are all zero right now and that support tool use. The price is checked again before every request, and the app never falls back to another model.
- **API key** stored with Android Keystore encryption (`@aparajita/capacitor-secure-storage`).
- **Files** tab to browse and read workspace files.
- Dark, light and system themes.

## Limits

- On the phone, the agent cannot run commands, builds or tests. Android does not provide those tools to apps.
- Chats are not saved between app restarts yet.
- Files live only in the app's private storage; there is no export yet.

## Get the APK

Every push that touches the app runs the **Android APK** GitHub Actions workflow. Download `colosseum-debug-apk` from the run's artifacts, copy it to your phone, and install it (allow installs from unknown sources when prompted).

## Develop

```bash
npm install
npm test -w @colosseum/mobile          # unit tests
npm run dev -w @colosseum/mobile       # browser preview at http://localhost:5173
npm run sync -w @colosseum/mobile      # build and copy into the Android project
```

Then open `apps/mobile/android` in Android Studio to run it on a device or emulator.

Stack: React 19, TypeScript, Vite, Tailwind CSS 4, Capacitor 8, Lucide icons, Vitest.
