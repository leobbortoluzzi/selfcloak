// SELFCLOAK v3.0 — MAIN ENTRY POINT

import { requireSecret } from './crypto.ts';
import { handleAdminAPI } from './admin-api.ts';
import { panel } from './panel.ts';
import { HttpError } from './validation.ts';
import { json } from './auth.ts';
import type { WorkerEnv } from './env.ts';
import { runRetention } from './maintenance.ts';
import { RETENTION_CRON } from './maintenance-contract.ts';

function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

// ADMIN ROUTER

async function handleAdmin(request: Request, env: WorkerEnv, url: URL): Promise<Response> {
    if (url.pathname.startsWith('/admin/api/')) {
        if (!env.DB) throw new HttpError(503, 'D1 database is not bound as DB. Check Worker bindings.', 'D1_NOT_BOUND');
        return handleAdminAPI(request, env, url.pathname);
    }
    return new Response(panel, {
        headers: { 'Content-Type': 'text/html;charset=UTF-8' },
    });
}

// MAIN ENTRY

const worker: ExportedHandler<WorkerEnv> = {
    async scheduled(controller, env) {
        if (controller.cron === RETENTION_CRON) await runRetention(env, controller.scheduledTime);
    },
    async fetch(request: Request, env: WorkerEnv): Promise<Response> {
        const url = new URL(request.url);
        if (url.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
            url.protocol = 'https:';
            return Response.redirect(url.toString(), 308);
        }
        const admin = url.pathname === '/admin' || url.pathname.startsWith('/admin/');
        let response: Response;
        try {
            // Keep the panel accessible so configuration errors can be shown there.
            if (url.pathname.startsWith('/admin/api/')) {
                try { requireSecret(env); }
                catch (error) { throw new HttpError(500, getErrorMessage(error), 'SECRET_NOT_CONFIGURED'); }
            }
            if (request.method === 'HEAD' && url.pathname.startsWith('/admin/api/')) {
                response = new Response(null, { status: 405, headers: { Allow: 'GET, POST, DELETE' } });
            } else if (admin) {
                response = await handleAdmin(request, env, url);
            } else if (url.pathname === '/' && (request.method === 'GET' || request.method === 'HEAD')) {
                response = new Response(null, { status: 302, headers: { Location: '/admin' } });
            } else {
                response = new Response('Not found.', { status: 404 });
            }
        } catch (error) {
            console.error('[SelfCloak] Request failed:', getErrorMessage(error));
            const status = error instanceof HttpError ? error.status : 503;
            const message = error instanceof HttpError ? error.message : 'Service temporarily unavailable. Please try again.';
            response = url.pathname.startsWith('/admin/api/')
                ? json({ error: message, code: error instanceof HttpError ? error.code : undefined }, status)
                : new Response(message, { status, headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
        }
        // Responses depend on visitor rules/authentication; never share them through caches.
        const headers = new Headers(response.headers);
        headers.set('Cache-Control', 'no-store');
        headers.set('X-Content-Type-Options', 'nosniff');
        if (admin) {
            headers.set('X-Frame-Options', 'DENY');
            headers.set('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
            headers.set('Referrer-Policy', 'same-origin');
        }
        if (request.method === 'HEAD') await response.body?.cancel();
        return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, statusText: response.statusText, headers });
    },
};

export default worker;
