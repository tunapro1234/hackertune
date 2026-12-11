// Signs Android release builds with the same key as the WebView shell (../android), so this app installs over it.
// Reads, at build time, either SIGNING_STORE_FILE / SIGNING_STORE_PASSWORD / SIGNING_KEY_ALIAS / SIGNING_KEY_PASSWORD
// or a properties file (storeFile, storePassword, keyAlias, keyPassword) at $CFV_KEYSTORE_PROPS (default
// /root/.config/cfv-phone/keystore/release.properties, as in ../android). Without either the
// release build falls back to the debug key (installable, but not as an update of a differently signed copy).
const { withAppBuildGradle } = require('expo/config-plugins');

const MARK = '// hackertune-release-signing';

const HELPER = `
${MARK}
def htSigning = { ->
    def env = System.getenv()
    if (env['SIGNING_STORE_FILE']) {
        return [storeFile: env['SIGNING_STORE_FILE'], storePassword: env['SIGNING_STORE_PASSWORD'],
                keyAlias: env['SIGNING_KEY_ALIAS'], keyPassword: env['SIGNING_KEY_PASSWORD']]
    }
    def propsPath = env['CFV_KEYSTORE_PROPS'] ?: '/root/.config/cfv-phone/keystore/release.properties'
    if (propsPath && new File(propsPath).exists()) {
        def p = new Properties()
        new File(propsPath).withInputStream { p.load(it) }
        return [storeFile: p['storeFile'], storePassword: p['storePassword'], keyAlias: p['keyAlias'], keyPassword: p['keyPassword']]
    }
    return null
}()
`;

const RELEASE_CONFIG = `
        release {
            if (htSigning != null) {
                storeFile file(htSigning.storeFile)
                storePassword htSigning.storePassword
                keyAlias htSigning.keyAlias
                keyPassword htSigning.keyPassword
            }
        }`;

module.exports = function withReleaseSigning(config) {
  return withAppBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      throw new Error('withReleaseSigning: expected a Groovy android/app/build.gradle');
    }
    let src = cfg.modResults.contents;
    if (src.includes(MARK)) return cfg;
    src = src.replace(/\nandroid\s*\{/, (m) => `${HELPER}${m}`);
    src = src.replace(/signingConfigs\s*\{/, (m) => `${m}${RELEASE_CONFIG}`);
    // the release build type uses the debug key in the template; use ours when present
    src = src.replace(
      /(release\s*\{[^{}]*?)signingConfig\s+signingConfigs\.debug/,
      '$1signingConfig htSigning != null ? signingConfigs.release : signingConfigs.debug',
    );
    if (!src.includes('htSigning != null ? signingConfigs.release')) {
      throw new Error('withReleaseSigning: could not find the release signingConfig line in build.gradle');
    }
    cfg.modResults.contents = src;
    return cfg;
  });
};
