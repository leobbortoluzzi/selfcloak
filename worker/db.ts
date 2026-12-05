// ═══════════════════════════════════════════════════════════
// CLOUDFLARE D1 INTEGRATION
// ═══════════════════════════════════════════════════════════

import type { DatabaseLike, StoredLogRow, VisitLog } from './types.ts';

type DatabaseEnv = { DB?: DatabaseLike; PROJECT_NAME?: unknown };
type QueryResult = { results?: Array<Record<string, unknown>> };

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

/**
 * Get project prefix. Forms `<PROJECT_NAME>_logs` and `<PROJECT_NAME>_openpage`.
 */
export function getPrefix(env: { PROJECT_NAME?: unknown }): string {
    // Sanitize to prevent SQL injection in table names
    let name = String(env.PROJECT_NAME || 'default').trim().toLowerCase();
    name = name.replace(/[^a-z0-9_]/g, '').slice(0, 64);
    return name || 'default';
}

/**
 * Check if D1 is configured in the environment.
 */
export function isDbConfigured(env: DatabaseEnv): env is DatabaseEnv & { DB: DatabaseLike } {
    return Boolean(env.DB);
}

function loginLimitStatements(prefix: string): string[] {
    return [
        `CREATE TABLE IF NOT EXISTS \`${prefix}_login_limits\` (
            key TEXT PRIMARY KEY,
            count INTEGER NOT NULL,
            expires_at INTEGER NOT NULL
        )`,
        `CREATE INDEX IF NOT EXISTS \`${prefix}_login_expiry\` ON \`${prefix}_login_limits\` (expires_at)`,
    ];
}

export async function setupLoginLimits(env: DatabaseEnv & { DB: DatabaseLike }): Promise<void> {
    await env.DB.batch(loginLimitStatements(getPrefix(env)).map(statement => env.DB.prepare(statement)));
}

function setupStatements(prefix: string): string[] {
    return [
        `CREATE TABLE IF NOT EXISTS \`${prefix}_config\` (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            data TEXT NOT NULL CHECK (json_valid(data)),
            revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
        )`,
        ...loginLimitStatements(prefix),
        `CREATE TABLE IF NOT EXISTS \`${prefix}_logs\` (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            ts INTEGER DEFAULT (cast(unixepoch() * 1000 as integer)),
            ip TEXT,
            country TEXT,
            city TEXT,
            region TEXT,
            device TEXT,
            ua TEXT,
            referer TEXT,
            path TEXT,
            query TEXT,
            asn TEXT,
            as_org TEXT,
            action TEXT,
            block_reason TEXT
        )`,
        `CREATE TABLE IF NOT EXISTS \`${prefix}_openpage\` (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            type TEXT NOT NULL UNIQUE,
            html TEXT NOT NULL,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )`,
        `CREATE INDEX IF NOT EXISTS \`${prefix}_logs_ts\` ON \`${prefix}_logs\` (ts DESC)`,
        `CREATE INDEX IF NOT EXISTS \`${prefix}_logs_action_ts\` ON \`${prefix}_logs\` (action, ts DESC)`,
        `CREATE INDEX IF NOT EXISTS \`${prefix}_logs_country\` ON \`${prefix}_logs\` (country)`,
        `CREATE INDEX IF NOT EXISTS \`${prefix}_logs_reason\` ON \`${prefix}_logs\` (block_reason) WHERE action != 'offer' AND block_reason != ''`,
    ];
}

/**
 * SQL for manual D1 setup when automatic table creation is unavailable.
 * The prefix is sanitized by getPrefix before it reaches this string.
 */
export function getSetupSQL(env: { PROJECT_NAME?: unknown }): string {
    return setupStatements(getPrefix(env)).map(statement => `${statement};`).join('\n\n');
}

/**
 * Auto-create required tables in D1.
 */
export async function setupTables(env: DatabaseEnv): Promise<{ success: true; method: string } | { success: false; error: string; sql: string }> {
    if (!isDbConfigured(env)) {
        throw new Error('D1 (DB) not configured');
    }

    const prefix = getPrefix(env);
    try {
        await migrateOpenpageTable(env);
        await env.DB.batch(setupStatements(prefix).map(statement => env.DB.prepare(statement)));
        return { success: true, method: 'd1-batch' };
    } catch (e) {
        console.error('[SelfCloak] D1 auto-setup error:', errorMessage(e));
        return { success: false, error: errorMessage(e), sql: getSetupSQL(env) };
    }
}

/**
 * Check which optional storage tables exist.
 */
export async function checkTablesExist(env: DatabaseEnv): Promise<{ visits: boolean; openpages: boolean }> {
    if (!isDbConfigured(env)) return { visits: false, openpages: false };
    const prefix = getPrefix(env);
    await migrateOpenpageTable(env);

    const { results } = await env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN (?, ?, ?)"
    ).bind(`${prefix}_logs`, `${prefix}_openpage`, `${prefix}_selfpage`).all<{ name: string }>();
    const names = new Set(results.map(row => row.name));
    return {
        visits: names.has(`${prefix}_logs`),
        openpages: names.has(`${prefix}_openpage`) || names.has(`${prefix}_selfpage`),
    };
}

