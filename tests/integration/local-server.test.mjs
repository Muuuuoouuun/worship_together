import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const next = createRequire(import.meta.url).resolve('next/dist/bin/next');
const hostname = '127.0.0.1';
const sessionCookie = 'next-auth.session-token';
const localCallback = '/api/auth/callback/local';

async function freePort() {
    const socket = createServer();
    await new Promise((resolve, reject) => socket.once('error', reject).listen(0, hostname, resolve));
    const { port } = socket.address();
    await new Promise((resolve) => socket.close(resolve));
    return port;
}

// Use an explicit HTTP connection so a different Host header never changes the destination.
function client(port, storedCookies) {
    const origin = `http://${hostname}:${port}`;
    const cookies = new Map(storedCookies);
    async function send(path, { status = 200, form, headers = {} } = {}) {
        const body = form && new URLSearchParams({ json: 'true', ...form }).toString();
        const response = await new Promise((resolve, reject) => {
            request({
                hostname, port, path, agent: false, method: body ? 'POST' : 'GET',
                signal: AbortSignal.timeout(10_000),
                headers: {
                    cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
                    ...(body && { origin, 'content-type': 'application/x-www-form-urlencoded' }),
                    ...headers,
                },
            }, resolve).once('error', reject).end(body);
        });
        let text = '';
        response.setEncoding('utf8');
        for await (const chunk of response) text += chunk;
        assert.equal(response.statusCode, status, `${path} returned HTTP ${response.statusCode}, expected ${status}`);
        assert.match(response.headers['cache-control'] ?? '', /no-store/i, path);
        if (path === '/api/me/offline-owner' || status === 403) {
            assert.equal(response.headers['set-cookie'], undefined, 'Account check or rejected request changed cookies');
        }
        for (const line of response.headers['set-cookie'] ?? []) {
            const [pair] = line.split(';');
            const name = pair.slice(0, pair.indexOf('='));
            const value = pair.slice(name.length + 1);
            if (!value || /;\s*Max-Age=0\b/i.test(line)) {
                cookies.delete(name);
            } else {
                if (name === sessionCookie) {
                    assert.ok(/;\s*HttpOnly/i.test(line) && /;\s*SameSite=Lax/i.test(line), 'Session cookie attributes');
                }
                cookies.set(name, value);
            }
        }
        return { type: response.headers['content-type'] ?? '', text };
    }
    async function json(path, status = 200, form, headers) {
        const { type, text } = await send(path, { status, form, headers });
        assert.match(type, /^application\/json/i, path);
        return JSON.parse(text);
    }
    async function loginPage(headers) {
        const { type, text } = await send('/login?callbackUrl=%2Fdashboard%2Fsongs', { headers });
        assert.match(type, /^text\/html/i);
        return text;
    }
    async function csrf() {
        const { csrfToken } = await json('/api/auth/csrf');
        assert.ok(csrfToken && cookies.has('next-auth.csrf-token'));
        return csrfToken;
    }
    return { origin, json, loginPage, csrf, hasSession: () => cookies.has(sessionCookie), restoredDevice: () => client(port, cookies) };
}

