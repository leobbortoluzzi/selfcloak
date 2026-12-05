import type { ConfigPatch } from './types.ts';

// Shared API boundaries. Runtime dependencies are native Worker APIs only.
export const MAX_OPENPAGE_BYTES = 1_900_000; // Below D1's 2 MB row limit (including metadata).
export const MAX_JSON_BYTES = 256_000;

export class HttpError extends Error {
    readonly status: number;
    readonly code?: string;

    constructor(status: number, message: string, code?: string) {
        super(message);
        this.status = status;
        this.code = code;
    }
}

export function isObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export async function readJSON(request: Request, maxBytes = MAX_JSON_BYTES): Promise<Record<string, unknown>> {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') || '')) {
        throw new HttpError(415, 'Content-Type must be application/json');
    }
    if (Number(request.headers.get('Content-Length')) > maxBytes) throw new HttpError(413, 'Request too large');
    const reader = request.body?.getReader();
    if (!reader) throw new HttpError(400, 'JSON object required');
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            length += value.byteLength;
            if (length > maxBytes) {
                await reader.cancel();
                throw new HttpError(413, 'Request too large');
            }
            chunks.push(value);
        }
    } finally {
        reader.releaseLock();
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    let body;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
    catch { throw new HttpError(400, 'Invalid JSON'); }
    if (!isObject(body)) throw new HttpError(400, 'JSON object required');
    return body;
}

export function validatePassword(password: unknown): asserts password is string {
    if (typeof password !== 'string' || password.length < 8 || password.length > 1024) {
        throw new HttpError(400, 'Password must contain 8–1024 characters');
    }
}

export function normalizeEmail(email: unknown): string {
    if (typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        throw new HttpError(400, 'Valid email required');
    }
    return email.trim().toLowerCase();
}

export function normalizeCampaignUrl(value: unknown): string {
    if (typeof value !== 'string' || value.length > 8192) throw new HttpError(400, 'Campaign URL must be a URL');
    const normalized = value.trim();
    if (!normalized) return '';
    let url: URL;
    try { url = new URL(normalized); } catch { throw new HttpError(400, 'Campaign URL must be an absolute HTTP(S) URL'); }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
        throw new HttpError(400, 'Campaign URL must be an HTTP(S) URL without credentials or a fragment');
    }
    return normalized;
}

export function validateConfigPatch(body: Record<string, unknown>): ConfigPatch {
    if (Object.keys(body).some(key => key !== 'campaign_url' && key !== 'revision')) {
        throw new HttpError(400, 'Unsupported setting');
    }
    return 'campaign_url' in body ? { campaign_url: normalizeCampaignUrl(body.campaign_url) } : {};
}

export function openpageType(url: URL): 'safe' | 'offer' {
    const type = url.searchParams.get('type') || 'safe';
    if (type === 'safe' || type === 'offer') return type;
    throw new HttpError(400, 'Invalid Openpage type');
}

export function pageNumber(value: string | null, fallback: number, min: number, max: number): number {
    if (value === null) return fallback;
    if (!/^\d+$/.test(value)) throw new HttpError(400, 'Invalid pagination');
    const number = Number(value);
    if (!Number.isSafeInteger(number) || number < min || number > max) throw new HttpError(400, 'Invalid pagination');
    return number;
}