/**
 * Test Database connection.
 */
export async function testConnection(env: DatabaseEnv): Promise<{ connected: true } | { connected: false; error: string }> {
    if (!isDbConfigured(env)) {
        return { connected: false, error: 'D1 binding (DB) not configured' };
    }
    try {
        await env.DB.prepare('SELECT 1').run();
        return { connected: true };
    } catch (error: unknown) {
        return { connected: false, error: errorMessage(error) };
    }
}

/**
 * Insert a visit log into D1.
 * Non-blocking: errors are logged but don't affect the response.
 */
export async function insertLog(env: DatabaseEnv, visit: VisitLog): Promise<void> {
    if (!isDbConfigured(env)) return;
    const prefix = getPrefix(env);

    const runInsert = () => env.DB.prepare(`
            INSERT INTO \`${prefix}_logs\`
            (ts, ip, country, city, region, device, ua, referer, path, query, asn, as_org, action, block_reason)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
            visit.ts || Date.now(),
            visit.ip || null,
            visit.country || null,
            visit.city || null,
            visit.region || null,
            visit.device || null,
            visit.ua || null,
            visit.referer || null,
            visit.path || null,
            visit.query || '',
            visit.asn || null,
            visit.asOrg || null,
            visit.action || null,
            visit.blockReason || ''
        ).run();

    try {
        await runInsert();
    } catch (error: unknown) {
        if (errorMessage(error).includes('no such table')) {
            const setup = await setupTables(env);
            if (setup.success) {
                try {
                    await runInsert();
                } catch (retryError: unknown) {
                    console.error('[SelfCloak] D1 insert log retry error:', errorMessage(retryError));
                }
            }
        } else {
            console.error('[SelfCloak] D1 insert log error:', errorMessage(error));
        }
    }
}

/**
 * Fetch visit logs from D1 with pagination.
 */
export async function fetchLogs(env: DatabaseEnv, { limit = 100, offset = 0, action = null }: { limit?: number; offset?: number; action?: string | null } = {}): Promise<{ logs: VisitLog[]; count: number }> {
    if (!isDbConfigured(env)) return { logs: [], count: 0 };
    const prefix = getPrefix(env);

    try {
        // Get total count
        const table = `\`${prefix}_logs\``;
        const predicate = action ? ' WHERE action = ?' : '';
        const params = action ? [action] : [];
        const count = await env.DB.prepare(`SELECT COUNT(*) as c FROM ${table}${predicate}`)
            .bind(...params).first<number>('c');
        const { results } = await env.DB.prepare(
            `SELECT * FROM ${table}${predicate} ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`
        ).bind(...params, limit, offset).all<StoredLogRow>();

        const logs = results.map(l => ({
            ts: l.ts,
            ip: l.ip,
            country: l.country,
            city: l.city,
            region: l.region,
            device: l.device,
            ua: l.ua,
            referer: l.referer,
            path: l.path,
            query: l.query,
            asn: l.asn,
            asOrg: l.as_org,
            action: l.action,
            blockReason: l.block_reason,
        }));

        return { logs, count: count ?? 0 };
    } catch (error: unknown) {
        if (!errorMessage(error).includes('no such table')) {
            console.error('[SelfCloak] D1 fetch logs error:', errorMessage(error));
            throw error;
        }
        return { logs: [], count: 0 };
    }
}

/**
 * Get stats from D1 (aggregated counts).
 */
export async function fetchStats(env: DatabaseEnv): Promise<{ total: number; offers: number; safe: number; topCountries: Array<{ country: string; count: number }>; topReasons: Array<{ reason: string; count: number }> } | null> {
    if (!isDbConfigured(env)) return null;
    const prefix = getPrefix(env);

    try {
        // Run all queries concurrently via batch for performance
        const results: QueryResult[] = await env.DB.batch([
            env.DB.prepare(`SELECT COUNT(*) as c FROM \`${prefix}_logs\``),
            env.DB.prepare(`SELECT COUNT(*) as c FROM \`${prefix}_logs\` WHERE action = 'offer'`),
            env.DB.prepare(`SELECT country, COUNT(*) as count FROM \`${prefix}_logs\` WHERE country IS NOT NULL GROUP BY country ORDER BY count DESC LIMIT 10`),
            env.DB.prepare(`SELECT block_reason, COUNT(*) as count FROM \`${prefix}_logs\` WHERE action != 'offer' AND block_reason != '' GROUP BY block_reason ORDER BY count DESC LIMIT 8`)
        ]);

        const total = Number(results[0].results?.[0]?.c || 0);
        const offers = Number(results[1].results?.[0]?.c || 0);

        const topCountries = (results[2].results || []).map(row => ({ country: String(row.country || ''), count: Number(row.count || 0) }));
        // Map D1 keys to expected camelCase keys
        const topReasons = (results[3].results || []).map(row => ({ reason: String(row.block_reason || ''), count: Number(row.count || 0) }));

        return {
            total,
            offers,
            safe: total - offers,
            topCountries,
            topReasons,
        };
    } catch (error: unknown) {
        if (!errorMessage(error).includes('no such table')) {
            console.error('[SelfCloak] D1 stats error:', errorMessage(error));
            throw error;
        }
        return null;
    }
}

