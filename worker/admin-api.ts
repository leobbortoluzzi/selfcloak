// ═══════════════════════════════════════════════════════════
// ADMIN API
// ═══════════════════════════════════════════════════════════

import { hashPassword, verifyPassword, createToken, requireSecret, isSetupTokenConfigured, verifySetupToken } from './crypto.ts';
import { HttpError, readJSON, validatePassword, normalizeEmail, validateConfigPatch, openpageType, pageNumber, MAX_OPENPAGE_BYTES } from './validation.ts';
import { getConfig, saveConfig } from './config.ts';
import { authenticatedConfig, json, withCookie, sessionCookie, reserveLoginAttempt, clearRateLimit } from './auth.ts';
import { PLATFORM_PRESETS } from './tracking-presets.ts';
import { getRetention, inspectInstallation, saveRetention } from './maintenance.ts';
import {
    isDbConfigured,
    fetchLogs as dbFetchLogs,
    fetchStats as dbFetchStats,
    deleteLogs as dbDeleteLogs,
    testConnection as dbTestConnection,
    saveOpenpage as dbSaveOpenpage,
    getOpenpage as dbGetOpenpage,
    checkTablesExist as dbCheckTables,
    setupTables as dbSetupTables,
    getSetupSQL as dbGetSetupSQL,
} from './db.ts';
import type { Config, ConfigPatch, VisitLog } from './types.ts';
import type { WorkerEnv } from './env.ts';

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function checkRevision(body: Record<string, unknown>, config: Config): void {
    if ('revision' in body && body.revision !== config.revision) {
        throw new HttpError(409, 'Settings changed. Reload the panel and review your changes before saving again.');
    }
}

function publicConfig(config: Config) {
    return { revision: config.revision, campaign_url: config.campaign_url };
}

function buildStats(logs: VisitLog[]) {
    const total = logs.length, offers = logs.filter(l => l.action === 'offer').length;
    const countryMap: Record<string, number> = Object.create(null);
    const reasonMap: Record<string, number> = Object.create(null);
    logs.forEach(l => {
        const country = l.country || 'Unknown';
        countryMap[country] = (countryMap[country] || 0) + 1;
        if (l.blockReason) reasonMap[l.blockReason] = (reasonMap[l.blockReason] || 0) + 1;
    });
    return {
        total, offers, safe: total - offers,
        topCountries: Object.entries(countryMap).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([c, n]) => ({ country: c, count: n })),
        topReasons: Object.entries(reasonMap).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([r, n]) => ({ reason: r, count: n })),
    };
}

