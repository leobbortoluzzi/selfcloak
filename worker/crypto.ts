// CRYPTO HELPERS

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    return buffer;
}

function toBase64Url(bytesOrStr: string | Uint8Array): string {
    const b64 = typeof bytesOrStr === 'string'
        ? btoa(bytesOrStr)
        : btoa(String.fromCharCode(...bytesOrStr));
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s: string): string {
    const b64 = s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4);
    return atob(b64);
}

export async function hashPassword(password: string): Promise<string> {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const hash = await derivePassword(password, salt);
    return `pbkdf2-sha256$100000$${toBase64Url(salt)}$${toBase64Url(hash)}`;
}

async function derivePassword(password: string, salt: Uint8Array): Promise<Uint8Array> {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: toArrayBuffer(salt), iterations: 100000, hash: 'SHA-256' }, key, 256));
}

export async function verifyPassword(password: unknown, stored: unknown): Promise<boolean> {
    if (typeof password !== 'string' || password.length > 1024 || typeof stored !== 'string') return false;
    let actual: Uint8Array, expected: Uint8Array;
    if (/^[a-f0-9]{64}$/i.test(stored)) {
        // Upgrade legacy, unsalted hashes after a successful login.
        actual = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(password)));
        const pairs = stored.match(/../g);
        if (!pairs) return false;
        expected = Uint8Array.from(pairs, hex => parseInt(hex, 16));
    } else {
        const parts = stored.split('$');
        if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256' || parts[1] !== '100000') return false;
        try {
            const salt = Uint8Array.from(fromBase64Url(parts[2]), c => c.charCodeAt(0));
            expected = Uint8Array.from(fromBase64Url(parts[3]), c => c.charCodeAt(0));
            if (salt.length !== 16 || expected.length !== 32) return false;
            actual = await derivePassword(password, salt);
        } catch { return false; }
    }
    // Native verification avoids comparing password-derived strings directly.
    const key = await crypto.subtle.importKey('raw', toArrayBuffer(actual), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const verifier = await crypto.subtle.importKey('raw', toArrayBuffer(expected), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const signature = await crypto.subtle.sign('HMAC', key, challenge);
    return crypto.subtle.verify('HMAC', verifier, signature, challenge);
}

export async function createToken(secret: string, sessionVersion?: string): Promise<string> {
    const now = Date.now();
    const payload = { iat: now, exp: now + 86400000, v: sessionVersion };
    const p = toBase64Url(JSON.stringify(payload));
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(p));
    const s = toBase64Url(new Uint8Array(sig));
    return `${p}.${s}`;
}

export async function verifyToken(token: unknown, secret: string, sessionVersion?: string): Promise<boolean> {
    try {
        if (typeof token !== 'string' || token.length > 2048 || token.split('.').length !== 2) return false;
        const [p, s] = token.split('.');
        if (!p || !s) return false;
        const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
        const sig = Uint8Array.from(fromBase64Url(s), c => c.charCodeAt(0));
        const ok = await crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(p));
        if (!ok) return false;
        const payload: unknown = JSON.parse(fromBase64Url(p));
        if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return false;
        const record = payload as Record<string, unknown>;
        const exp = record.exp, iat = record.iat;
        return typeof exp === 'number' && typeof iat === 'number'
            && Number.isFinite(exp) && Number.isFinite(iat)
            && iat <= Date.now() && exp > Date.now()
            && exp - iat <= 86400000 && record.v === sessionVersion;
    } catch (error: unknown) {
        console.error('[SelfCloak] Token verification error:', error instanceof Error ? error.message : String(error));
        return false;
    }
}

/**
 * Validates that SECRET env var is configured.
 * Returns the secret string or throws a descriptive error.
 */
export function requireSecret(env: { SECRET?: unknown }): string {
    const secret = env.SECRET;
    if (typeof secret !== 'string' || !secret.trim() || secret.trim() === 'default-insecure-secret') {
        throw new Error('SECRET is not configured. Add a SECRET variable in the Worker settings (Variables and Secrets).');
    }
    return secret;
}


// Independent bootstrap token. Removing it after setup leaves normal sign-in intact.
export function isSetupTokenConfigured(value: unknown): value is string {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{32,128}$/.test(value);
}

export async function verifySetupToken(expected: string, provided: unknown): Promise<boolean> {
    if (!isSetupTokenConfigured(provided)) return false;
    const encoder = new TextEncoder();
    const algorithm = { name: 'HMAC', hash: 'SHA-256' };
    const challenge = encoder.encode('selfcloak:bootstrap');
    const [signer, verifier] = await Promise.all([
        crypto.subtle.importKey('raw', encoder.encode(expected), algorithm, false, ['sign']),
        crypto.subtle.importKey('raw', encoder.encode(provided), algorithm, false, ['verify']),
    ]);
    const signature = await crypto.subtle.sign('HMAC', signer, challenge);
    return crypto.subtle.verify('HMAC', verifier, signature, challenge);
}
