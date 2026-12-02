import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestWorker, TEST_SETUP_TOKEN } from './worker-fixture.ts';
import { getConfig, saveConfig } from '../worker/config.ts';
import { setupTables, getOpenpage } from '../worker/db.ts';
import { verifyPassword } from '../worker/crypto.ts';

const email = 'production-check@example.test', password = 'isolated password 123';

test('D1-only setup is atomic under concurrent requests', { timeout: 30000 }, async t => {
    const mf = await createTestWorker({ kvNamespaces: [] });
    t.after(() => mf.dispose());
    const setup = () => mf.dispatchFetch('https://project.test/admin/api/setup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, setupToken: TEST_SETUP_TOKEN }), redirect: 'manual',
    });
    const results = await Promise.all(Array.from({ length: 12 }, () => setup()));
    assert.equal(results.filter(r => r.status === 200).length, 1);
    assert.ok(results.every(r => [200, 403, 409].includes(r.status)));
    const db = await mf.getD1Database('DB');
    assert.equal(await db.prepare('SELECT COUNT(*) FROM review_config').first('COUNT(*)'), 1);
    const panelResponse = await mf.dispatchFetch('https://project.test/admin');
    assert.equal(panelResponse.status, 200);
    await panelResponse.text();
    const redirect = await mf.dispatchFetch('http://project.test/admin', { redirect: 'manual' });
    assert.equal(redirect.status, 308);
    assert.equal(redirect.headers.get('Location'), 'https://project.test/admin');
});

test('D1 prevents password rollback and stale configuration writes', { timeout: 30000 }, async t => {
    const mf = await createTestWorker({ kvNamespaces: [] });
    t.after(() => mf.dispose());
    let cookie = '';
    const api = async (path: string, body?: Record<string, unknown>) => {
        const response = await mf.dispatchFetch('https://project.test/admin/api/' + path, {
            method: body ? 'POST' : 'GET', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
            ...(body ? { body: JSON.stringify(body) } : {}), redirect: 'manual',
        });
        return { status: response.status, data: await response.json(), headers: response.headers };
    };
    assert.equal((await api('setup', { email, password, setupToken: TEST_SETUP_TOKEN })).status, 200);
    const login = await api('login', { email, password });
    cookie = login.headers.get('Set-Cookie')!.split(';')[0];
    const oldCookie = cookie;
    const DB = await mf.getD1Database('DB'), env = { DB, PROJECT_NAME: 'review' };
    const delayed = await getConfig(env);
    const changed = await api('password', { current: password, newPassword: 'replacement password 456' });
    assert.equal(changed.status, 200);
    delayed.campaign_url = 'https://late-write.test/';
    await assert.rejects(saveConfig(env, delayed), { status: 409 });
    assert.equal((await api('config')).status, 401);
    cookie = changed.headers.get('Set-Cookie')!.split(';')[0];
    assert.equal((await api('config', { revision: delayed.revision, campaign_url: 'https://stale.test/' })).status, 409);
    const stored = await getConfig(env);
    assert.equal(await verifyPassword(password, stored.password_hash), false);
    assert.equal(await verifyPassword('replacement password 456', stored.password_hash), true);
    assert.equal(stored.campaign_url, '');
    const snapshots = await Promise.all([getConfig(env), getConfig(env)]);
    snapshots[0].campaign_url = 'https://first.test/';
    snapshots[1].campaign_url = 'https://second.test/';
    const saves = await Promise.allSettled(snapshots.map(c => saveConfig(env, c)));
    assert.equal(saves.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(saves.filter(r => r.status === 'rejected' && r.reason.status === 409).length, 1);
    cookie = oldCookie;
    assert.equal((await api('config')).status, 401);
});

test('parallel wrong logins cannot exceed the five-attempt limit', { timeout: 30000 }, async t => {
    const mf = await createTestWorker({ kvNamespaces: [] });
    t.after(() => mf.dispose());
    const post = (path: string, body: Record<string, unknown>) => mf.dispatchFetch('https://project.test/admin/api/' + path, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.89' },
        body: JSON.stringify(body), redirect: 'manual',
    });
    assert.equal((await post('setup', { email, password, setupToken: TEST_SETUP_TOKEN })).status, 200);
    const results = await Promise.all(Array.from({ length: 16 }, () => post('login', { email, password: 'wrong password 123' })));
    assert.equal(results.filter(r => r.status === 401).length, 5);
    assert.equal(results.filter(r => r.status === 429).length, 11);
});