export async function handleAdminAPI(request: Request, env: WorkerEnv, pathname: string): Promise<Response> {
    const method = request.method;
    if (!['GET', 'HEAD'].includes(method)) {
        const origin = request.headers.get('Origin');
        if (origin && origin !== new URL(request.url).origin) throw new HttpError(403, 'Cross-origin requests are not allowed');
        if (request.headers.get('Sec-Fetch-Site') === 'cross-site') throw new HttpError(403, 'Cross-site requests are not allowed');
    }

    // ── Setup (no auth) ──
    if (pathname === '/admin/api/setup' && method === 'POST') {
        const config = await getConfig(env);
        if (config.password_hash) return json({ error: 'Already configured' }, 403);
        if (!isSetupTokenConfigured(env.SETUP_TOKEN)) {
            return json({ error: 'Account setup is disabled. Configure the SETUP_TOKEN Worker secret.' }, 503);
        }
        const { email, password, setupToken } = await readJSON(request);
        if (!await verifySetupToken(env.SETUP_TOKEN, setupToken)) {
            return json({ error: 'Invalid setup token.' }, 403);
        }
        validatePassword(password);
        config.account_email = normalizeEmail(email);
        config.password_hash = await hashPassword(password);
        config.session_version = crypto.randomUUID();
        await saveConfig(env, config);
        return json({ ok: true });
    }

    // ── Login (rate limited) ──
    if (pathname === '/admin/api/login' && method === 'POST') {
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

        // Check rate limit
        const config = await getConfig(env);
        const rl = await reserveLoginAttempt(env, ip);
        if (!rl.allowed) {
            return json({
                error: 'Too many login attempts. Wait before trying again.',
                code: 'LOGIN_RATE_LIMITED',
                retryAfter: rl.retryAfter,
            }, 429, { 'Retry-After': String(rl.retryAfter) });
        }

        const body = await readJSON(request);
        const email = normalizeEmail(body.email), password = body.password;
        validatePassword(password);
        if (!config.password_hash) return json({ error: 'Not configured yet' }, 403);

        // 1. Local check
        const passwordMatches = await verifyPassword(password, config.password_hash);
        if (email !== (config.account_email || '').trim().toLowerCase() || !passwordMatches) {
            // The attempt was reserved atomically before password verification.
            const remaining = rl.remaining;
            return json({
                error: `Invalid credentials${remaining <= 2 ? `. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.` : ''}`
            }, 401);
        }

        // Successful login — clear rate limit
        await clearRateLimit(env, rl);
        if (!config.password_hash.startsWith('pbkdf2-sha256$') || !config.session_version) {
            config.password_hash = await hashPassword(password);
            config.session_version = crypto.randomUUID();
            await saveConfig(env, config);
        }
        const secret = requireSecret(env);
        const token = await createToken(secret, config.session_version);
        return withCookie(json({ ok: true }), sessionCookie(token, request));
    }

    if (pathname === '/admin/api/logout' && method === 'POST')
        return withCookie(json({ ok: true }), ['oc_token', 'sc_token'].map(name => sessionCookie('', request, { clear: true, name })));

    if (pathname === '/admin/api/check' && method === 'GET') {
        const config = await getConfig(env).catch(async (error: unknown) => {
            const result = await dbTestConnection(env);
            if (!result.connected) throw new HttpError(503, 'Could not connect to D1.', 'D1_UNAVAILABLE');
            if (error instanceof HttpError) throw new HttpError(error.status, error.message, 'CONFIG_UNAVAILABLE');
            throw error;
        });
        return json({
            authed: !!await authenticatedConfig(request, env, config),
            setup: config.password_hash ? 'configured' : isSetupTokenConfigured(env.SETUP_TOKEN) ? 'available' : 'disabled',
            panelOnly: true,
        });
    }

    // ── Require auth below ─────────────────────────────────
    const authorized = await authenticatedConfig(request, env);
    if (!authorized) return json({ error: 'Unauthorized', code: 'SESSION_REQUIRED' }, 401);

    if (pathname === '/admin/api/platforms')
        return json(Object.entries(PLATFORM_PRESETS).map(([key, p]) => ({
            key,
            label: p.label,
            urlTemplate: p.urlTemplate,
            note: p.note,
        })));

    if (pathname === '/admin/api/config' && method === 'GET') {
        return json(publicConfig(authorized));
    }

    if (pathname === '/admin/api/config' && method === 'POST') {
        const body = await readJSON(request);
        const patch: ConfigPatch = validateConfigPatch(body);
        const config = authorized;
        checkRevision(body, config);

        const updated: Config = { ...config, ...patch };
        await saveConfig(env, updated);
        return json({ ok: true, revision: updated.revision, config: publicConfig(updated) });
    }

    // ── Openpage (D1) ──
    if (pathname === '/admin/api/openpage' && method === 'GET') {
        const url = new URL(request.url);
        const type = openpageType(url);
        if (!isDbConfigured(env)) throw new HttpError(400, 'Database not configured. Openpage requires D1.');
        try {
            const html = await dbGetOpenpage(env, type);
            return json({ html: html || '' });
        } catch (error: unknown) {
            console.error('[SelfCloak] Openpage GET error:', errorMessage(error));
            throw new HttpError(503, 'Could not load Openpage. Please try again.');
        }
    }

    if (pathname === '/admin/api/openpage' && method === 'POST') {
        if (!isDbConfigured(env)) {
            return json({ error: 'Database not configured. Openpage requires D1.' }, 400);
        }
        const type = openpageType(new URL(request.url));
        // JSON escaping may expand the HTML; the decoded byte limit remains authoritative.
        const { html } = await readJSON(request, MAX_OPENPAGE_BYTES * 6 + 1024);
        if (typeof html !== 'string') throw new HttpError(400, 'Missing html field');
        const size = new TextEncoder().encode(html).byteLength;
        if (size > MAX_OPENPAGE_BYTES) throw new HttpError(413, 'File too large (max 1.9 MB UTF-8)');
        try {
            await dbSaveOpenpage(env, html, type);
            return json({ ok: true, size });
        } catch (error: unknown) {
            console.error('[SelfCloak] Openpage POST error:', errorMessage(error));
            throw new HttpError(503, 'Could not save Openpage. Please try again.');
        }
    }

    // ── Logs (D1 only) ──
    if (pathname === '/admin/api/logs' && method === 'GET') {
        if (!isDbConfigured(env)) {
            return json({ logs: [], count: 0, stats: buildStats([]), source: 'none', error: 'D1 not configured' });
        }
        const url = new URL(request.url);
        const limit = pageNumber(url.searchParams.get('limit'), 100, 1, 500);
        const offset = pageNumber(url.searchParams.get('offset'), 0, 0, Number.MAX_SAFE_INTEGER);
        const result = await dbFetchLogs(env, { limit, offset });
        return json({ logs: result.logs, count: result.count, stats: buildStats(result.logs), source: 'd1' });
    }

    if (pathname === '/admin/api/logs' && method === 'DELETE') {
        if (isDbConfigured(env)) {
            await dbDeleteLogs(env);
        }
        return json({ ok: true });
    }

    if (pathname === '/admin/api/installation' && method === 'GET') return json(await inspectInstallation(env));

    if (pathname === '/admin/api/retention' && method === 'GET') return json(await getRetention(env));
    if (pathname === '/admin/api/retention' && method === 'POST') {
        const { days, revision } = await readJSON(request);
        return json(await saveRetention(env, days, revision));
    }

    // ── D1 status ──
    if (pathname === '/admin/api/db/status' && method === 'GET') {
        const configured = isDbConfigured(env);
        if (!configured) return json({ configured: false });
        const conn = await dbTestConnection(env);
        const tables = conn.connected ? await dbCheckTables(env) : { visits: false, openpages: false };
        return json({ configured: true, ...conn, tables });
    }

    // ── D1 table check ──
    if (pathname === '/admin/api/db/tables' && method === 'GET') {
        if (!isDbConfigured(env)) return json({ error: 'D1 not configured' }, 400);
        const tables = await dbCheckTables(env);
        return json({ tables });
    }

    // ── D1 auto-setup ──
    if (pathname === '/admin/api/db/setup' && method === 'POST') {
        if (!isDbConfigured(env)) return json({ error: 'D1 not configured' }, 400);
        try {
            const result = await dbSetupTables(env);
            if (result.success) {
                return json({ ok: true, method: result.method });
            }
            return json({ ok: false, error: result.error, sql: result.sql || dbGetSetupSQL(env) }, 503);
        } catch (error: unknown) {
            return json({ ok: false, error: 'Setup failed: ' + errorMessage(error), sql: dbGetSetupSQL(env) }, 500);
        }
    }

    // ── Stats (for overview) ──
    if (pathname === '/admin/api/stats' && method === 'GET') {
        if (isDbConfigured(env)) {
            const stats = await dbFetchStats(env);
            if (stats) return json({ stats, source: 'd1' });
        }
        throw new HttpError(503, 'Visit statistics are unavailable. Check D1 setup.');
    }

    // ── Password ──
    if (pathname === '/admin/api/password' && method === 'POST') {
        const body = await readJSON(request);
        const { current, newPassword } = body;
        const config = authorized;
        checkRevision(body, config);
        if (!await verifyPassword(current, config.password_hash)) return json({ error: 'Wrong password' }, 401);
        validatePassword(newPassword);
        config.password_hash = await hashPassword(newPassword);
        config.session_version = crypto.randomUUID();
        await saveConfig(env, config);
        const token = await createToken(requireSecret(env), config.session_version);
        return withCookie(json({ ok: true, revision: config.revision }), sessionCookie(token, request));
    }

    return json({ error: 'Not found' }, 404);
}