/**
 * Delete all visit logs from D1.
 */
export async function deleteLogs(env: DatabaseEnv): Promise<void> {
    if (!isDbConfigured(env)) return;
    const prefix = getPrefix(env);

    try {
        await env.DB.prepare(`DELETE FROM \`${prefix}_logs\``).run();
    } catch (error: unknown) {
        if (!errorMessage(error).includes('no such table')) {
            console.error('[SelfCloak] D1 delete logs error:', errorMessage(error));
            throw error;
        }
    }
}

// ═══════════════════════════════════════════════════════════
// OPENPAGE STORAGE (D1)
// ═══════════════════════════════════════════════════════════

/**
 * Rename legacy `<prefix>_selfpage` to `<prefix>_openpage` when needed.
 */
async function migrateOpenpageTable(env: DatabaseEnv): Promise<void> {
    if (!isDbConfigured(env)) return;
    const prefix = getPrefix(env);
    const oldName = `${prefix}_selfpage`;
    const newName = `${prefix}_openpage`;
    try {
        const { results } = await env.DB.prepare(
            `SELECT name FROM sqlite_master WHERE type='table' AND name IN (?, ?)`
        ).bind(oldName, newName).all<{ name: string }>();
        const names = (results || []).map(r => r.name);
        if (names.includes(oldName) && !names.includes(newName)) {
            try {
                await env.DB.prepare(`ALTER TABLE \`${oldName}\` RENAME TO \`${newName}\``).run();
            } catch (error: unknown) {
                // Another visit/log may have migrated the table after our initial read.
                const migrated = await env.DB.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").bind(newName).first();
                if (!migrated) throw error;
            }
        } else if (names.includes(oldName) && names.includes(newName)) {
            // Recover missing types from an interrupted older migration. Never overwrite
            // a newer page and keep the legacy table as a recoverable backup.
            await env.DB.prepare(`INSERT INTO \`${newName}\` (type, html, updated_at)
                SELECT type, html, updated_at FROM \`${oldName}\` WHERE type IN ('safe', 'offer')
                ON CONFLICT(type) DO NOTHING`).run();
        }
    } catch (error: unknown) {
        console.error('[SelfCloak] D1 openpage migrate error:', errorMessage(error));
        throw error;
    }
}

/**
 * Save openpage HTML to D1.
 * Uses UPSERT (INSERT ON CONFLICT).
 */
export async function saveOpenpage(env: DatabaseEnv, html: string, type: 'safe' | 'offer' = 'safe'): Promise<void> {
    if (!isDbConfigured(env)) {
        throw new Error('D1 not configured');
    }
    const prefix = getPrefix(env);
    await migrateOpenpageTable(env);

    try {
        await env.DB.prepare(`
            INSERT INTO \`${prefix}_openpage\` (type, html, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(type) DO UPDATE SET html=excluded.html, updated_at=CURRENT_TIMESTAMP
        `).bind(type, html).run();
    } catch (error: unknown) {
        if (errorMessage(error).includes('no such table')) {
            const setup = await setupTables(env);
            if (!setup.success) throw new Error('Could not initialize Openpage storage', { cause: error });
            await env.DB.prepare(`
                INSERT INTO \`${prefix}_openpage\` (type, html, updated_at)
                VALUES (?, ?, CURRENT_TIMESTAMP)
                ON CONFLICT(type) DO UPDATE SET html=excluded.html, updated_at=CURRENT_TIMESTAMP
            `).bind(type, html).run();
        } else {
            console.error('[SelfCloak] D1 openpage save error:', errorMessage(error));
            throw error;
        }
    }
}

/**
 * Get openpage HTML from D1.
 * @returns {Promise<string>} HTML content or empty string
 */
export async function getOpenpage(env: DatabaseEnv, type: 'safe' | 'offer' = 'safe'): Promise<string> {
    if (!isDbConfigured(env)) throw new Error('D1 not configured for Openpage');
    const prefix = getPrefix(env);
    await migrateOpenpageTable(env);

    try {
        const row = await env.DB.prepare(`SELECT html FROM \`${prefix}_openpage\` WHERE type = ? LIMIT 1`).bind(type).first<{ html: string }>();
        return row?.html || '';
    } catch (error: unknown) {
        if (errorMessage(error).includes('no such table')) {
            const setup = await setupTables(env);
            if (!setup.success) throw new Error('Could not initialize Openpage storage', { cause: error });
        } else {
            console.error('[SelfCloak] D1 openpage get error:', errorMessage(error));
            throw error;
        }
        return '';
    }
}
