import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Release signing (never in the repo). Either environment variables (CI secrets):
//   SIGNING_STORE_FILE, SIGNING_STORE_PASSWORD, SIGNING_KEY_ALIAS, SIGNING_KEY_PASSWORD
// or a properties file (storeFile, storePassword, keyAlias, keyPassword) at CFV_KEYSTORE_PROPS,
// default /root/.config/cfv-phone/keystore/release.properties. Neither present -> unsigned release APK.
val signing: Map<String, String?> = run {
    val env = System.getenv()
    if (!env["SIGNING_STORE_FILE"].isNullOrEmpty()) mapOf(
        "storeFile" to env["SIGNING_STORE_FILE"], "storePassword" to env["SIGNING_STORE_PASSWORD"],
        "keyAlias" to env["SIGNING_KEY_ALIAS"], "keyPassword" to env["SIGNING_KEY_PASSWORD"],
    ) else {
        val props = Properties()
        val f = file(env["CFV_KEYSTORE_PROPS"] ?: "/root/.config/cfv-phone/keystore/release.properties")
        if (f.canRead()) f.inputStream().use { props.load(it) }
        props.stringPropertyNames().associateWith { props.getProperty(it) }
    }
}

android {
    namespace = "xyz.tunapro.hackertune"
    compileSdk = 35
    buildToolsVersion = "35.0.1"

    defaultConfig {
        applicationId = "xyz.tunapro.hackertune"
        minSdk = 28
        targetSdk = 35
        versionCode = 1
        versionName = "1.0"
    }

    signingConfigs {
        if (!signing["storeFile"].isNullOrEmpty()) {
            create("release") {
                storeFile = file(signing.getValue("storeFile")!!)
                storePassword = signing["storePassword"]
                keyAlias = signing["keyAlias"]
                keyPassword = signing["keyPassword"]
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    buildFeatures { buildConfig = true }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.media:media:1.7.0")
}
