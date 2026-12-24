import app from './index';
import { getDb } from './db/client';
import { runCronScope } from './cron/scheduler';
import type { Env } from './shared/types';

/**
 * Unified Cloudflare Worker Entrypoint (Frontend Static Assets + Hono API + Consolidated Cron)
 */
const worker: ExportedHandler<Env> = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;

    // Static asset fast-path: bypass Hono, CORS, and Drizzle middleware completely
    if (
      env.ASSETS &&
      (pathname.startsWith('/assets/') ||
        pathname.startsWith('/avatars/') ||
        pathname === '/widget.js' ||
        pathname.startsWith('/favicon.') ||
        pathname.startsWith('/manifest.') ||
        pathname === '/robots.txt')
    ) {
      return env.ASSETS.fetch(request);
    }

    if (pathname.startsWith('/api/') || pathname === '/health') {
      return app.fetch(request, env, ctx);
    }

    if (env.ASSETS) {
      let assetRes = await env.ASSETS.fetch(request);
      const isAssetLikePath =
        pathname.startsWith('/assets/') ||
        pathname.startsWith('/avatars/') ||
        /\.[a-z0-9]{1,8}$/i.test(pathname);
      if (
        assetRes.status === 404 &&
        !isAssetLikePath &&
        (request.method === 'GET' || request.method === 'HEAD')
      ) {
        const spaUrl = new URL('/index.html', request.url);
        assetRes = await env.ASSETS.fetch(
          new Request(spaUrl.toString(), { method: request.method, headers: request.headers })
        );
      }
      const contentType = assetRes.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        const headers = new Headers(assetRes.headers);
        headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        headers.set('Pragma', 'no-cache');
        return new Response(assetRes.body, {
          status: assetRes.status,
          statusText: assetRes.statusText,
          headers,
        });
      }
      return assetRes;
    }

    return app.fetch(request, env, ctx);
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    if (!env.DB) return;

    const db = getDb(env.DB);
    const scheduledAt = new Date(controller.scheduledTime || Date.now());

    ctx.waitUntil(runCronScope(db, env, scheduledAt, 'all'));
  },
};

export { MerchantPushHub } from './durable/merchant-push-hub';
export default worker;
