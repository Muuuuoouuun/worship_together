import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type Database from 'better-sqlite3';
import { LOCAL_LOGIN_ID, LOCAL_PASSWORD_MAX, LOCAL_PASSWORD_MIN } from '../authIds';
import { withBusyRetry, writeTransaction } from './sqliteRetry';

const validId = new RegExp(`^${LOCAL_LOGIN_ID}$`);
const minute = 60_000;
const hashPassword = (password: string, salt: Buffer) => new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 }, (error, key) => {
        if (error) reject(error);
        else resolve(key);
    });
});

type Account = { id: string; name: string; salt: Buffer; hash: Buffer };
type Credentials = Partial<Record<'intent' | 'username' | 'password' | 'name', unknown>>;

/** One instance per local server database. The username and public team profile are separate. */
export class LocalAccounts {
    private readonly attempts: number[] = [];
    private pending = 0;

    constructor(private readonly db: Database.Database) {
        db.exec(`
            CREATE TABLE IF NOT EXISTS local_accounts (
                username TEXT PRIMARY KEY, id TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
                salt BLOB NOT NULL, hash BLOB NOT NULL
            );
            CREATE TABLE IF NOT EXISTS local_sessions (
                id TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_ms INTEGER NOT NULL
            );
            CREATE INDEX IF NOT EXISTS local_sessions_expiry ON local_sessions(expires_ms);
        `);
    }

    // Each sign-in has its own lifetime, independent of cookie rotation or WebView disk writes.
    issueSession(userId: string, maxAgeSeconds: number, now = Date.now()): string {
        const id = randomUUID();
        return writeTransaction(this.db, () => {
            this.db.prepare('DELETE FROM local_sessions WHERE expires_ms <= ?').run(now);
            this.db.prepare('INSERT INTO local_sessions (id, user_id, expires_ms) VALUES (?, ?, ?)').run(id, userId, now + maxAgeSeconds * 1000);
            return id;
        });
    }

    isActiveSession(id: string, userId: string, now = Date.now()): boolean {
        return Boolean(this.db.prepare('SELECT 1 FROM local_sessions WHERE id = ? AND user_id = ? AND expires_ms > ?').get(id, userId, now));
    }

    revokeSession(id: string, userId: string): void {
        withBusyRetry(() => this.db.prepare('DELETE FROM local_sessions WHERE id = ? AND user_id = ?').run(id, userId));
    }

    async authorize(input: Credentials, now = Date.now()) {
        const { intent, password } = input;
        const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
        const name = typeof input.name === 'string' ? input.name.trim() : '';
        if ((intent !== 'login' && intent !== 'register') || !validId.test(username) ||
            typeof password !== 'string' || password.length < LOCAL_PASSWORD_MIN ||
            password.length > LOCAL_PASSWORD_MAX || !password.trim() ||
            (intent === 'register' && (!name || name.length > 40))) return null;

        // Keep the work bounded on the one server that also delivers live cues.
        while (this.attempts.length && this.attempts[0] <= now - minute) this.attempts.shift();
        if (this.attempts.length >= 20 || this.pending >= 2) return null;
        this.attempts.push(now);
        this.pending++;
        try {
            if (intent === 'register') {
                const salt = randomBytes(16);
                const hash = await hashPassword(password, salt);
                const id = randomUUID();
                const result = withBusyRetry(() => this.db.prepare(
                    'INSERT INTO local_accounts (username, id, name, salt, hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT(username) DO NOTHING'
                ).run(username, id, name, salt, hash));
                return result.changes === 1 ? { id, name } : null;
            }
            const row = this.db.prepare('SELECT id, name, salt, hash FROM local_accounts WHERE username = ?').get(username) as Account | undefined;
            const candidate = await hashPassword(password, row?.salt ?? randomBytes(16));
            return row && timingSafeEqual(candidate, row.hash) ? { id: row.id, name: row.name } : null;
        } finally {
            this.pending--;
        }
    }
}

const stores = new WeakMap<Database.Database, LocalAccounts>();

export function localAccounts(db: Database.Database) {
    let accounts = stores.get(db);
    if (!accounts) {
        accounts = new LocalAccounts(db);
        stores.set(db, accounts);
    }
    return accounts;
}
