import { lstatSync, readFileSync } from "node:fs";
import { assertDemoModeParity } from "../src/modules/demo/env-parity";
import { assertAndroidPushParity } from "../src/modules/pwa/android-env-parity";

const [webPath, workerPath] = process.argv.slice(2);
try {
  if (!webPath || !workerPath) throw new Error("Both runtime environment paths are required");
  // Root-controlled deployment preflight; refuse symbolic links to alternate secret files.
  if (!lstatSync(webPath).isFile() || !lstatSync(workerPath).isFile()) {
    throw new Error("Runtime environment files must be regular files");
  }
  const webEnv = readFileSync(webPath, "utf8");
  const workerEnv = readFileSync(workerPath, "utf8");
  const enabled = assertDemoModeParity(webEnv, workerEnv);
  const androidPushEnabled = assertAndroidPushParity(webEnv, workerEnv);
  process.stdout.write(
    androidPushEnabled
      ? "B9_RELEASE_NATIVE_PUSH_PARITY_OK: Identical approved web/worker outlet scope.\n"
      : "B9_RELEASE_NATIVE_PUSH_DISABLED: Native alerts off in web and worker.\n"
  );
  process.stdout.write(
    enabled
      ? "Demo reset worker is enabled and matches the web service.\n"
      : "Demo mode is disabled in both services.\n"
  );
} catch {
  // Intentionally log only the flag name, never file contents or raw parsing errors.
  process.stderr.write(
    "DEPLOYMENT_PREFLIGHT_FAILED: Check DEMO_MODE_ENABLED and ANDROID_PUSH_ENABLED/ANDROID_PUSH_ALL_OUTLETS/ANDROID_PUSH_OUTLET_IDS parity in web.env and worker.env; no secret values were logged.\n"
  );
  process.exitCode = 1;
}
