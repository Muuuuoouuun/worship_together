import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import Database from 'better-sqlite3';
import { createAuthOptions, getAuthConfiguration, providerUserId } from '../lib/authConfig';
import { localAccounts } from '../lib/server/localAccounts';

const env = {
    NEXTAUTH_URL: 'http://localhost:4000', NEXTAUTH_SECRET: randomBytes(32).toString('hex'),
    NODE_ENV: 'production', LOCAL_ACCOUNTS: '1', DEV_LOGIN: '1',
    GOOGLE_CLIENT_ID: 'example', GOOGLE_CLIENT_SECRET: 'example',
};

test('production credentials require both opt-in and an exact loopback origin', () => {
    for (const origin of ['http://localhost:4000', 'http://127.0.0.1:4001', 'http://[::1]:4000']) {
        const config = { ...env, NEXTAUTH_URL: origin };
        assert.equal(getAuthConfiguration(config).localAccounts, true);
        assert.deepEqual(createAuthOptions(config).providers.map(provider => provider.type), ['credentials']);
        assert.equal(getAuthConfiguration(config).devLogin, false);
    }
    for (const settings of [
        { LOCAL_ACCOUNTS: '0' }, { NEXTAUTH_SECRET: '' }, { NEXTAUTH_URL: 'http://localhost.example.org' },
        { NEXTAUTH_URL: 'https://example.org' }, { NEXTAUTH_URL: 'http://192.168.1.2:4000' },
        { NEXTAUTH_URL: 'http://other@localhost:4000' }, { NEXTAUTH_URL: 'http://localhost:4000/path' },
    ]) {
        assert.equal(getAuthConfiguration({ ...env, ...settings }).localAccounts, false);
    }
    assert.deepEqual(createAuthOptions({ ...env, NEXTAUTH_URL: 'https://example.org' }).providers.map(item => item.id), ['google']);
    assert.notEqual(providerUserId('local', 'one'), providerUserId('dev', 'one'));
    assert.notEqual(providerUserId('local', 'one'), providerUserId('google', 'one'));
});

const password = randomBytes(18).toString('hex');
const signup = { intent: 'register', username: 'Singer_01', name: '  예배팀원  ', password };

test('each device has a separate login that only its own account can use or revoke', t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    const accounts = localAccounts(db);
    const phone = accounts.issueSession('member', 30);
    const pc = accounts.issueSession('member', 30);
    assert.notEqual(phone, pc);
    assert.equal(accounts.isActiveSession(phone, 'other'), false);
    accounts.revokeSession(phone, 'other');
    assert.equal(accounts.isActiveSession(phone, 'member'), true);
    accounts.revokeSession(phone, 'member');
    accounts.revokeSession(phone, 'member');
    assert.equal(accounts.isActiveSession(phone, 'member'), false);
    assert.equal(accounts.isActiveSession(pc, 'member'), true);
});

test('local sessions expire even if the client keeps refreshing the cookie', t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    const accounts = localAccounts(db);
    const id = accounts.issueSession('member', 10, 500);
    assert.equal(accounts.isActiveSession(id, 'member', 10_499), true);
    assert.equal(accounts.isActiveSession(id, 'member', 10_500), false);
    accounts.issueSession('member', 10, 10_500);
    assert.equal(db.prepare('SELECT id FROM local_sessions WHERE id = ?').get(id), undefined);
});

test('local login never stores a password or uses a public name as account identity', async t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    const accounts = localAccounts(db);
    assert.equal(localAccounts(db), accounts);
    const first = await accounts.authorize(signup);
    const second = await accounts.authorize({ ...signup, username: 'singer_02' });
    assert.ok(first && second);
    assert.notEqual(first.id, second.id);
    assert.deepEqual(first, { id: first.id, name: '예배팀원' });
    const rows = db.prepare('SELECT * FROM local_accounts ORDER BY username').all() as { username: string; hash: Buffer; salt: Buffer }[];
    assert.equal(rows.length, 2);
    assert.equal(rows[0].username, 'singer_01');
    assert.equal(rows[0].salt.length, 16);
    assert.equal(rows[0].hash.length, 32);
    assert.notDeepEqual(rows[0].salt, rows[1].salt);
    assert.notDeepEqual(rows[0].hash, rows[1].hash);
    assert.ok(!db.serialize().includes(Buffer.from(password)));
    assert.deepEqual(await accounts.authorize({ ...signup, intent: 'login', username: ' SINGER_01 ', name: 'changed' }), first);
    assert.equal(await accounts.authorize({ ...signup, intent: 'login', password: password + 'x' }), null);
    assert.equal(await accounts.authorize({ ...signup, intent: 'login', username: 'missing' }), null);
});

test('invalid credentials do not create accounts or consume the login budget', async t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    const accounts = localAccounts(db);
    for (const bad of [
        { username: 'a' }, { username: 'name-here' }, { username: 'x'.repeat(33) }, { username: 42 }, { password: '' },
        { password: 'short' }, { password: ' '.repeat(12) }, { password: 'x'.repeat(129) }, { password: [password] },
        { name: '' }, { name: ' '.repeat(12) }, { name: '가'.repeat(41) }, { intent: 'unknown' },
    ]) assert.equal(await accounts.authorize({ ...signup, ...bad }), null);
    assert.equal(db.prepare('SELECT * FROM local_accounts').get(), undefined);
    const attempts = await Promise.all([accounts.authorize(signup), accounts.authorize({ ...signup, username: 'singer_01' }),
        accounts.authorize({ ...signup, username: 'third' })]);
    assert.equal(attempts.filter(Boolean).length, 1);
    assert.equal(attempts[2], null);
    assert.ok(await accounts.authorize({ ...signup, username: 'third' }));
});

test('a burst of login attempts is bounded and the account is usable again after a minute', async t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    const accounts = localAccounts(db);
    const account = await accounts.authorize(signup, 1000);
    for (let n = 1; n < 20; n++) assert.equal(await accounts.authorize(signup, 1000), null);
    const login = { ...signup, intent: 'login' };
    assert.equal(await accounts.authorize(login, 60_999), null);
    assert.deepEqual(await accounts.authorize(login, 61_000), account);
});
