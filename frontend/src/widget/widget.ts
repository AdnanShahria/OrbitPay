/**
 * ORBIT Payment Hub — Standalone Embed Widget (dist/widget.js)
 * Zero external dependencies. Injects an accessible, responsive modal / bottom-sheet iframe
 * with strict origin validation and session-first hydration.
 */

export interface OrbitPaySuccessPayload {
  orderId: string;
  externalRefId?: string;
  paymentIntentId?: string | null;
  sessionId?: string | null;
  trxId: string;
  amount: number;
  matchType?: string | null;
  status?: 'VERIFIED';
}

export interface OrbitPayPendingPayload {
  orderId: string;
  externalRefId?: string;
  paymentIntentId?: string | null;
  sessionId?: string | null;
  status: 'PENDING_VERIFICATION' | 'MANUAL_REVIEW_REQUIRED';
  trxId?: string;
  amount?: number;
  escalationReason?: string | null;
}

export interface OrbitPayConfig {
  sessionId?: string;
  sessionToken?: string;
  checkoutUrl?: string;
  merchantId?: string;
  orderId?: string;
  amount?: number;
  customerEmail?: string;
  storeName?: string;
  hostUrl?: string;
  theme?: 'light' | 'dark';
  onSuccess?: (data: OrbitPaySuccessPayload) => void;
  onPending?: (data: OrbitPayPendingPayload) => void;
  onError?: (err: unknown) => void;
  onClose?: () => void;
}

export interface OrbitPayReceiptOptions {
  storeName?: string;
  orderId: string;
  amount: number;
  currencySymbol?: string;
  method?: string;
  trxId?: string;
  senderNumber?: string;
  statusLabel?: string;
  stampText?: string;
  dateText?: string;
  onDone?: () => void;
  onClose?: () => void;
}

export interface OrbitPayInstance {
  open: (config: OrbitPayConfig) => void;
  init: (config: OrbitPayConfig) => void;
  showReceipt: (options: OrbitPayReceiptOptions) => void;
  close: () => void;
  destroy: () => void;
}

declare global {
  interface Window {
    OrbitPay: OrbitPayInstance;
  }
}

