// ═══════════════════════════════════════════════════════════
// AUTH HELPERS
// ═══════════════════════════════════════════════════════════

import { verifyToken, requireSecret } from './crypto.ts';
import { getConfig } from './config.ts';
import { HttpError } from './validation.ts';
import { getPrefix, setupLoginLimits } from './db.ts';
import type { Config, StorageEnv } from './types.ts';

export function getTokenFromRequest(request: Request): string | null {
    const cookies = (request.headers.get('Cookie') || '').split(';').map(value => value.trim());
    for (const name of ['oc_token', 'sc_token']) {
        const cookie = cookies.find(value => value.startsWith(name + '=') && value.slice(name.length + 1));
        if (cookie?.slice(name.length + 1)) return cookie.slice(name.length + 1);
    }
    const a = request.headers.get('Authorization') || '';
    if (a.startsWith('Bearer ')) return a.slice(7);
    return null;
}

export async function authenticatedConfig(request: Request, env: StorageEnv & { SECRET?: unknown }, snapshot?: Config): Promise<Config | null> {
    const token = getTokenFromRequest(request);
    if (!token) return null;
    const secret = requireSecret(env);
    const config = snapshot ?? await getConfig(env);
    return config.password_hash && await verifyToken(token, secret, config.session_version) ? config : null;
}

export function json(data: unknown, status = 200, extraHeaders?: HeadersInit): Response {
    const headers = new Headers(extraHeaders);
    headers.set('Content-Type', 'application/json;charset=UTF-8');
    headers.set('Cache-Control', 'no-store');
    return new Response(JSON.stringify(data), { status, headers });
}

export function withCookie(res: Response, cookie: string | string[]): Response {
    const h = new Headers(res.headers);
    for (const value of Array.isArray(cookie) ? cookie : [cookie]) h.append('Set-Cookie', value);
    return new Response(res.body, { status: res.status, headers: h });
}

/**
 * Session cookie flags. Secure is only set on HTTPS so local wrangler (http) still works.
 */
export function sessionCookie(token: string, request: Request, { clear = false, name = 'oc_token' }: { clear?: boolean; name?: string } = {}): string {
    const isHttps = request && new URL(request.url).protocol === 'https:';
    const secure = isHttps ? '; Secure' : '';
    if (clear) return `${name}=; Path=/admin; Max-Age=0; HttpOnly; SameSite=Strict${secure}`;
    return `oc_token=${token}; Path=/admin; HttpOnly; SameSite=Strict; Max-Age=86400${secure}`;
}

// ═══════════════════════════════════════════════════════════
// RATE LIMITING
// ═══════════════════════════════════════════════════════════

const MAX_ATTEMPTS = 5;
const WINDOW_SECONDS = 900; // 15 minutes

/**
 * Hash the IP before persisting a login counter.
 */
async function hashIP(ip: string): Promise<string> {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip));
    return Array.from(new Uint8Array(buf)).slice(0, 8).map(b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Check if a login attempt is rate limited.
 * Returns { allowed: boolean, remaining: number, retryAfter: number }
 */
export interface RateLimitResult {
    allowed: boolean;
    remaining: number;
    retryAfter: number;
    key: string;
    count: number;
    expires_at: number;
}

export async function reserveLoginAttempt(env: StorageEnv, ip: string): Promise<RateLimitResult> {
    if (!env.DB) throw new HttpError(503, 'Login requires D1.');
    const db = env.DB;
    const key = await hashIP(ip), now = Math.floor(Date.now() / 1000);
    const table = `${getPrefix(env)}_login_limits`;
    // Reserve before checking credentials so parallel requests cannot share a slot.
    const reserve = () => db.prepare(`INSERT INTO \`${table}\` (key, count, expires_at) VALUES (?, 1, ?)
        ON CONFLICT(key) DO UPDATE SET
            count = CASE WHEN expires_at <= ? THEN 1 ELSE count + 1 END,
            expires_at = CASE WHEN expires_at <= ? THEN excluded.expires_at ELSE expires_at END
        WHERE expires_at <= ? OR count < ? RETURNING count, expires_at`)
        .bind(key, now + WINDOW_SECONDS, now, now, now, MAX_ATTEMPTS)
        .first<{ count: number; expires_at: number }>();
    try {
        const row = await reserve().catch(async (error: unknown) => {
            if (!(error instanceof Error) || !error.message.includes(`no such table: ${table}`)) throw error;
            await setupLoginLimits({ DB: db, PROJECT_NAME: env.PROJECT_NAME });
            return reserve();
        });
        if (row) {
            await db.prepare(`DELETE FROM \`${table}\` WHERE key IN
                (SELECT key FROM \`${table}\` WHERE expires_at <= ? LIMIT 100)`)
                .bind(now).run();
            return { allowed: true, remaining: MAX_ATTEMPTS - row.count, retryAfter: 0, key, ...row };
        }
        const blocked = await db.prepare(`SELECT expires_at FROM \`${table}\` WHERE key = ?`).bind(key).first<{ expires_at: number }>();
        const expires_at = blocked?.expires_at ?? now;
        return { allowed: false, remaining: 0, retryAfter: Math.max(1, expires_at - now), key, count: MAX_ATTEMPTS, expires_at };
    } catch (error: unknown) {
        console.error('[SelfCloak] Rate limit check error:', error instanceof Error ? error.message : String(error));
        throw new HttpError(503, 'Login temporarily unavailable. Try again later.');
    }
}

/**
 * Clear rate limit after successful login.
 */
export async function clearRateLimit(env: StorageEnv, slot: RateLimitResult): Promise<void> {
    if (!env.DB) throw new HttpError(503, 'Login requires D1.');
    try {
        // Do not clear attempts admitted after this request.
        await env.DB.prepare(`DELETE FROM \`${getPrefix(env)}_login_limits\` WHERE key = ? AND count = ? AND expires_at = ?`)
            .bind(slot.key, slot.count, slot.expires_at).run();
    } catch (error: unknown) {
        console.error('[SelfCloak] Rate limit clear error:', error instanceof Error ? error.message : String(error));
    }
}