test('KV imports once and failures or corrupt legacy data never initialize an empty account', { timeout: 30000 }, async t => {
    const mf = await createTestWorker();
    t.after(() => mf.dispose());
    const DB = await mf.getD1Database('DB'), KV = await mf.getKVNamespace('KV');
    const env = { DB, KV, PROJECT_NAME: 'review' };
    await assert.rejects(getConfig({ ...env, KV: { get: async () => { throw new Error('Injected KV outage'); } } }), { status: 503 });
    assert.equal(await DB.prepare('SELECT COUNT(*) FROM review_config').first('COUNT(*)'), 0);
    for (const value of ['false', '{}', '{"password_hash":null}', '{broken']) {
        await KV.put('config', value);
        await assert.rejects(getConfig(env), { status: 503 });
        assert.equal(await DB.prepare('SELECT COUNT(*) FROM review_config').first('COUNT(*)'), 0);
    }
    const legacy = { password_hash: '0'.repeat(64), account_email: email };
    await KV.put('config', JSON.stringify(legacy));
    const configs = await Promise.all(Array.from({ length: 5 }, () => getConfig(env)));
    assert.ok(configs.every(c => c.account_email === email));
    assert.equal(await DB.prepare('SELECT COUNT(*) FROM review_config').first('COUNT(*)'), 1);
    assert.deepEqual(await KV.get('config', 'json'), legacy);
    await KV.put('config', 'false');
    assert.equal((await getConfig(env)).account_email, email);
    assert.equal((await getConfig({ DB, PROJECT_NAME: 'review' })).account_email, email);
});

test('a transient Openpage migration failure cannot create empty replacement tables', { timeout: 30000 }, async t => {
    const mf = await createTestWorker();
    t.after(() => mf.dispose());
    const db = await mf.getD1Database('DB');
    await db.exec("CREATE TABLE review_selfpage (type TEXT UNIQUE, html TEXT, updated_at TEXT); INSERT INTO review_selfpage VALUES ('safe', '<h1>Existing safe</h1>', ''), ('offer', '<h1>Existing offer</h1>', '');");
    const failing = {
        PROJECT_NAME: 'review',
        DB: {
            prepare(sql: string) {
                if (sql.startsWith('ALTER TABLE')) throw new Error('Injected rename failure');
                return db.prepare(sql);
            },
            batch(statements: Parameters<typeof db.batch>[0]) { return db.batch(statements); },
        },
    };
    assert.equal((await setupTables(failing)).success, false);
    assert.equal(await db.prepare("SELECT name FROM sqlite_master WHERE name='review_openpage'").first(), null);
    assert.equal(await getOpenpage({ DB: db, PROJECT_NAME: 'review' }, 'offer'), '<h1>Existing offer</h1>');
    assert.equal(await getOpenpage({ DB: db, PROJECT_NAME: 'review' }, 'safe'), '<h1>Existing safe</h1>');
});

test('interrupted older Openpage migrations recover missing types without overwriting newer pages', { timeout: 30000 }, async t => {
    const mf = await createTestWorker();
    t.after(() => mf.dispose());
    const DB = await mf.getD1Database('DB'), env = { DB, PROJECT_NAME: 'review' };
    assert.equal((await setupTables(env)).success, true);
    await DB.exec("CREATE TABLE review_selfpage (type TEXT UNIQUE, html TEXT, updated_at TEXT); INSERT INTO review_selfpage VALUES ('safe', 'old safe', ''), ('offer', 'old offer', ''); INSERT INTO review_openpage (type, html) VALUES ('offer', 'new offer');");
    assert.equal(await getOpenpage(env, 'safe'), 'old safe');
    assert.equal(await getOpenpage(env, 'offer'), 'new offer');
    assert.equal(await DB.prepare('SELECT COUNT(*) FROM review_selfpage').first('COUNT(*)'), 2);
});
