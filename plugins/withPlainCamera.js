// The app only takes photos. This leaves Google's ML Kit scanners and their upload library out of the
// Android build, and lets phones without a camera install it: photos can come from the gallery.
const fs = require('fs');
const path = require('path');
const { AndroidConfig, withAndroidManifest, withGradleProperties } = require('expo/config-plugins');

const SCANNER_DATA = 'com.google.mlkit.vision.DEPENDENCIES';

/** expo-camera reads its scanner switches only when compiled here; its ready-made library always has ML Kit. */
function assertBuiltFromSource(pkg) {
  const { android, buildFromSource } = pkg.expo?.autolinking ?? {};
  if (!(android?.buildFromSource ?? buildFromSource ?? []).includes('expo-camera')) {
    throw new Error(
      'withPlainCamera: add "expo": { "autolinking": { "android": { "buildFromSource": ["expo-camera"] } } } to package.json, or ML Kit stays in the app',
    );
  }
}

function plainCameraManifest(androidManifest) {
  AndroidConfig.Manifest.ensureToolsAvailable(androidManifest);
  const { manifest } = androidManifest;
  const names = ['android.hardware.camera', 'android.hardware.camera.autofocus'];
  manifest['uses-feature'] = [
    ...(manifest['uses-feature'] ?? []).filter((f) => !names.includes(f.$['android:name'])),
    ...names.map((name) => ({ $: { 'android:name': name, 'android:required': 'false' } })),
  ];
  const app = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);
  app['meta-data'] = [
    ...(app['meta-data'] ?? []).filter((m) => m.$['android:name'] !== SCANNER_DATA),
    { $: { 'android:name': SCANNER_DATA, 'tools:node': 'remove' } },
  ];
  return androidManifest;
}

module.exports = (config) => {
  config = withGradleProperties(config, (c) => {
    assertBuiltFromSource(JSON.parse(fs.readFileSync(path.join(c.modRequest.projectRoot, 'package.json'), 'utf8')));
    // The barcode switch is an option of expo-camera's own plugin; this one has no option there.
    c.modResults = AndroidConfig.BuildProperties.updateAndroidBuildProperty(c.modResults, 'expo.camera.document-scanner-enabled', 'false');
    return c;
  });
  return withAndroidManifest(config, (c) => {
    c.modResults = plainCameraManifest(c.modResults);
    return c;
  });
};
module.exports.assertBuiltFromSource = assertBuiltFromSource;
module.exports.plainCameraManifest = plainCameraManifest;
