plugins {
    id("com.android.application")
}

// Local/unsigned builds keep the original v1 identity. Each signed release
// supplies its own immutable version through the protected GitHub workflow.
val suppliedCode = System.getenv("MM_ANDROID_VERSION_CODE")
val playVersionCode = suppliedCode?.toIntOrNull() ?: if (suppliedCode == null) 1
    else error("MM_ANDROID_VERSION_CODE must be a valid integer")
require(playVersionCode in 1..2_100_000_000) {
    "Android versionCode exceeds the supported Google Play range"
}

val playVersionName = System.getenv("MM_ANDROID_VERSION_NAME") ?: "1.0.0"
require(playVersionName.matches(Regex("[0-9]+\\.[0-9]+\\.[0-9]+"))) {
    "MM_ANDROID_VERSION_NAME must have numeric major.minor.patch components"
}

android {
    namespace = "com.bababuilds.menuminute"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.bababuilds.menuminute"
        minSdk = 26
        targetSdk = 36
        versionCode = playVersionCode
        versionName = playVersionName
        // Public Firebase Android configuration, not the worker service account.
        val config = mapOf(
            "google_app_id" to System.getenv("MM_FCM_APP_ID"),
            "gcm_defaultSenderId" to System.getenv("MM_FCM_SENDER_ID"),
            "google_api_key" to System.getenv("MM_FCM_API_KEY"),
            "project_id" to System.getenv("MM_FCM_PROJECT_ID")
        )
        require(config.values.all { it.isNullOrBlank() } || config.values.all { !it.isNullOrBlank() }) {
            "Supply all four Firebase Android configuration values, or none"
        }
        config.forEach { (name, value) ->
            if (!value.isNullOrBlank()) {
                require(value.matches(Regex("[A-Za-z0-9:_-]{1,200}"))) { "Invalid Firebase Android config" }
                resValue("string", name, value)
            }
        }
    }

    // CI creates unsigned bundles. Only a manual, credentialed release can sign.
    // The signed bundle must use the Play Console upload certificate.
    signingConfigs {
        val storePath = System.getenv("MM_ANDROID_UPLOAD_STORE")
        val storePass = System.getenv("MM_ANDROID_UPLOAD_STORE_PASSWORD")
        val alias = System.getenv("MM_ANDROID_UPLOAD_KEY_ALIAS")
        val keyPass = System.getenv("MM_ANDROID_UPLOAD_KEY_PASSWORD")
        if (!storePath.isNullOrBlank() && !storePass.isNullOrBlank() &&
            !alias.isNullOrBlank() && !keyPass.isNullOrBlank()) {
            create("upload") {
                storeFile = file(storePath)
                storePassword = storePass
                keyAlias = alias
                keyPassword = keyPass
            }
        }
    }

    buildTypes {
        getByName("release") {
            isMinifyEnabled = false
            signingConfig = signingConfigs.findByName("upload")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    testImplementation("junit:junit:4.13.2")
    // Align the stdlib and legacy JDK variants brought by AndroidX/Billing.
    // Kotlin 1.8 merged these classes into stdlib; older variants cause duplicate dex classes.
    implementation(platform("org.jetbrains.kotlin:kotlin-bom:1.8.22"))
    implementation("androidx.core:core:1.15.0")
    implementation("androidx.browser:browser:1.8.0")
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("com.android.billingclient:billing:8.3.0")
    // Token-based messaging API; isolate it behind NativePush for the FID transition.
    implementation("com.google.firebase:firebase-messaging:25.1.3")
}
