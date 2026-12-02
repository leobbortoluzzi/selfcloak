export interface Config {
    revision: number;
    password_hash: string | null;
    campaign_url: string;
    account_email?: string;
    session_version?: string;
    [key: string]: unknown;
}

export type ConfigPatch = Partial<Pick<Config, 'campaign_url'>>;

export interface VisitLog {
    ts?: number;
    ip?: string | null;
    country?: string | null;
    city?: string | null;
    region?: string | null;
    device?: string | null;
    ua?: string | null;
    referer?: string | null;
    path?: string | null;
    query?: string | null;
    asn?: string | null;
    asOrg?: string | null;
    action?: string | null;
    blockReason?: string | null;
}

export interface StoredLogRow {
    ts: number;
    ip: string | null;
    country: string | null;
    city: string | null;
    region: string | null;
    device: string | null;
    ua: string | null;
    referer: string | null;
    path: string | null;
    query: string | null;
    asn: string | null;
    as_org: string | null;
    action: string | null;
    block_reason: string | null;
}

export interface KeyValueReadStore {
    get<T = unknown>(key: string, type?: 'json' | 'text'): Promise<T | null>;
}

export interface KeyValueStore extends KeyValueReadStore {
    put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
    delete(key: string): Promise<void>;
}

export interface PreparedStatementLike {
    bind(...values: unknown[]): PreparedStatementLike;
    run<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
    all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
    first<T = Record<string, unknown>>(columnName?: string): Promise<T | null>;
}

export interface DatabaseLike {
    prepare(query: string): PreparedStatementLike;
    batch(statements: PreparedStatementLike[]): Promise<Array<{ results?: Array<Record<string, unknown>> }>>;
}

// KV is optional and read-only, exclusively for importing older installations.
export interface StorageEnv {
    DB?: DatabaseLike;
    KV?: KeyValueReadStore;
    PROJECT_NAME?: unknown;
}
