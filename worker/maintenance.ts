import { getPrefix } from './db.ts';
import { HttpError } from './validation.ts';
import { RETENTION_BATCH_SIZE, RETENTION_MAX_DAYS, RETENTION_MIN_DAYS } from './maintenance-contract.ts';
import type { InstallationStatus, RetentionStatus } from './maintenance-contract.ts';
import type { StorageEnv } from './types.ts';

const DAY_MS = 86_400_000;
const retentionTable = (env: StorageEnv) => `\`${getPrefix(env)}_retention\``;

export async function inspectInstallation(env: StorageEnv): Promise<InstallationStatus> {
    const checkedAt = Date.now();
    if (!env.DB) return { checkedAt, database: { state: 'missing' } };
    const prefix = getPrefix(env);
    const logs = `${prefix}_logs`;
    try {
        const { results } = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN (?, ?, ?, ?)`)
            .bind(logs, `${prefix}_openpage`, `${prefix}_selfpage`, `${prefix}_login_limits`).all<{ name: string }>();
        const names = new Set(results.map(row => row.name));
        const tables = {
            visits: names.has(logs),
            openpages: names.has(`${prefix}_openpage`) || names.has(`${prefix}_selfpage`),
            loginLimits: names.has(`${prefix}_login_limits`),
        };
        const visits = !tables.visits ? 'missing' : await env.DB.prepare(`SELECT 1 FROM \`${logs}\` LIMIT 1`).first() ? 'present' : 'empty';
        return { checkedAt, database: { state: 'connected', tables, visits } };
    } catch (error) {
        console.error('[SelfCloak] Installation check failed:', error);
        return { checkedAt, database: { state: 'unavailable' } };
    }
}

type Row = {
    days: number | null;
    revision: number;
    last_run_at: number | null;
    last_run_status: 'success' | 'failed' | null;
    last_deleted: number | null;
};

function toStatus(row: Row | null): RetentionStatus {
    const at = row?.last_run_at;
    return {
        days: row?.days ?? null,
        revision: row?.revision ?? 0,
        lastRun: !row || at == null ? null : row.last_run_status === 'success'
            ? { at, status: 'success', deleted: row.last_deleted ?? 0 }
            : { at, status: 'failed' },
    };
}

async function retentionExists(env: StorageEnv): Promise<boolean> {
    if (!env.DB) throw new HttpError(503, 'Retention requires D1.');
    return !!await env.DB.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?`)
        .bind(`${getPrefix(env)}_retention`).first();
}

export async function getRetention(env: StorageEnv): Promise<RetentionStatus> {
    if (!await retentionExists(env)) return toStatus(null);
    return toStatus(await env.DB!.prepare(`SELECT * FROM ${retentionTable(env)} WHERE id = 1`).first<Row>());
}

export async function saveRetention(env: StorageEnv, days: unknown, revision: unknown): Promise<RetentionStatus> {
    if (days !== null && (typeof days !== 'number' || !Number.isInteger(days) || days < RETENTION_MIN_DAYS || days > RETENTION_MAX_DAYS)) {
        throw new HttpError(400, `Choose a whole number from ${RETENTION_MIN_DAYS} to ${RETENTION_MAX_DAYS} days, or turn retention off.`);
    }
    if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) {
        throw new HttpError(400, 'A valid retention revision is required.');
    }
    if (!env.DB) throw new HttpError(503, 'Retention requires D1.');
    const table = retentionTable(env);
    // Existing installations gain the policy table without migrating or touching visit rows.
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS ${table} (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        days INTEGER CHECK (days IS NULL OR (typeof(days) = 'integer' AND days BETWEEN ${RETENTION_MIN_DAYS} AND ${RETENTION_MAX_DAYS})),
        revision INTEGER NOT NULL,
        last_run_at INTEGER,
        last_run_status TEXT CHECK (last_run_status IN ('success', 'failed')),
        last_deleted INTEGER
    )`).run();
    const row = await env.DB.prepare(`INSERT INTO ${table} (id, days, revision)
        SELECT 1, ?, 1 WHERE ? = 0 OR EXISTS (SELECT 1 FROM ${table} WHERE id = 1)
        ON CONFLICT(id) DO UPDATE SET days = excluded.days, revision = revision + 1
        WHERE revision = ? RETURNING *`).bind(days, revision, revision).first<Row>();
    if (!row) throw new HttpError(409, 'Retention settings changed. Refresh and try again.');
    return toStatus(row);
}

export async function runRetention(env: StorageEnv, scheduledTime: number): Promise<void> {
    if (!env.DB || !await retentionExists(env)) return;
    const db = env.DB;
    const table = retentionTable(env);
    const logs = `\`${getPrefix(env)}_logs\``;
    const due = `id = 1 AND days IS NOT NULL
        AND (last_run_at IS NULL OR last_run_at < ?1 OR (last_run_at = ?1 AND last_run_status = 'failed'))`;
    const policy = await db.prepare(`SELECT 1 FROM ${table} WHERE ${due}`).bind(scheduledTime).first();
    if (!policy) return;
    try {
        // In one D1 transaction, use the current policy, bound the deletion, and record its result.
        // SQLite changes() reads the previous statement's row count on the same connection.
        await db.batch([
            db.prepare(`DELETE FROM ${logs} WHERE id IN (
                SELECT id FROM ${logs}
                WHERE ts > 0 AND ts < (SELECT ?1 - days * ${DAY_MS} FROM ${table} WHERE ${due})
                ORDER BY ts ASC, id ASC LIMIT ${RETENTION_BATCH_SIZE}
            )`).bind(scheduledTime),
            db.prepare(`UPDATE ${table} SET last_run_at = ?1, last_run_status = 'success', last_deleted = changes()
                WHERE ${due}`).bind(scheduledTime),
        ]);
    } catch (error) {
        try {
            await db.prepare(`UPDATE ${table} SET last_run_at = ?1, last_run_status = 'failed', last_deleted = NULL
                WHERE ${due}`).bind(scheduledTime).run();
        } catch (statusError) {
            console.error('[SelfCloak] Could not record retention failure:', statusError);
        }
        throw error;
    }
}
