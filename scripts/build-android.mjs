import { execFileSync, execSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("../", import.meta.url));
const windows = process.platform === "win32";
const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT ||
  (windows ? join(process.env.LOCALAPPDATA, "Android", "Sdk") :
    join(homedir(), process.platform === "darwin" ? "Library/Android/sdk" : "Android/Sdk"));
const tools = join(sdk, "build-tools", "35.0.0");
const jdk = (tool) => process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", tool) : tool;

// Read the packaged settings, not the generated files left by a previous sync.
function readSettings(apk) {
  const dir = mkdtempSync(join(tmpdir(), "worship-apk-"));
  try {
    const config = "assets/capacitor.config.json";
    const plugins = "assets/capacitor.plugins.json";
    execFileSync(jdk("jar"), ["xf", apk, config, plugins], { cwd: dir });
    return {
      config: JSON.parse(readFileSync(join(dir, config), "utf8")),
      plugins: JSON.parse(readFileSync(join(dir, plugins), "utf8")).map(({ pkg }) => pkg),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function build() {
  const { values } = parseArgs({ options: {
    emulator: { type: "boolean" }, checks: { type: "boolean" }, help: { type: "boolean" },
  } });
  if (values.help) {
    console.log("npm run phone:build -- [--emulator] [--checks]");
    return;
  }

  const variant = values.emulator ? "emulator" : "usb";
  const server = values.emulator ? "http://10.0.2.2:4000" : "http://localhost:4000";
  const env = { ...process.env, ANDROID_HOME: sdk, CAPACITOR_SERVER_URL: server };
  execSync("npm run mobile:sync", { cwd: root, env, stdio: "inherit" });
  const gradle = windows ? "gradlew.bat" : "./gradlew";
  const checks = values.checks ? " :app:assembleDebugAndroidTest :app:testDebugUnitTest :app:lintDebug" : "";
  execSync(`${gradle} --no-daemon --max-workers 2 :app:assembleDebug${checks}`, {
    cwd: join(root, "android"), env, stdio: "inherit",
  });

  const apk = join(root, "android/app/build/outputs/apk/debug/app-debug.apk");
  execFileSync(jdk("java"), ["-jar", join(tools, "lib/apksigner.jar"), "verify", apk], { stdio: "inherit" });
  const info = execFileSync(join(tools, windows ? "aapt.exe" : "aapt"), ["dump", "badging", apk], { encoding: "utf8" });
  const app = /^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m.exec(info);
  const minSdk = Number(/^sdkVersion:'(\d+)'/m.exec(info)?.[1]);
  const targetSdk = Number(/^targetSdkVersion:'(\d+)'/m.exec(info)?.[1]);
  const { config, plugins } = readSettings(apk);
  if (!app || app[1] !== "com.worshiptogether.app" || app[1] !== config.appId || !minSdk || !targetSdk ||
      config.server?.url !== server || !config.server.cleartext ||
      !plugins.includes("@capacitor/app") || !plugins.includes("@capacitor/browser")) {
    throw new Error("APK의 패키지, Android SDK, 서버 주소 또는 플러그인 설정을 확인하세요.");
  }

  const output = join(root, "build/android");
  const filename = `worship-${variant}-debug.apk`;
  const bytes = readFileSync(apk);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const metadata = {
    filename, package: app[1], versionCode: Number(app[2]), versionName: app[3],
    minSdk, targetSdk, server, sha256, size: bytes.length, plugins,
  };
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, filename), bytes);
  writeFileSync(join(output, `worship-${variant}-debug.json`), JSON.stringify(metadata, null, 2) + "\n");
  console.log(`\n${join(output, filename)}\n${server}\nSHA-256  ${sha256}`);
}

try {
  build();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
