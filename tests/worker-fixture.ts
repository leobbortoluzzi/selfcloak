import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const TEST_SETUP_TOKEN = 'isolated_test_bootstrap_token_only';

export async function createTestWorker(options = {}) {
    const toml = await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8');
    const compatibilityDate = toml.match(/"compatibility_date"\s*:\s*"([^"]+)"/)?.[1];
    if (!compatibilityDate) throw new Error('Missing compatibility_date');
    // No persistence paths, real bindings, credentials, or external requests.
    const mf = new Miniflare(convertV4MiniflareOptions({
        modules: true,
        scriptPath: fileURLToPath(new URL('../worker-dist/_worker.js', import.meta.url)),
        compatibilityDate,
        host: '127.0.0.1',
        port: 0,
        cf: false,
        kvNamespaces: ['KV'],
        d1Databases: ['DB'],
        bindings: { SECRET: 'local-tests-only-not-a-production-secret', PROJECT_NAME: 'review', SETUP_TOKEN: TEST_SETUP_TOKEN },
        outboundService: () => { throw new Error('External network is disabled in tests'); },
        ...options,
    }));
    await mf.ready;
    return mf;
}
