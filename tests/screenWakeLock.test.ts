import assert from 'node:assert/strict';
import test from 'node:test';
import { screenWakeLock } from '../hooks/useScreenWakeLock';

class Screen extends EventTarget {
    visibilityState: DocumentVisibilityState = 'visible';
    display(state: DocumentVisibilityState) {
        this.visibilityState = state;
        this.dispatchEvent(new Event('visibilitychange'));
    }
}
class Sentinel extends EventTarget {
    released = false;
    async release() {
        this.released = true;
        this.dispatchEvent(new Event('release'));
    }
}

test('leaving a score releases a delayed lock without deactivating a later screen', async () => {
    const page = new Screen();
    const first = new Sentinel();
    const second = new Sentinel();
    const pending = Promise.withResolvers<Sentinel>();
    let attempts = 0;
    const store = screenWakeLock(() => ++attempts === 1 ? pending.promise : Promise.resolve(second), page);
    const dispose = store.subscribe(() => {});
    page.display('visible');
    assert.equal(attempts, 1);
    dispose();
    const stop = store.subscribe(() => {});
    pending.resolve(first);
    await pending.promise;
    assert.equal(first.released, true);
    assert.equal(store.snapshot(), 'active');
    stop();
    assert.equal(second.released, true);
    assert.equal(store.snapshot(), 'idle');
});

test('hidden scores do not request locks and visible scores recover after denial or a system release', async () => {
    const page = new Screen();
    page.display('hidden');
    const locks: Sentinel[] = [];
    let attempts = 0;
    const store = screenWakeLock(async () => {
        if (++attempts === 1) throw Error('denied');
        const lock = new Sentinel();
        locks.push(lock);
        return lock;
    }, page);
    const stop = store.subscribe(() => {});
    assert.equal(attempts, 0);
    page.display('visible');
    await Promise.resolve();
    assert.equal(store.snapshot(), 'error');
    page.display('visible');
    await Promise.resolve();
    assert.equal(store.snapshot(), 'active');
    await locks[0].release();
    assert.equal(store.snapshot(), 'idle');
    page.display('visible');
    await Promise.resolve();
    assert.equal(store.snapshot(), 'active');
    stop();
    page.display('visible');
    assert.equal(attempts, 3);
    assert.equal(locks[1].released, true);
});