function startServer(env, port) {
    const child = spawn(process.execPath, [next, 'start', '--hostname', hostname, '--port', String(port)], {
        cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let logs = '';
    const record = (line) => { logs = (logs + line).slice(-3000); };
    child.stdout.on('data', record);
    child.stderr.on('data', record);
    child.on('error', record);
    const closed = new Promise((resolve) => child.once('close', () => resolve(true)));
    const exited = () => child.exitCode !== null || child.signalCode !== null;
    const kill = () => { if (!exited()) child.kill('SIGKILL'); };
    process.once('exit', kill);
    return {
        async ready() {
            const probe = client(port);
            const until = Date.now() + 25_000;
            while (!exited() && Date.now() < until) {
                try {
                    const result = await probe.json('/api/health');
                    assert.deepEqual(result, { app: 'worship-together', status: 'ready' });
                    await access(env.TEAM_DATABASE_PATH);
                    return;
                } catch (error) {
                    if (!['ECONNREFUSED', 'ECONNRESET'].includes(error.code)) throw error;
                    await delay(100);
                }
            }
            throw new Error(`Production server did not become ready.\n${logs}`);
        },
        async stop() {
            if (!exited()) child.kill('SIGTERM');
            const stopped = (ms) => Promise.race([closed, delay(ms, false, { ref: false })]);
            if (!await stopped(4000)) {
                kill();
                assert.ok(await stopped(3000), 'Production server did not exit');
            }
            process.off('exit', kill);
        },
    };
}

test('Production local account server', { timeout: 100_000 }, async (t) => {
    const dist = process.env.NEXT_DIST_DIR || '.next';
    await access(join(root, dist, 'BUILD_ID')).catch(() => assert.fail(`Run npm run build before testing the production server (${dist})`));
    const port = await freePort();
    const user = client(port);
    const directory = await mkdtemp(join(tmpdir(), 'worship-server-'));
    let server;
    t.after(async () => {
        await server?.stop();
        await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    });
    const env = {
        ...process.env, NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1', NEXT_DIST_DIR: dist,
        NEXTAUTH_URL: user.origin, NEXTAUTH_URL_INTERNAL: user.origin, NEXTAUTH_SECRET: randomBytes(32).toString('hex'),
        TEAM_DATABASE_PATH: join(directory, 'teams.sqlite'), LOCAL_ACCOUNTS: '1', DEV_LOGIN: '1',
        GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', NAVER_CLIENT_ID: '', NAVER_CLIENT_SECRET: '',
        VAPID_PUBLIC_KEY: '', VAPID_PRIVATE_KEY: '', VAPID_SUBJECT: '',
    };
    const registration = {
        intent: 'register', username: 'Worship_Test', password: randomBytes(18).toString('hex'),
        name: '예배팀 테스트', callbackUrl: '/dashboard/songs?tab=week',
    };
    server = startServer(env, port);
    await server.ready();
    await t.test('Production exposes only local accounts and keeps team data private', async () => {
        const providers = await user.json('/api/auth/providers');
        assert.deepEqual(Object.keys(providers), ['local']);
        assert.equal(providers.local.callbackUrl, user.origin + localCallback);
        assert.equal((await user.json('/api/auth/callback/dev', 503, { name: 'test' })).error, 'Configuration');
        assert.deepEqual(await user.json('/api/auth/session'), {});
        assert.deepEqual(await user.json('/api/me/offline-owner'), { owner: null });
        assert.deepEqual(await user.json('/api/push'), { publicKey: null });
        await user.json('/api/auth/app-exchange', 403, {}, { origin: 'https://example.invalid' });
        await user.json('/api/auth/app-exchange', 415, {});
        assert.equal(user.hasSession(), false);
        for (const path of ['/api/teams/fixture/docs', '/api/teams/fixture/live', '/api/teams/fixture/stream', '/api/teams/fixture/community?kind=care', '/api/me/stream', '/api/live/fixture']) {
            await user.json(path, 401);
        }
    });

    await t.test('Login fields are only served on the configured host', async () => {
        const page = await user.loginPage();
        assert.ok(page.includes('name="username"') && page.includes('type="password"'), 'Missing local login form');
        const wrongHost = await user.loginPage({ host: `localhost:${port}` });
        assert.ok(!wrongHost.includes('type="password"'), 'Password field rendered for a different host');
        assert.ok(wrongHost.includes(`href="${user.origin}/login?callbackUrl=%2Fdashboard%2Fsongs"`), 'Canonical login link');
    });

    await t.test('Origin, Host, HTTP method and CSRF are checked before registration', async () => {
        const guest = client(port);
        const form = { ...registration, csrfToken: await guest.csrf() };
        for (const headers of [{ origin: 'https://example.invalid' }, { host: `localhost:${port}` }]) {
            assert.equal((await guest.json(localCallback, 403, form, headers)).error, 'InvalidOrigin');
        }
        assert.equal((await guest.json(localCallback, 403, undefined, { origin: guest.origin })).error, 'InvalidOrigin');
        const missing = await guest.json(localCallback, 200, registration);
        assert.equal(new URL(missing.url).searchParams.get('csrf'), 'true');
        const unpaired = await client(port).json(localCallback, 200, form);
        assert.equal(new URL(unpaired.url).searchParams.get('csrf'), 'true');
        assert.equal(guest.hasSession(), false);
    });

    let identity;
    await t.test('Registration creates a session while unrelated team data stays private', async () => {
        const response = await user.json(localCallback, 200, { ...registration, csrfToken: await user.csrf() });
        assert.equal(response.url, user.origin + registration.callbackUrl);
        assert.ok(user.hasSession());
        identity = (await user.json('/api/auth/session')).user;
        assert.match(identity.id, /^[a-f0-9]{64}$/);
        assert.deepEqual(identity, { id: identity.id, name: registration.name, email: null, image: null });
        const page = await user.loginPage();
        assert.ok(page.includes(registration.name) && !page.includes('type="password"'), 'Signed-in login page');
        for (const path of ['/api/teams/fixture/docs', '/api/teams/fixture/live', '/api/teams/fixture/stream', '/api/teams/fixture/community?kind=care']) {
            await user.json(path, 403);
        }
    });

    await t.test('Offline owner reads never rotate a session or change cookies on a host alias', async () => {
        assert.deepEqual(await user.json('/api/me/offline-owner'), { owner: identity.id });
        for (const endpoint of ['session', 'csrf', 'providers', 'signout']) {
            await user.json('/api/auth/' + endpoint, 403, undefined, { host: `localhost:${port}` });
        }
        await user.json('/api/me/offline-owner', 403, undefined, { host: `localhost:${port}` });
        assert.deepEqual(await user.json('/api/me/offline-owner'), { owner: identity.id });
    });
    await t.test('A community view cannot submit a draft as a different signed-in account', async () => {
        const stale = { 'X-Worship-Actor': 'former-user' };
        const path = '/api/teams/fixture/community?kind=care';
        assert.match((await user.json(path, 403, undefined, stale)).error, /계정/);
        assert.match((await user.json(path, 403, {}, stale)).error, /계정/);
        assert.match((await user.json(path, 403, {})).error, /계정/);
    });
    const login = { intent: 'login', username: registration.username.toLowerCase(), password: registration.password };
    await t.test('Duplicate username and incorrect password leave the caller signed out', async () => {
        const guest = client(port);
        for (const input of [{ ...registration, username: login.username, name: '다른 이름', password: 'duplicate-password' }, { ...login, password: 'deliberately-incorrect' }]) {
            const result = await guest.json(localCallback, 401, { ...input, csrfToken: await guest.csrf() });
            assert.equal(new URL(result.url).searchParams.get('error'), 'CredentialsSignin');
            assert.equal(guest.hasSession(), false);
            assert.deepEqual(await guest.json('/api/auth/session'), {});
        }
    });

    const secondDevice = client(port);
    await t.test('A restored WebView cannot undo sign-out, while another device stays signed in', async () => {
        await secondDevice.json(localCallback, 200, { ...login, csrfToken: await secondDevice.csrf() });
        assert.deepEqual((await secondDevice.json('/api/auth/session')).user, identity);
        const restored = secondDevice.restoredDevice();
        assert.deepEqual(await restored.json('/api/me/offline-owner'), { owner: identity.id });
        await secondDevice.json('/api/auth/signout', 200, { csrfToken: await secondDevice.csrf(), callbackUrl: '/login?signedOut=1' });
        assert.equal(secondDevice.hasSession(), false);
        assert.deepEqual(await restored.json('/api/me/offline-owner'), { owner: null });
        await restored.json('/api/teams/fixture/docs', 401);
        const afterRestart = restored.restoredDevice();
        assert.equal((await restored.json('/api/auth/session')).user, undefined);
        assert.deepEqual((await user.json('/api/auth/session')).user, identity);
        await server.stop();
        server = startServer(env, port);
        await server.ready();
        assert.deepEqual(await afterRestart.json('/api/me/offline-owner'), { owner: null });
        await afterRestart.json('/api/teams/fixture/docs', 401);
        assert.deepEqual((await user.json('/api/auth/session')).user, identity);
    });

    await t.test('Restart preserves the session and account, sign-out clears access', async () => {
        await server.stop();
        server = startServer(env, port);
        await server.ready();
        assert.deepEqual((await user.json('/api/auth/session')).user, identity);
        const missing = await user.json('/api/auth/signout', 200, { callbackUrl: '/login' });
        assert.equal(new URL(missing.url).searchParams.get('csrf'), 'true');
        assert.deepEqual((await user.json('/api/auth/session')).user, identity);
        await user.json('/api/auth/signout', 200, { csrfToken: await user.csrf(), callbackUrl: '/login' });
        assert.equal(user.hasSession(), false);
        assert.deepEqual(await user.json('/api/auth/session'), {});
        await user.json('/api/teams/fixture/docs', 401);
        assert.deepEqual(await user.json('/api/me/offline-owner'), { owner: null });

        const returning = client(port);
        const result = await returning.json(localCallback, 200, { ...login, csrfToken: await returning.csrf(), callbackUrl: 'https://example.invalid/' });
        assert.equal(result.url, returning.origin + '/dashboard');
        assert.ok(returning.hasSession());
        assert.deepEqual((await returning.json('/api/auth/session')).user, identity);
    });
});
