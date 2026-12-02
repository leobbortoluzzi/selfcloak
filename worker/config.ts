import { getPrefix, setupTables } from './db.ts';
import { HttpError, isObject, normalizeCampaignUrl, normalizeEmail } from './validation.ts';
import type { Config, StorageEnv } from './types.ts';

const DEFAULT_CONFIG: Config = { revision: 0, password_hash: null, campaign_url: '' };

export function parseConfig(raw: unknown): Config {
    if (raw === null) return { ...DEFAULT_CONFIG };
    if (!isObject(raw)) throw new Error('Invalid stored configuration');
    // Preserve unrecognized data in storage for existing administrators without exposing it through the panel API.
    const config: Config = { ...DEFAULT_CONFIG, ...raw };
    validateStoredConfig(config);
    return config;
}

interface ConfigRow { data: string; revision: number }

export async function getConfig(env: StorageEnv): Promise<Config> {
    if (!env.DB) throw new HttpError(503, 'D1 database is not bound as DB. Check Worker bindings.');
    const db = env.DB, table = `${getPrefix(env)}_config`;
    const read = () => db.prepare(`SELECT data, revision FROM \`${table}\` WHERE id = 1`).first<ConfigRow>();
    try {
        // No replica session: security/configuration reads must use the primary.
        let row: ConfigRow | null;
        try { row = await read(); }
        catch (error) {
            if (!(error instanceof Error) || !error.message.includes('no such table')) throw error;
            const setup = await setupTables(env);
            if (!setup.success) throw new Error(setup.error, { cause: error });
            row = await read();
        }
        if (!row) {
            // Do not write/delete KV. Once D1 is initialized it is authoritative.
            const legacy = env.KV ? await env.KV.get('config', 'json') : null;
            const initial = parseConfig(legacy);
            if (legacy !== null && !initial.password_hash) throw new Error('Existing KV configuration has no valid account');
            await db.prepare(`INSERT INTO \`${table}\` (id, data, revision) VALUES (1, ?, 0) ON CONFLICT(id) DO NOTHING`)
                .bind(serializeConfig(initial)).run();
            row = await read();
        }
        if (!row || !Number.isSafeInteger(row.revision) || row.revision < 0) throw new Error('Invalid configuration revision');
        const data: unknown = JSON.parse(row.data);
        if (!isObject(data) || !Object.hasOwn(data, 'password_hash')) throw new Error('Incomplete stored configuration');
        const config = parseConfig(data);
        if (row.revision > 0 && !config.password_hash) throw new Error('Initialized account is missing credentials');
        return { ...config, revision: row.revision };
    } catch (error: unknown) {
        console.error('[SelfCloak] Failed to read configuration:', error instanceof Error ? error.message : String(error));
        throw new HttpError(503, 'Configuration unavailable. Try again later; existing settings have not been changed.');
    }
}

function validateStoredConfig(config: Config): void {
    const hash = config.password_hash;
    if (hash !== null && (typeof hash !== 'string' || !(/^[a-f0-9]{64}$/i.test(hash) || /^pbkdf2-sha256\$100000\$[^$]+\$[^$]+$/.test(hash)))) {
        throw new Error('Invalid stored credentials');
    }
    if (hash && !config.account_email) throw new Error('Stored account is missing email');
    if (config.account_email !== undefined) {
        if (!hash) throw new Error('Stored account is missing credentials');
        config.account_email = normalizeEmail(config.account_email);
    }
    if (config.session_version !== undefined && (typeof config.session_version !== 'string' || !config.session_version)) throw new Error('Invalid stored session');
    config.campaign_url = normalizeCampaignUrl(config.campaign_url);
}

function serializeConfig(config: Config): string {
    validateStoredConfig(config);
    const data: Partial<Config> = { ...config };
    delete data.revision;
    return JSON.stringify(data);
}

export async function saveConfig(env: StorageEnv, config: Config): Promise<void> {
    if (!env.DB) throw new HttpError(503, 'D1 database is not bound as DB.');
    if (!Number.isSafeInteger(config.revision) || config.revision < 0) throw new HttpError(409, 'Reload the panel before saving.');
    const data = serializeConfig(config);
    const row = await env.DB.prepare(`UPDATE \`${getPrefix(env)}_config\`
        SET data = ?, revision = revision + 1 WHERE id = 1 AND revision = ? RETURNING revision`)
        .bind(data, config.revision).first<{ revision: number }>();
    if (!row) throw new HttpError(409, 'Settings changed in another request. Reload the panel and review your changes before saving again.');
    config.revision = row.revision;
}