(function (window: Window) {
  if (typeof document === 'undefined') return;

  let activeOverlay: HTMLDivElement | null = null;
  let activeIframe: HTMLIFrameElement | null = null;
  let activeConfig: OrbitPayConfig | null = null;
  let activeReceiptCloseCb: (() => void) | null = null;
  let activeReceiptTimer: number | null = null;
  let activeExpectedOrigin: string | null = null;
  let activeKeyHandler: ((e: KeyboardEvent) => void) | null = null;
  let hasFiredSuccess = false;
  let messageListenerAttached = false;

  function ensureStyles() {
    if (document.getElementById('orbit-pay-widget-styles')) return;
    const style = document.createElement('style');
    style.id = 'orbit-pay-widget-styles';
    style.textContent = `
      @keyframes orbitFadeIn {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      @keyframes orbitSlideUp {
        from { transform: translateY(24px); opacity: 0.6; }
        to { transform: translateY(0); opacity: 1; }
      }
      @keyframes orbitReceiptFeed {
        0% { transform: translateY(-102%); }
        25% { transform: translateY(-76%); }
        52% { transform: translateY(-50%); }
        78% { transform: translateY(-24%); }
        100% { transform: translateY(0%); }
      }
      @keyframes orbitStampSlam {
        0% { transform: scale(2.35) rotate(-24deg); opacity: 0; }
        70% { transform: scale(0.94) rotate(-12deg); opacity: 0.94; }
        100% { transform: scale(1) rotate(-13deg); opacity: 0.92; }
      }
      @keyframes orbitLedPulse {
        0%, 100% { opacity: 1; }
        50% { opacity: 0.45; }
      }
      #orbit-pay-modal-overlay {
        position: fixed;
        inset: 0;
        z-index: 999999;
        display: flex;
        align-items: center;
        justify-content: center;
        background-color: rgba(9, 9, 11, 0.72);
        backdrop-filter: blur(6px);
        padding: 16px;
        animation: orbitFadeIn 0.2s ease-out;
      }
      #orbit-pay-modal-container {
        position: relative;
        width: 100%;
        max-width: 540px;
        height: 700px;
        max-height: 92vh;
        border-radius: 24px;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.42);
      }
      #orbit-pay-receipt-card {
        position: relative;
        width: 100%;
        max-width: 420px;
        border-radius: 24px;
        background: #091224;
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.55);
        color: #ffffff;
        overflow: hidden;
        font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif;
      }
      .orbit-receipt-paper-anim {
        animation: orbitReceiptFeed 1.55s ease-in-out forwards;
        will-change: transform;
      }
      .orbit-receipt-stamp-anim {
        animation: orbitStampSlam 0.42s cubic-bezier(0.22, 1, 0.36, 1) forwards;
      }
      .orbit-receipt-led-pulse {
        animation: orbitLedPulse 1.1s ease-in-out infinite;
      }
      @media (prefers-reduced-motion: reduce) {
        .orbit-receipt-paper-anim,
        .orbit-receipt-stamp-anim,
        .orbit-receipt-led-pulse {
          animation: none !important;
          transform: none !important;
        }
        .orbit-receipt-stamp-anim {
          transform: rotate(-13deg) !important;
          opacity: 0.92 !important;
        }
      }
      @media (max-width: 640px) {
        #orbit-pay-modal-overlay {
          align-items: flex-end;
          padding: 0;
        }
        #orbit-pay-modal-container {
          max-width: 100%;
          height: 92dvh;
          max-height: 92dvh;
          border-radius: 24px 24px 0 0;
          border-bottom: none;
          animation: orbitSlideUp 0.24s cubic-bezier(0.32, 0.72, 0, 1);
        }
        #orbit-pay-receipt-card {
          max-width: 100%;
          border-radius: 24px 24px 0 0;
          border-bottom: none;
          animation: orbitSlideUp 0.24s cubic-bezier(0.32, 0.72, 0, 1);
        }
      }
    `;
    document.head.appendChild(style);
  }

  function close() {
    if (activeReceiptTimer !== null) {
      window.clearTimeout(activeReceiptTimer);
      activeReceiptTimer = null;
    }
    if (activeKeyHandler) {
      window.removeEventListener('keydown', activeKeyHandler);
      activeKeyHandler = null;
    }
    if (activeOverlay && activeOverlay.parentNode) {
      activeOverlay.parentNode.removeChild(activeOverlay);
    }
    activeOverlay = null;
    activeIframe = null;
    activeExpectedOrigin = null;
    hasFiredSuccess = false;

    const closingConfig = activeConfig;
    const closingReceiptCb = activeReceiptCloseCb;
    activeConfig = null;
    activeReceiptCloseCb = null;
    document.body.style.overflow = '';

    if (closingConfig && closingConfig.onClose) {
      closingConfig.onClose();
    }
    if (closingReceiptCb) {
      closingReceiptCb();
    }
  }

  function destroy() {
    close();
    if (messageListenerAttached) {
      window.removeEventListener('message', handleMessage);
      messageListenerAttached = false;
    }
  }

  function handleMessage(event: MessageEvent) {
    if (!activeExpectedOrigin || event.origin !== activeExpectedOrigin) {
      return;
    }
    if (activeIframe && event.source && event.source !== activeIframe.contentWindow) {
      return;
    }
    if (!event.data || typeof event.data !== 'object') return;

    const payload = event.data as Record<string, unknown>;
    const typeName = typeof payload.type === 'string' ? payload.type : '';
    const eventName = typeof payload.event === 'string' ? payload.event : '';

    if (
      typeName === 'ORBIT_PAYMENT_VERIFIED' ||
      eventName === 'payment.verified' ||
      eventName === 'orbit_payment_verified'
    ) {
      if (hasFiredSuccess) return;
      hasFiredSuccess = true;
      if (activeConfig && activeConfig.onSuccess) {
        activeConfig.onSuccess({
          orderId: String(payload.orderId || payload.externalRefId || ''),
          externalRefId: payload.externalRefId ? String(payload.externalRefId) : undefined,
          paymentIntentId: payload.paymentIntentId ? String(payload.paymentIntentId) : null,
          sessionId: payload.sessionId ? String(payload.sessionId) : null,
          trxId: String(payload.trxId || ''),
          amount: Number(payload.amount || 0),
          matchType: payload.matchType ? String(payload.matchType) : null,
          status: 'VERIFIED',
        });
      }
    } else if (
      typeName === 'ORBIT_PAYMENT_PENDING' ||
      eventName === 'payment.pending'
    ) {
      if (activeConfig && activeConfig.onPending) {
        const statusVal =
          payload.status === 'MANUAL_REVIEW_REQUIRED'
            ? 'MANUAL_REVIEW_REQUIRED'
            : 'PENDING_VERIFICATION';
        activeConfig.onPending({
          orderId: String(payload.orderId || payload.externalRefId || ''),
          externalRefId: payload.externalRefId ? String(payload.externalRefId) : undefined,
          paymentIntentId: payload.paymentIntentId ? String(payload.paymentIntentId) : null,
          sessionId: payload.sessionId ? String(payload.sessionId) : null,
          status: statusVal,
          trxId: payload.trxId ? String(payload.trxId) : undefined,
          amount: payload.amount != null ? Number(payload.amount) : undefined,
          escalationReason: payload.escalationReason ? String(payload.escalationReason) : null,
        });
      }
    } else if (
      typeName === 'ORBIT_CHECKOUT_CLOSE' ||
      eventName === 'checkout.close' ||
      eventName === 'orbit_checkout_close'
    ) {
      close();
    } else if (
      typeName === 'ORBIT_PAYMENT_FAILED' ||
      eventName === 'payment.failed'
    ) {
      if (activeConfig && activeConfig.onError) {
        activeConfig.onError(payload.error || 'Payment failed');
      }
    }
  }

  function resolveCheckoutTarget(config: OrbitPayConfig): { url: string; origin: string } {
    const defaultHost =
      config.hostUrl ||
      (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1'
        ? window.location.origin
        : 'https://payment.orbitsaas.cloud');

    const parentOrigin = window.location.origin;

    if (config.checkoutUrl) {
      const target = new URL(config.checkoutUrl, defaultHost);
      target.searchParams.set('embedded', 'true');
      target.searchParams.set('origin', parentOrigin);
      if (config.sessionToken && !target.searchParams.has('token')) {
        target.searchParams.set('token', config.sessionToken);
      }
      if (config.theme) {
        target.searchParams.set('theme', config.theme);
      }
      return { url: target.toString(), origin: target.origin };
    }

    if (config.sessionId) {
      const base = new URL(`/checkout/${encodeURIComponent(config.sessionId)}`, defaultHost);
      base.searchParams.set('embedded', 'true');
      base.searchParams.set('origin', parentOrigin);
      if (config.sessionToken) {
        base.searchParams.set('token', config.sessionToken);
      }
      if (config.theme) {
        base.searchParams.set('theme', config.theme);
      }
      return { url: base.toString(), origin: base.origin };
    }

    if (!config.orderId || !config.amount || config.amount <= 0) {
      throw new Error('OrbitPay.open requires sessionId/checkoutUrl or { orderId, amount }.');
    }

    const legacy = new URL('/', defaultHost);
    legacy.searchParams.set('merchantId', config.merchantId || 'mer_live_fb8eb757cceb7c35');
    legacy.searchParams.set('orderId', config.orderId);
    legacy.searchParams.set('amount', String(config.amount));
    if (config.customerEmail) legacy.searchParams.set('customerEmail', config.customerEmail);
    if (config.storeName) legacy.searchParams.set('storeName', config.storeName);
    if (config.theme) legacy.searchParams.set('theme', config.theme);
    legacy.searchParams.set('embedded', 'true');
    legacy.searchParams.set('origin', parentOrigin);
    legacy.hash = 'checkout';

    return { url: legacy.toString(), origin: legacy.origin };
  }

  function open(config: OrbitPayConfig) {
    if (activeOverlay) {
      close();
    }

    ensureStyles();
    if (!messageListenerAttached) {
      window.addEventListener('message', handleMessage);
      messageListenerAttached = true;
    }

    const { url: checkoutUrl, origin: expectedOrigin } = resolveCheckoutTarget(config);
    activeConfig = config;
    activeExpectedOrigin = expectedOrigin;
    hasFiredSuccess = false;

    const isDark = config.theme === 'dark';

    const overlay = document.createElement('div');
    overlay.id = 'orbit-pay-modal-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'ORBIT Secure Checkout');

    const container = document.createElement('div');
    container.id = 'orbit-pay-modal-container';
    container.style.backgroundColor = isDark ? '#0d0d0f' : '#ffffff';
    container.style.border = isDark
      ? '1px solid rgba(255, 255, 255, 0.12)'
      : '1px solid rgba(9, 9, 11, 0.1)';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.innerHTML = '&#x2715;';
    closeBtn.setAttribute('aria-label', 'Close Payment Modal');
    closeBtn.style.position = 'absolute';
    closeBtn.style.top = '12px';
    closeBtn.style.right = '12px';
    closeBtn.style.width = '40px';
    closeBtn.style.height = '40px';
    closeBtn.style.borderRadius = '50%';
    closeBtn.style.border = 'none';
    closeBtn.style.backgroundColor = isDark
      ? 'rgba(39, 39, 45, 0.92)'
      : 'rgba(244, 244, 246, 0.95)';
    closeBtn.style.color = isDark ? '#f5f5f7' : '#52525b';
    closeBtn.style.fontSize = '16px';
    closeBtn.style.fontWeight = '600';
    closeBtn.style.cursor = 'pointer';
    closeBtn.style.display = 'flex';
    closeBtn.style.alignItems = 'center';
    closeBtn.style.justifyContent = 'center';
    closeBtn.style.zIndex = '10';
    closeBtn.style.transition = 'background-color 0.15s ease, color 0.15s ease';

    closeBtn.onmouseenter = () => {
      closeBtn.style.backgroundColor = isDark ? '#32323a' : '#e4e4e7';
      closeBtn.style.color = isDark ? '#ffffff' : '#09090b';
    };
    closeBtn.onmouseleave = () => {
      closeBtn.style.backgroundColor = isDark
        ? 'rgba(39, 39, 45, 0.92)'
        : 'rgba(244, 244, 246, 0.95)';
      closeBtn.style.color = isDark ? '#f5f5f7' : '#52525b';
    };
    closeBtn.onclick = close;

    const iframe = document.createElement('iframe');
    iframe.src = checkoutUrl;
    iframe.title = 'ORBIT Secure Checkout';
    iframe.style.width = '100%';
    iframe.style.height = '100%';
    iframe.style.border = 'none';
    iframe.style.display = 'block';
    iframe.setAttribute('allow', 'clipboard-write');

    container.appendChild(closeBtn);
    container.appendChild(iframe);
    overlay.appendChild(container);

    document.body.style.overflow = 'hidden';
    document.body.appendChild(overlay);
    activeOverlay = overlay;
    activeIframe = iframe;

    overlay.onclick = (e) => {
      if (e.target === overlay) close();
    };

    activeKeyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
      }
    };
    window.addEventListener('keydown', activeKeyHandler);
  }

  function escapeReceiptHtml(value: string): string {
    return value
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatReceiptCurrency(amount: number, symbol: string): string {
    const num = Number.isFinite(amount) ? amount : 0;
    try {
      const formatted = new Intl.NumberFormat('en-BD', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      }).format(num);
      return `${symbol}${formatted}`;
    } catch {
      return `${symbol}${num.toFixed(2)}`;
    }
  }

  function buildReceiptRow(label: string, value: string, boldValue = false): HTMLDivElement {
    const row = document.createElement('div');
    row.style.display = 'flex';
    row.style.justifyContent = 'space-between';
    row.style.alignItems = 'center';
    row.style.gap = '12px';

    const labelEl = document.createElement('span');
    labelEl.textContent = label;
    labelEl.style.color = '#64748b';
    labelEl.style.flexShrink = '0';

    const valueEl = document.createElement('span');
    valueEl.textContent = value;
    valueEl.title = value;
    valueEl.style.color = boldValue ? '#020617' : '#1e293b';
    valueEl.style.fontWeight = boldValue ? '700' : '500';
    valueEl.style.textAlign = 'right';
    valueEl.style.overflow = 'hidden';
    valueEl.style.textOverflow = 'ellipsis';
    valueEl.style.whiteSpace = 'nowrap';

    row.appendChild(labelEl);
    row.appendChild(valueEl);
    return row;
  }

  function createBarcodeSvg(seed: string): SVGSVGElement {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 220 26');
    svg.style.width = '100%';
    svg.style.maxWidth = '216px';
    svg.style.height = '24px';
    svg.style.display = 'block';

    const normalized = (seed || 'ORBITPAY').trim() || 'ORBITPAY';
    let hash = 2166136261;
    for (let i = 0; i < normalized.length; i += 1) {
      hash ^= normalized.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }

    const addBar = (x: number, width: number, opacity: number) => {
      const rect = document.createElementNS(ns, 'rect');
      rect.setAttribute('x', String(x));
      rect.setAttribute('y', '1');
      rect.setAttribute('width', String(width));
      rect.setAttribute('height', '24');
      rect.setAttribute('fill', '#111827');
      rect.setAttribute('opacity', String(opacity));
      svg.appendChild(rect);
    };

    let cursorX = 4;
    addBar(cursorX, 2, 0.95);
    cursorX += 4;
    addBar(cursorX, 1.5, 0.95);
    cursorX += 4;

    let state = hash >>> 0;
    for (let i = 0; i < 40 && cursorX < 206; i += 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const width = Number(((state % 3) + 1.2).toFixed(1));
      const gap = ((state >>> 4) % 3) + 1.6;
      const opacity = Number((0.86 + ((state >>> 8) % 14) / 100).toFixed(2));
      addBar(Number(cursorX.toFixed(1)), width, opacity);
      cursorX += width + gap;
    }

    const tailX = Math.min(210, Math.max(cursorX + 1, 206));
    addBar(tailX, 1.5, 0.95);
    addBar(tailX + 3.5, 2, 0.95);

    return svg;
  }

  function createSawtoothSvg(): SVGSVGElement {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 240 10');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.style.width = '100%';
    svg.style.height = '10px';
    svg.style.display = 'block';

    const teeth = 24;
    const step = 240 / teeth;
    const pts: string[] = ['M0,0', 'L240,0', 'L240,2'];
    for (let i = teeth; i >= 1; i -= 1) {
      const midX = ((i - 0.5) * step).toFixed(2);
      const leftX = ((i - 1) * step).toFixed(2);
      pts.push(`L${midX},9`, `L${leftX},2`);
    }
    pts.push('Z');

    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', pts.join(' '));
    path.setAttribute('fill', '#FCFCFA');
    svg.appendChild(path);
    return svg;
  }

  function showReceipt(options: OrbitPayReceiptOptions) {
    if (activeOverlay) {
      close();
    }

    ensureStyles();
    activeReceiptCloseCb = options.onClose || null;

    const currencySymbol = options.currencySymbol || '৳';
    const totalFormatted = formatReceiptCurrency(options.amount, currencySymbol);
    const resolvedStore = (options.storeName || 'AUTOMATED PAYMENT').trim() || 'AUTOMATED PAYMENT';
    const resolvedMethod = (options.method || 'ORBIT Pay').trim() || 'ORBIT Pay';
    const resolvedStatus = (options.statusLabel || 'APPROVED • VERIFIED').trim();
    const resolvedStamp = (options.stampText || 'PAID').trim().toUpperCase();
    const resolvedOrderId = (options.orderId || 'ORBIT-PAY').trim();
    const resolvedDate =
      options.dateText ||
      new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }).format(new Date());
    const shortDate = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
    })
      .format(new Date())
      .toUpperCase();

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const overlay = document.createElement('div');
    overlay.id = 'orbit-pay-modal-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'ORBIT Pay Receipt');

    const card = document.createElement('div');
    card.id = 'orbit-pay-receipt-card';

    const glow = document.createElement('div');
    glow.style.position = 'absolute';
    glow.style.inset = '0 0 auto 0';
    glow.style.height = '170px';
    glow.style.pointerEvents = 'none';
    glow.style.background =
      'radial-gradient(ellipse at top, rgba(59,130,246,0.2), transparent 68%)';
    card.appendChild(glow);

    // Header
    const header = document.createElement('div');
    header.style.position = 'relative';
    header.style.zIndex = '20';
    header.style.padding = '18px 20px 10px';
    header.style.textAlign = 'center';

    const brandLine = document.createElement('div');
    brandLine.style.display = 'inline-flex';
    brandLine.style.alignItems = 'center';
    brandLine.style.justifyContent = 'center';
    brandLine.style.gap = '8px';

    const led = document.createElement('span');
    led.style.width = '8px';
    led.style.height = '8px';
    led.style.borderRadius = '50%';
    led.style.backgroundColor = '#34d399';
    led.style.boxShadow = '0 0 8px rgba(52,211,153,0.85)';
    if (!prefersReducedMotion) {
      led.className = 'orbit-receipt-led-pulse';
    }

    const brandText = document.createElement('span');
    brandText.textContent = 'ORBIT PAY';
    brandText.style.fontSize = '11px';
    brandText.style.fontWeight = '600';
    brandText.style.letterSpacing = '0.24em';
    brandText.style.color = '#cbd5e1';

    brandLine.appendChild(led);
    brandLine.appendChild(brandText);

    const title = document.createElement('div');
    title.textContent = 'Your receipt';
    title.style.fontSize = '18px';
    title.style.fontWeight = '600';
    title.style.marginTop = '3px';
    title.style.color = '#ffffff';

    const subtitle = document.createElement('div');
    subtitle.textContent = prefersReducedMotion
      ? `${totalFormatted} • ${resolvedMethod}`
      : 'Printing receipt...';
    subtitle.style.fontSize = '12px';
    subtitle.style.fontWeight = '500';
    subtitle.style.marginTop = '2px';
    subtitle.style.color = prefersReducedMotion ? '#6ee7b7' : '#cbd5e1';

    header.appendChild(brandLine);
    header.appendChild(title);
    header.appendChild(subtitle);
    card.appendChild(header);

    // Recessed slot
    const slotWrap = document.createElement('div');
    slotWrap.style.width = '90%';
    slotWrap.style.maxWidth = '332px';
    slotWrap.style.margin = '0 auto';
    slotWrap.style.position = 'relative';
    slotWrap.style.zIndex = '20';

    const slotBezel = document.createElement('div');
    slotBezel.style.height = '16px';
    slotBezel.style.borderRadius = '9999px';
    slotBezel.style.background = 'linear-gradient(to bottom, #1e293b, #020617)';
    slotBezel.style.padding = '3px';
    slotBezel.style.border = '1px solid rgba(255,255,255,0.15)';
    slotBezel.style.boxShadow = '0 3px 10px rgba(0,0,0,0.65)';

    const slotMouth = document.createElement('div');
    slotMouth.style.height = '100%';
    slotMouth.style.width = '100%';
    slotMouth.style.borderRadius = '9999px';
    slotMouth.style.backgroundColor = '#03060C';
    slotMouth.style.boxShadow = 'inset 0 3px 6px rgba(0,0,0,0.95)';

    slotBezel.appendChild(slotMouth);
    slotWrap.appendChild(slotBezel);
    card.appendChild(slotWrap);

    // Clipped paper feed container
    const clipWrap = document.createElement('div');
    clipWrap.style.width = '84%';
    clipWrap.style.maxWidth = '308px';
    clipWrap.style.margin = '-8px auto 0';
    clipWrap.style.position = 'relative';
    clipWrap.style.zIndex = '10';
    clipWrap.style.overflow = 'hidden';
    clipWrap.style.paddingBottom = '12px';

    const topShadow = document.createElement('div');
    topShadow.style.position = 'absolute';
    topShadow.style.inset = '0 0 auto 0';
    topShadow.style.height = '16px';
    topShadow.style.pointerEvents = 'none';
    topShadow.style.zIndex = '20';
    topShadow.style.background =
      'linear-gradient(to bottom, rgba(0,0,0,0.45), rgba(0,0,0,0.15), transparent)';
    clipWrap.appendChild(topShadow);

    const paperFeed = document.createElement('div');
    paperFeed.className = 'orbit-receipt-paper-anim';

    const paper = document.createElement('div');
    paper.style.position = 'relative';
    paper.style.backgroundColor = '#FCFCFA';
    paper.style.color = '#111827';
    paper.style.padding = '18px 16px 12px';
    paper.style.boxShadow = '0 14px 28px rgba(0,0,0,0.45)';
    paper.style.fontFamily =
      'ui-monospace, "JetBrains Mono", "SFMono-Regular", Menlo, monospace';

    const paperBrand = document.createElement('div');
    paperBrand.textContent = 'ORBIT PAY';
    paperBrand.style.textAlign = 'center';
    paperBrand.style.fontSize = '14px';
    paperBrand.style.fontWeight = '700';
    paperBrand.style.letterSpacing = '0.2em';
    paperBrand.style.color = '#0f172a';

    const paperStore = document.createElement('div');
    paperStore.textContent = resolvedStore.toUpperCase();
    paperStore.style.textAlign = 'center';
    paperStore.style.fontSize = '9.5px';
    paperStore.style.letterSpacing = '0.14em';
    paperStore.style.color = '#64748b';
    paperStore.style.marginTop = '2px';
    paperStore.style.overflow = 'hidden';
    paperStore.style.textOverflow = 'ellipsis';
    paperStore.style.whiteSpace = 'nowrap';

    const dash1 = document.createElement('div');
    dash1.style.borderTop = '1px dashed #cbd5e1';
    dash1.style.margin = '8px 0';

    const rowsWrap = document.createElement('div');
    rowsWrap.style.display = 'flex';
    rowsWrap.style.flexDirection = 'column';
    rowsWrap.style.gap = '4px';
    rowsWrap.style.fontSize = '10.5px';
    rowsWrap.appendChild(buildReceiptRow('RECEIPT', resolvedOrderId, true));
    rowsWrap.appendChild(buildReceiptRow('DATE', resolvedDate));
    rowsWrap.appendChild(buildReceiptRow('METHOD', resolvedMethod, true));
    if (options.trxId) {
      rowsWrap.appendChild(buildReceiptRow('TRX ID', options.trxId, true));
    }
    if (options.senderNumber) {
      rowsWrap.appendChild(buildReceiptRow('SENDER', options.senderNumber));
    }

    const dash2 = document.createElement('div');
    dash2.style.borderTop = '1px dashed #cbd5e1';
    dash2.style.margin = '8px 0';

    const totalRow = document.createElement('div');
    totalRow.style.display = 'flex';
    totalRow.style.justifyContent = 'space-between';
    totalRow.style.alignItems = 'baseline';

    const totalLabel = document.createElement('span');
    totalLabel.textContent = 'TOTAL';
    totalLabel.style.fontSize = '11.5px';
    totalLabel.style.fontWeight = '700';
    totalLabel.style.letterSpacing = '0.08em';
    totalLabel.style.color = '#334155';

    const totalVal = document.createElement('span');
    totalVal.textContent = totalFormatted;
    totalVal.style.fontSize = '18px';
    totalVal.style.fontWeight = '700';
    totalVal.style.color = '#020617';

    totalRow.appendChild(totalLabel);
    totalRow.appendChild(totalVal);

    const statusRow = document.createElement('div');
    statusRow.style.display = 'flex';
    statusRow.style.justifyContent = 'space-between';
    statusRow.style.fontSize = '10px';
    statusRow.style.marginTop = '6px';

    const statusLbl = document.createElement('span');
    statusLbl.textContent = 'STATUS';
    statusLbl.style.color = '#64748b';

    const statusVal = document.createElement('span');
    statusVal.textContent = resolvedStatus;
    statusVal.style.fontWeight = '700';
    statusVal.style.color = '#047857';
    statusVal.style.letterSpacing = '0.05em';

    statusRow.appendChild(statusLbl);
    statusRow.appendChild(statusVal);

    const barcodeBox = document.createElement('div');
    barcodeBox.style.marginTop = '10px';
    barcodeBox.style.paddingTop = '8px';
    barcodeBox.style.borderTop = '1px dashed #e2e8f0';
    barcodeBox.style.display = 'flex';
    barcodeBox.style.flexDirection = 'column';
    barcodeBox.style.alignItems = 'center';
    barcodeBox.appendChild(createBarcodeSvg(options.trxId || resolvedOrderId));

    const thankYou = document.createElement('div');
    thankYou.textContent = 'Thank you for paying with ORBIT Pay';
    thankYou.style.fontSize = '9px';
    thankYou.style.color = '#64748b';
    thankYou.style.marginTop = '4px';
    thankYou.style.textAlign = 'center';
    barcodeBox.appendChild(thankYou);

    // Stamp element
    const stamp = document.createElement('div');
    stamp.style.position = 'absolute';
    stamp.style.bottom = '48px';
    stamp.style.left = '14px';
    stamp.style.width = '62px';
    stamp.style.height = '62px';
    stamp.style.borderRadius = '50%';
    stamp.style.border = '2px solid rgba(37,99,235,0.85)';
    stamp.style.padding = '3px';
    stamp.style.backgroundColor = 'rgba(255,255,255,0.6)';
    stamp.style.pointerEvents = 'none';
    stamp.style.display = prefersReducedMotion ? 'block' : 'none';
    stamp.style.zIndex = '30';
    if (prefersReducedMotion) {
      stamp.style.transform = 'rotate(-13deg)';
      stamp.style.opacity = '0.92';
    }

    const stampInner = document.createElement('div');
    stampInner.style.width = '100%';
    stampInner.style.height = '100%';
    stampInner.style.borderRadius = '50%';
    stampInner.style.border = '1px dashed rgba(37,99,235,0.75)';
    stampInner.style.display = 'flex';
    stampInner.style.flexDirection = 'column';
    stampInner.style.alignItems = 'center';
    stampInner.style.justifyContent = 'center';
    stampInner.style.color = '#2563EB';
    stampInner.style.fontFamily =
      '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", Roboto, sans-serif';

    const stampTop = document.createElement('span');
    stampTop.textContent = 'ORBIT PAY';
    stampTop.style.fontSize = '6px';
    stampTop.style.fontWeight = '700';
    stampTop.style.letterSpacing = '0.14em';

    const stampMid = document.createElement('span');
    stampMid.textContent = resolvedStamp;
    stampMid.style.fontSize = '12px';
    stampMid.style.fontWeight = '800';
    stampMid.style.letterSpacing = '0.12em';
    stampMid.style.margin = '2px 0';
    stampMid.style.lineHeight = '1';

    const stampBot = document.createElement('span');
    stampBot.textContent = shortDate;
    stampBot.style.fontSize = '6px';
    stampBot.style.fontWeight = '600';

    stampInner.appendChild(stampTop);
    stampInner.appendChild(stampMid);
    stampInner.appendChild(stampBot);
    stamp.appendChild(stampInner);

    paper.appendChild(paperBrand);
    paper.appendChild(paperStore);
    paper.appendChild(dash1);
    paper.appendChild(rowsWrap);
    paper.appendChild(dash2);
    paper.appendChild(totalRow);
    paper.appendChild(statusRow);
    paper.appendChild(barcodeBox);
    paper.appendChild(stamp);

    paperFeed.appendChild(paper);
    paperFeed.appendChild(createSawtoothSvg());
    clipWrap.appendChild(paperFeed);
    card.appendChild(clipWrap);

    const scheduleStamp = () => {
      if (prefersReducedMotion) return;
      if (activeReceiptTimer !== null) window.clearTimeout(activeReceiptTimer);
      stamp.style.display = 'none';
      stamp.classList.remove('orbit-receipt-stamp-anim');
      led.className = 'orbit-receipt-led-pulse';
      subtitle.textContent = 'Printing receipt...';
      subtitle.style.color = '#cbd5e1';

      activeReceiptTimer = window.setTimeout(() => {
        activeReceiptTimer = null;
        stamp.style.display = 'block';
        stamp.classList.add('orbit-receipt-stamp-anim');
        led.className = '';
        subtitle.textContent = `${totalFormatted} • ${resolvedMethod}`;
        subtitle.style.color = '#6ee7b7';
      }, 1550);
    };

    // Footer buttons
    const footer = document.createElement('div');
    footer.style.padding = '2px 16px 16px';
    footer.style.display = 'flex';
    footer.style.alignItems = 'center';
    footer.style.gap = '8px';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.textContent = 'Save Receipt';
    saveBtn.style.flex = '1';
    saveBtn.style.minHeight = '40px';
    saveBtn.style.padding = '0 14px';
    saveBtn.style.borderRadius = '9999px';
    saveBtn.style.border = '1px solid rgba(255,255,255,0.16)';
    saveBtn.style.backgroundColor = 'rgba(255,255,255,0.1)';
    saveBtn.style.color = '#f8fafc';
    saveBtn.style.fontSize = '12.5px';
    saveBtn.style.fontWeight = '500';
    saveBtn.style.cursor = 'pointer';
    saveBtn.onclick = () => {
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>ORBIT PAY Receipt</title><style>body{font-family:ui-monospace,monospace;background:#f8fafc;color:#0f172a;padding:24px}.sheet{max-width:360px;margin:0 auto;background:#fff;padding:24px;border:1px solid #e2e8f0;border-radius:8px}.brand{text-align:center;font-weight:800;letter-spacing:.2em}.sub{text-align:center;font-size:11px;color:#64748b;margin-top:4px}.dash{border-top:1px dashed #cbd5e1;margin:12px 0}.row{display:flex;justify-content:space-between;font-size:12px;padding:3px 0}.total{display:flex;justify-content:space-between;font-size:18px;font-weight:800;margin-top:6px}</style></head><body><div class="sheet"><div class="brand">ORBIT PAY</div><div class="sub">${escapeReceiptHtml(resolvedStore)}</div><div class="dash"></div><div class="row"><span>RECEIPT</span><span>${escapeReceiptHtml(resolvedOrderId)}</span></div><div class="row"><span>DATE</span><span>${escapeReceiptHtml(resolvedDate)}</span></div><div class="row"><span>METHOD</span><span>${escapeReceiptHtml(resolvedMethod)}</span></div>${options.trxId ? `<div class="row"><span>TRX ID</span><span>${escapeReceiptHtml(options.trxId)}</span></div>` : ''}<div class="dash"></div><div class="total"><span>TOTAL</span><span>${escapeReceiptHtml(totalFormatted)}</span></div><div class="row"><span>STATUS</span><span>${escapeReceiptHtml(resolvedStatus)}</span></div></div></body></html>`;
      const popup = window.open('', '_blank', 'width=640,height=780');
      if (popup && popup.document) {
        popup.document.open();
        popup.document.write(html);
        popup.document.close();
        popup.focus();
        window.setTimeout(() => {
          try {
            popup.print();
          } catch {
            // ignore
          }
        }, 150);
      }
    };

    const replayBtn = document.createElement('button');
    replayBtn.type = 'button';
    replayBtn.textContent = '↻';
    replayBtn.setAttribute('aria-label', 'Replay receipt animation');
    replayBtn.title = 'Replay print animation';
    replayBtn.style.width = '40px';
    replayBtn.style.height = '40px';
    replayBtn.style.flexShrink = '0';
    replayBtn.style.borderRadius = '9999px';
    replayBtn.style.border = '1px solid rgba(255,255,255,0.14)';
    replayBtn.style.backgroundColor = 'rgba(255,255,255,0.08)';
    replayBtn.style.color = '#cbd5e1';
    replayBtn.style.fontSize = '16px';
    replayBtn.style.cursor = 'pointer';
    replayBtn.onclick = () => {
      if (prefersReducedMotion) return;
      paperFeed.classList.remove('orbit-receipt-paper-anim');
      void paperFeed.offsetWidth;
      paperFeed.classList.add('orbit-receipt-paper-anim');
      scheduleStamp();
    };

    const doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.textContent = 'Done';
    doneBtn.style.flex = '1';
    doneBtn.style.minHeight = '40px';
    doneBtn.style.padding = '0 18px';
    doneBtn.style.borderRadius = '9999px';
    doneBtn.style.border = 'none';
    doneBtn.style.backgroundColor = '#ffffff';
    doneBtn.style.color = '#020617';
    doneBtn.style.fontSize = '13px';
    doneBtn.style.fontWeight = '600';
    doneBtn.style.cursor = 'pointer';
    doneBtn.onclick = () => {
      close();
      options.onDone?.();
    };

    footer.appendChild(saveBtn);
    footer.appendChild(replayBtn);
    footer.appendChild(doneBtn);
    card.appendChild(footer);

    overlay.appendChild(card);
    document.body.style.overflow = 'hidden';
    document.body.appendChild(overlay);
    activeOverlay = overlay;

    overlay.onclick = (e) => {
      if (e.target === overlay) {
        close();
      }
    };

    activeKeyHandler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
      }
    };
    window.addEventListener('keydown', activeKeyHandler);

    scheduleStamp();
  }

  messageListenerAttached = true;
  window.addEventListener('message', handleMessage);

  const OrbitPay: OrbitPayInstance = {
    open,
    init: open,
    showReceipt,
    close,
    destroy,
  };

  window.OrbitPay = OrbitPay;
})(typeof window !== 'undefined' ? window : ({} as Window));

export default typeof window !== 'undefined' ? window.OrbitPay : undefined;
