export const RETENTION_CRON = '0 * * * *';
export const RETENTION_MIN_DAYS = 1;
export const RETENTION_MAX_DAYS = 365;
export const RETENTION_BATCH_SIZE = 5_000;

export type InstallationIssue = 'D1_NOT_BOUND' | 'D1_UNAVAILABLE' | 'SECRET_NOT_CONFIGURED' | 'CONFIG_UNAVAILABLE';

export type InstallationStatus = {
    checkedAt: number;
    database:
        | { state: 'missing' }
        | { state: 'unavailable' }
        | { state: 'connected'; tables: { visits: boolean; openpages: boolean; loginLimits: boolean }; visits: 'empty' | 'present' | 'missing' };
};

export type RetentionStatus = {
    days: number | null;
    revision: number;
    lastRun: { at: number; status: 'success'; deleted: number } | { at: number; status: 'failed' } | null;
};
