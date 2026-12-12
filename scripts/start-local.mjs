import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

// The PC-only preview has its own origin, cookies and database. No LAN listener or changes to .env.
const preview = process.argv[2] === '--preview';
if (process.argv.length > (preview ? 3 : 2)) throw new Error('사용법은 npm run start:local [-- --preview] 입니다.');
const port = preview ? '4001' : '4000';
const origin = preview ? 'http://127.0.0.1:4001' : 'http://localhost:4000';
const directory = join(process.cwd(), '.data');
const profile = preview ? 'pc' : 'local';
const key = join(directory, profile + '.key');
const distDir = '.next';
if (!existsSync(join(distDir, 'BUILD_ID'))) throw new Error('먼저 npm run build 를 실행하세요.');
mkdirSync(directory, { recursive: true });
try {
    writeFileSync(key, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
} catch (error) {
    if (error.code !== 'EEXIST') throw error;
}
const secret = readFileSync(key, 'utf8').trim();
if (!/^[a-f0-9]{64}$/.test(secret)) throw new Error('로컬 세션 키 파일을 확인하세요. 기존 설정은 보존했습니다.');
const require = createRequire(import.meta.url);
const child = spawn(process.execPath, [require.resolve('next/dist/bin/next'), 'start', '--hostname', '127.0.0.1', '--port', port], {
    stdio: 'inherit',
    windowsHide: true,
    env: {
        ...process.env, NODE_ENV: 'production', NEXT_DIST_DIR: distDir,
        NEXTAUTH_URL: origin, NEXTAUTH_URL_INTERNAL: origin, NEXTAUTH_SECRET: secret, LOCAL_ACCOUNTS: '1', DEV_LOGIN: '0',
        TEAM_DATABASE_PATH: join(directory, profile + '.sqlite'),
        VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: '',
    },
});
console.log(`${preview ? 'PC 미리보기' : 'PC · USB 연결'}  ${origin}/dashboard`);
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => child.kill(signal));
child.once('exit', code => { process.exitCode = code ?? 0; });
