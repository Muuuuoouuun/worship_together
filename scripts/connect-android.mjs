import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const usage = 'npm run phone:install | npm run phone:connect | npm run phone:check (여러 기기는 -- --serial SERIAL)';
const appId = 'com.worshiptogether.app';
const port = 'tcp:4000';
const apkName = 'worship-usb-debug.apk';
const apk = join('build', 'android', apkName);

function findAdb() {
    const name = process.platform === 'win32' ? 'adb.exe' : 'adb';
    const sdks = [
        process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT,
        process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'),
        join(homedir(), 'Library', 'Android', 'sdk'), join(homedir(), 'Android', 'Sdk'),
    ];
    return sdks.filter(Boolean).map(root => join(root, 'platform-tools', name)).find(existsSync) ?? name;
}

export function chooseDevice(list, serial) {
    const devices = list.trim().split(/\r?\n/).filter(line => line.trim() && !line.startsWith('List of devices') && !line.startsWith('*'))
        .map(line => line.trim().split(/\s+/));
    if (!serial && devices.length > 1) throw new Error('기기가 여러 대입니다. adb devices로 확인한 뒤 --serial SERIAL을 지정하세요.');
    const selected = serial ? devices.find(([id]) => id === serial) : devices[0];
    if (!selected) throw new Error('연결할 기기를 찾지 못했습니다. 데이터 USB 케이블과 휴대폰의 USB 디버깅을 확인하세요.');
    const [id, state] = selected;
    if (state === 'unauthorized') throw new Error('휴대폰 잠금을 풀고 이 PC의 USB 디버깅 요청을 허용한 뒤 다시 실행하세요.');
    if (state !== 'device') throw new Error('기기가 오프라인입니다. USB를 다시 연결하고 디버깅을 허용하세요.');
    if (!serial && /^(emulator-)|:|\._adb-tls-connect/.test(id)) {
        throw new Error('USB 휴대폰을 연결하거나 에뮬레이터를 사용하려면 --serial SERIAL을 지정하세요.');
    }
    return id;
}

export function hasTunnel(list) {
    for (const line of list.trim().split(/\r?\n/)) {
        const [remote, local] = line.trim().split(/\s+/).slice(-2);
        if (remote !== port) continue;
        if (local !== port) throw new Error('휴대폰의 4000 포트가 다른 서버에 연결돼 있습니다. 기존 연결을 유지했습니다.');
        return true;
    }
    return false;
}

function verifyApk() {
    if (!existsSync(apk)) throw new Error('USB APK가 없습니다. npm run phone:build 를 먼저 실행하세요.');
    const metadata = apk.replace(/\.apk$/, '.json');
    if (!existsSync(metadata)) throw new Error('같은 폴더에 USB APK와 함께 만들어진 JSON 빌드 정보가 필요합니다.');
    const info = JSON.parse(readFileSync(metadata, 'utf8'));
    if (info.package !== appId || info.server !== 'http://localhost:4000' || info.filename !== apkName ||
        info.sha256 !== createHash('sha256').update(readFileSync(apk)).digest('hex')) {
        throw new Error('USB APK와 빌드 정보가 일치하지 않습니다. npm run phone:build 로 다시 빌드하세요.');
    }
}

async function main(args) {
    let serial = process.env.ANDROID_SERIAL;
    let install = false;
    let check = false;
    while (args.length) {
        const flag = args.shift();
        if (flag === '--help') return console.log(usage);
        if (flag === '--install') install = true;
        else if (flag === '--check') check = true;
        else if ((flag === '--serial' || flag === '-s') && args[0] && !args[0].startsWith('-')) serial = args.shift();
        else throw new Error(usage);
    }
    const health = await fetch('http://127.0.0.1:4000/api/health', {
        redirect: 'error', signal: AbortSignal.timeout(5000),
    }).then(response => response.ok && response.json()).catch(() => null);
    if (health?.app !== 'worship-together' || health.status !== 'ready') {
        throw new Error('PC 서버가 준비되지 않았습니다. npm run start:local 로 실행하고 다시 연결하세요.');
    }
    if (install) verifyApk();
    const adb = findAdb();
    function run(...argv) {
        const result = spawnSync(adb, argv, { encoding: 'utf8', windowsHide: true, timeout: argv.includes('install') ? 180_000 : 30_000 });
        if (result.error?.code === 'ENOENT') throw new Error('Android SDK platform-tools가 필요합니다. ANDROID_HOME 또는 PATH를 확인하세요.');
        if (result.status !== 0 || /^(Failure|Error)[: ]/m.test(result.stdout ?? '')) {
            const reason = (result.stdout + result.stderr).match(/INSTALL_FAILED_[A-Z_]+/)?.[0];
            throw new Error(reason ? '앱 설치 실패 · ' + reason + ' · 기존 앱은 삭제하지 않았습니다.' :
                'ADB 요청에 실패했습니다. USB 연결, 화면 잠금 및 앱 설치 상태를 확인하세요.');
        }
        return result.stdout;
    }
    const device = chooseDevice(run('devices'), serial);
    const onDevice = (...argv) => run('-s', device, ...argv);
    const connected = () => hasTunnel(onDevice('reverse', '--list'));
    const ready = connected();
    if (check) return console.log('PC 서버와 기기를 확인했습니다. USB 포트 연결 ' + (ready ? '완료' : '대기'));
    if (!ready) onDevice('reverse', '--no-rebind', port, port);
    if (!connected()) throw new Error('USB 포트 연결을 확인하지 못했습니다.');
    if (install) {
        const result = onDevice('install', '-r', apk);
        if (!/\bSuccess\b/.test(result)) throw new Error('앱 설치를 확인하지 못했습니다.');
        onDevice('shell', 'am', 'start', '-W', '-n', appId + '/.MainActivity');
    }
    console.log('USB 연결 완료 · 휴대폰에서 Worship Together 또는 http://localhost:4000/dashboard 를 여세요.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main(process.argv.slice(2)).catch(error => {
        console.error(error.message);
        process.exitCode = 1;
    });
}
