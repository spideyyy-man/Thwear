# Building an Android package locally

The project has no `eas.json` and no cloud build. An installable package is produced on this machine
from the generated native project. `android/` and `ios/` are git-ignored: they are regenerated from
`app.json` and the config plugins, so never commit them.

## Build from a copy at a short, space-free path

React Native's C++ build fails when the project path contains a space. The generated native project
must therefore be built from a path like `C:\thwear`, not from `...\Software Development\...`.

Use a real copy rather than a directory junction. Expo's bundler rejects a project whose root and its
`node_modules` resolve to different roots, so a junction over the original folder fails during the
JavaScript bundle step. `robocopy` a copy instead (include `node_modules`; exclude nothing else):

```powershell
$src = "D:\path\to\Thwear"
# Full paths: a bare "android" would also skip the android folders inside node_modules.
robocopy $src C:\thwear /MIR /XD "$src\android" "$src\ios"
cd C:\thwear
npx expo prebuild --platform android --clean
```

`C:\thwear` is disposable: it is a build sandbox, never the source of truth. Copy the finished APK out
before deleting it.

## Windows `MAX_PATH` (the 260-character limit)

Even from a short, space-free root the release build can fail while compiling C++:

```
ninja: error: mkdir(rngesturehandler_codegen_autolinked_build/CMakeFiles/
react_codegen_rngesturehandler_codegen.dir/C_/thwear/node_modules/
react-native-gesture-handler/shared/shadowNodes/react/renderer/components/
rngesturehandler_codegen): No such file or directory
```

This is **not** a Gradle or NDK problem. CMake maps every source file to an object file by mirroring its
absolute path into the build directory (`C:/thwear/node_modules/...` becomes `.../C_/thwear/node_modules/...`).
Several autolinked codegen libraries (gesture-handler, safe-area-context) hand CMake absolute paths, so
the resulting object path reached **302 characters**. Windows allows 260 by default, long-path support
is off, and the `ninja.exe` bundled with CMake 3.22.1 has no `longPathAware` manifest, so no registry
setting or environment variable can rescue it.

Apply both settings to the `android` block of `android/app/build.gradle`:

```gradle
android {
    // Staging the CMake build inside the project root keeps the generated
    // paths short. The "=" is required; without it Gradle silently ignores it.
    externalNativeBuild {
        cmake {
            buildStagingDirectory = file('C:/thwear')
        }
    }

    defaultConfig {
        externalNativeBuild {
            cmake {
                // Above 250 characters CMake replaces the mirrored path with a
                // short hash instead of overflowing MAX_PATH.
                arguments "-DCMAKE_OBJECT_PATH_MAX=250"
            }
        }
    }
}
```

Two details matter:

- `buildStagingDirectory = file('...')` needs the `=`; the method-call form
  `buildStagingDirectory file('...')` is accepted by Gradle but has no effect.
- `-DCMAKE_OBJECT_PATH_MAX=250` must be **250**, not lower. CMake hashes a path only if the hashed
  replacement also fits under the limit; at 150 it rejects the hash and falls back to the long path,
  which makes the failure worse. Verify with `RelWithDebInfo/*/arm64-v8a/build.ninja`: no `build ...:`
  output should exceed 260 characters once this is set.

If a failed attempt leaves a tree that PowerShell cannot delete (`Remove-Item` itself fails on paths over
260), remove it with the extended-length prefix:

```powershell
cmd /c rmdir /s /q "\\?\C:\thwear\RelWithDebInfo"
```

## Requirements

- JDK 17 (`java -version`)
- Android SDK with platform 37, build-tools 37, NDK 27 and accepted licenses
  (`%LOCALAPPDATA%\Android\Sdk`, exported as `ANDROID_HOME`)
- Dependencies already installed (`npm ci`)

## Release APK (installable)

```bash
npx expo prebuild --platform android --no-install   # writes android/ from app.json
cd android
./gradlew assembleRelease                           # gradlew.bat on Windows
```

Output: `android/app/build/outputs/apk/release/app-release.apk`

`plugins/withReleaseSigning.js` signs release builds with your own key when these four lines are in
`%USERPROFILE%\.gradle\gradle.properties` (outside the repo, never commit them):

```properties
THWEAR_STORE_FILE=C:/Users/<you>/thwear-signing/thwear-release.keystore
THWEAR_STORE_PASSWORD=...
THWEAR_KEY_ALIAS=...
THWEAR_KEY_PASSWORD=...
```

Without them the release build is signed with the **public debug key**: fine for your own testing, never
for distribution. Check any APK before publishing; the certificate must not read `CN=Android Debug`:

```bash
apksigner verify --print-certs app-release.apk
```

Every APK published so far, 1.0.0 to 1.4.1, is debug-signed, so each installs over the one before. Back up
first and do not uninstall. Android will not install the first build signed with your own key over them: only
then must people **back up in Profile, uninstall, install the new build, then restore**.

Install over USB with debugging enabled:

```bash
adb install -r android/app/build/outputs/apk/release/app-release.apk
```

## Debug APK (faster to iterate)

```bash
cd android
./gradlew assembleDebug
# android/app/build/outputs/apk/debug/app-debug.apk
```

## Bundle for the Play Store

```bash
cd android
./gradlew bundleRelease
# android/app/build/outputs/bundle/release/app-release.aab
```

The same signing properties are required; without them `bundleRelease` stops.

## Notes

- `gradle.properties` sets `org.gradle.jvmargs=-Xmx4096m`; the default 2 GB can fail on a release build
  of the new architecture.
- The first build downloads Gradle and the Android Gradle Plugin (roughly 1 GB) and takes 15–30 minutes.
  Later builds reuse `~/.gradle` caches.
- `expo prebuild` rewrites the `android`/`ios` npm scripts in `package.json` to `expo run:*`. Revert that
  if you want a fresh clone to start the dev server with `expo start --android`.
