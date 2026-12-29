import type { Env } from '../shared/types';

interface PushRequestPayload {
  event?: string;
  title?: string;
  body?: string;
  data?: Record<string, unknown>;
  target?: 'android' | 'web' | 'all';
}

interface RealtimeRequestPayload {
  event?: string;
  data?: unknown;
  timestamp?: string;
}

interface CheckoutSocketAttachment {
  clientType: 'checkout';
  orderId?: string;
  paymentIntentId?: string;
}

interface AndroidSocketAttachment {
  clientType: 'android';
  deviceId: string;
}

const CHECKOUT_RELEVANT_EVENTS = new Set([
  'PAYMENT_VERIFIED',
  'QUEUE_UPDATED',
  'ORDER_UPDATED',
]);

/**
 * Self-hosted Cloudflare Durable Object WebSocket hub (1 instance per merchantId).
 * Uses the WebSocket Hibernation API + ping/pong auto-response so idle connections
 * consume zero duration charges on the Cloudflare Workers Free Plan.
 */
export class MerchantPushHub implements DurableObject {
  constructor(
    private readonly state: DurableObjectState,
    _env: Env
  ) {
    this.state.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === 'GET' && url.pathname === '/connect') {
      if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') {
        return Response.json(
          { success: false, error: 'WebSocket upgrade required' },
          { status: 426 }
        );
      }

      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      const rawClientType = url.searchParams.get('clientType')?.trim().toLowerCase();
      const clientType =
        rawClientType === 'web'
          ? 'web'
          : rawClientType === 'checkout'
            ? 'checkout'
            : 'android';

      const deviceId =
        clientType === 'android' ? url.searchParams.get('deviceId')?.trim() || '' : '';
      const impSessionId = url.searchParams.get('imp')?.trim() || '';
      const adminSessionId = url.searchParams.get('adminSid')?.trim() || '';
      const tags = [clientType];
      if (deviceId) tags.push(`device:${deviceId}`);
      if (impSessionId) tags.push(`imp:${impSessionId}`);
      if (adminSessionId) tags.push(`admin_sid:${adminSessionId}`);

      this.state.acceptWebSocket(server, tags);
      if (clientType === 'android' && deviceId) {
        const attachment: AndroidSocketAttachment = {
          clientType: 'android',
          deviceId,
        };
        server.serializeAttachment(attachment);
      } else if (clientType === 'checkout') {
        const attachment: CheckoutSocketAttachment = {
          clientType: 'checkout',
          orderId: url.searchParams.get('orderId')?.trim() || undefined,
          paymentIntentId: url.searchParams.get('paymentIntentId')?.trim() || undefined,
        };
        server.serializeAttachment(attachment);
      }

      server.send(
        JSON.stringify({
          type: 'connected',
          serverTime: Date.now(),
          transport: 'cloudflare_do_ws',
          clientType,
        })
      );

      const snapshotParam = url.searchParams.get('snapshot');
      if (clientType === 'checkout' && snapshotParam) {
        try {
          const parsedSnapshot = JSON.parse(snapshotParam);
          server.send(
            JSON.stringify({
              type: 'realtime',
              event: 'CHECKOUT_SNAPSHOT',
              data: parsedSnapshot,
              timestamp: new Date().toISOString(),
            })
          );
        } catch {
          // Ignore malformed snapshot query param
        }
      }

      return new Response(null, { status: 101, webSocket: client });
    }

    if (request.method === 'POST' && url.pathname === '/push') {
      let payload: PushRequestPayload;
      try {
        payload = (await request.json()) as PushRequestPayload;
      } catch {
        return Response.json({ ok: false, error: 'Invalid JSON payload' }, { status: 400 });
      }

      const stringifiedDataRecord: Record<string, string> = {};
      if (payload.data && typeof payload.data === 'object') {
        for (const [key, value] of Object.entries(payload.data)) {
          if (value !== undefined && value !== null) {
            stringifiedDataRecord[key] = typeof value === 'string' ? value : String(value);
          }
        }
      }

      const frame = JSON.stringify({
        type: 'push',
        id: crypto.randomUUID(),
        event: payload.event || 'notification',
        title: payload.title || 'ORBIT Payment Hub',
        body: payload.body || '',
        data: stringifiedDataRecord,
        timestamp: Date.now(),
      });

      const target = payload.target ?? 'android';
      const targetSockets =
        target === 'all'
          ? this.state.getWebSockets()
          : target === 'web'
            ? this.state.getWebSockets('web')
            : this.state.getWebSockets('android');

      let delivered = 0;
      for (const ws of targetSockets) {
        try {
          ws.send(frame);
          delivered++;
        } catch {
          try {
            ws.close(1011, 'Failed to deliver push frame');
          } catch {
            // Socket already closed
          }
        }
      }

      return Response.json({
        ok: true,
        delivered,
        activeSockets: targetSockets.length,
      });
    }

    if (request.method === 'POST' && url.pathname === '/realtime') {
      let payload: RealtimeRequestPayload;
      try {
        payload = (await request.json()) as RealtimeRequestPayload;
      } catch {
        return Response.json({ success: false, error: 'Invalid JSON payload' }, { status: 400 });
      }

      const eventName = typeof payload.event === 'string' ? payload.event.trim() : '';
      if (!eventName) {
        return Response.json(
          { success: false, error: 'Field "event" must be a non-empty string' },
          { status: 400 }
        );
      }

      const frame = JSON.stringify({
        type: 'realtime',
        event: eventName,
        data: payload.data ?? {},
        timestamp: payload.timestamp || new Date().toISOString(),
      });

      const sockets = this.state.getWebSockets('web');
      let delivered = 0;
      for (const ws of sockets) {
        if (ws.readyState !== WebSocket.OPEN) continue;
        try {
          ws.send(frame);
          delivered++;
        } catch {
          try {
            ws.close(1011, 'Failed to deliver realtime frame');
          } catch {
            // Socket already closed
          }
        }
      }

      let checkoutDelivered = 0;
      if (CHECKOUT_RELEVANT_EVENTS.has(eventName) && payload.data && typeof payload.data === 'object') {
        const eventData = payload.data as Record<string, unknown>;
        const targetOrderId =
          typeof eventData.orderId === 'string'
            ? eventData.orderId.trim()
            : typeof eventData.externalRefId === 'string'
              ? eventData.externalRefId.trim()
              : typeof eventData.externalOrderId === 'string'
                ? eventData.externalOrderId.trim()
                : '';
        const targetIntentId =
          typeof eventData.paymentIntentId === 'string' ? eventData.paymentIntentId.trim() : '';

        if (targetOrderId || targetIntentId) {
          const checkoutSockets = this.state.getWebSockets('checkout');
          for (const ws of checkoutSockets) {
            if (ws.readyState !== WebSocket.OPEN) continue;
            const att = ws.deserializeAttachment() as CheckoutSocketAttachment | null;
            if (!att) continue;
            const matchesOrder = Boolean(targetOrderId && att.orderId && att.orderId === targetOrderId);
            const matchesIntent = Boolean(
              targetIntentId && att.paymentIntentId && att.paymentIntentId === targetIntentId
            );
            if (!matchesOrder && !matchesIntent) continue;
            try {
              ws.send(frame);
              checkoutDelivered++;
            } catch {
              try {
                ws.close(1011, 'Failed to deliver checkout realtime frame');
              } catch {
                // Socket already closed
              }
            }
          }
        }
      }

      return Response.json({
        success: true,
        delivered,
        checkoutDelivered,
        activeWebSockets: sockets.length,
      });
    }

    if (request.method === 'POST' && url.pathname === '/close-session') {
      let body: {
        impersonationSessionId?: string;
        parentAdminSessionId?: string;
        code?: number;
        reason?: string;
      } = {};
      try {
        body = (await request.json()) as typeof body;
      } catch {
        return Response.json({ ok: false, error: 'Invalid JSON payload' }, { status: 400 });
      }

      const closeCode =
        typeof body.code === 'number' && body.code >= 4000 && body.code <= 4999
          ? body.code
          : 4001;
      const closeReason = body.reason?.trim() || 'Session revoked';

      const targetTags: string[] = [];
      if (body.impersonationSessionId?.trim()) {
        targetTags.push(`imp:${body.impersonationSessionId.trim()}`);
      }
      if (body.parentAdminSessionId?.trim()) {
        targetTags.push(`admin_sid:${body.parentAdminSessionId.trim()}`);
      }

      if (targetTags.length === 0) {
        return Response.json({ ok: true, closed: 0 });
      }

      const closedSet = new Set<WebSocket>();
      let closed = 0;
      for (const tag of targetTags) {
        for (const ws of this.state.getWebSockets(tag)) {
          if (closedSet.has(ws)) continue;
          closedSet.add(ws);
          try {
            ws.close(closeCode, closeReason);
            closed++;
          } catch {
            // Already closed
          }
        }
      }

      return Response.json({ ok: true, closed });
    }

    if (request.method === 'GET' && url.pathname === '/status') {
      const all = this.state.getWebSockets();
      const android = this.state.getWebSockets('android');
      const web = this.state.getWebSockets('web');
      const onlineDeviceIdSet = new Set<string>();
      for (const ws of android) {
        try {
          const att = ws.deserializeAttachment() as Partial<AndroidSocketAttachment> | null;
          if (att?.clientType === 'android' && att.deviceId) {
            onlineDeviceIdSet.add(att.deviceId);
            continue;
          }
        } catch {
          // Fallback to tags lookup below
        }
        try {
          for (const tag of this.state.getTags(ws)) {
            if (tag.startsWith('device:') && tag.length > 7) {
              onlineDeviceIdSet.add(tag.slice(7));
            }
          }
        } catch {
          // Ignore tag lookup failures
        }
      }
      return Response.json({
        activeSockets: all.length,
        androidSockets: android.length,
        webSockets: web.length,
        onlineDeviceIds: Array.from(onlineDeviceIdSet),
        transport: 'cloudflare_do_ws',
      });
    }

    return Response.json({ ok: false, error: 'Not found' }, { status: 404 });
  }

  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    if (typeof message !== 'string') return;
    if (message === 'ping') {
      try {
        ws.send('pong');
      } catch {
        // Ignore closed socket
      }
    }
  }

  webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean): void {
    try {
      if (ws.readyState === WebSocket.OPEN) {
        const closeCode = code >= 1000 && code <= 4999 && code !== 1005 && code !== 1006 ? code : 1000;
        ws.close(closeCode, reason || 'Closed');
      }
    } catch {
      // Ignore already-closed socket
    }
  }

  webSocketError(ws: WebSocket, _error: unknown): void {
    try {
      ws.close(1011, 'WebSocket error');
    } catch {
      // Ignore already-closed socket
    }
  }
}
