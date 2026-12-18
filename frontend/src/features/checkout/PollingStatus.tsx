import { useState, useEffect, useRef } from 'react';
import { Button } from '@/components/base/buttons/button';
import { Chip } from '@/components/base/badges/chip';
import { Spinner } from '@/components/base/spinner/spinner';
import { toast } from '@/components/base/toast/toast';
import { formatBDT, formatDate, MfsProvider, MFS_METADATA } from '@/shared/utils/format';
import type { CheckoutPollStatus } from './useCheckout';
import { OrbitReceiptPrinter } from './OrbitReceiptPrinter';
import {
  RiArrowRightUpLine,
  RiEditLine,
  RiErrorWarningLine,
  RiAdminLine,
} from '@remixicon/react';

export interface PollingStatusProps {
  orderId: string;
  expectedAmount: number;
  provider: MfsProvider;
  trxId: string;
  senderNumber: string;
  merchantId: string;
  wsToken?: string | null;
  deviceOnline?: boolean;
  customerEmail?: string | null;
  storeName?: string;
  baseAmount?: number;
  offsetCents?: number;
  initialVerified?: boolean;
  initialMatchType?: string | null;
  initialStatus?: CheckoutPollStatus;
  initialEscalationReason?: string | null;
  receiptUrl?: string | null;
  returnUrl?: string | null;
  cancelUrl?: string | null;
  graceExpiresAt?: string | null;
  submitAttempts?: number;
  maxSubmitAttempts?: number;
  onEditSubmission?: () => void;
  onStatusChange?: (next: {
    status: CheckoutPollStatus;
    escalationReason?: string | null;
    trxId?: string;
    amount?: number;
  }) => void;
  onVerified: (trxId: string, amount: number, matchType?: string | null) => void;
  onReceiptReady?: () => void;
  onClose?: () => void;
}

interface CheckoutStatusResponse {
  status: string;
  paymentIntentId?: string;
  trxId?: string;
  amount?: number;
  baseAmount?: number;
  uniqueAmount?: number;
  matchType?: string | null;
  escalationReason?: string | null;
  receiptUrl?: string | null;
  customerEmail?: string | null;
  verifiedAt?: string | number | null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatEscalationLabel(reason?: string | null): string {
  switch (reason) {
    case 'DEVICE_OFFLINE_IMMEDIATE':
      return 'Submitted for quick store confirmation.';
    case 'PURE_MANUAL_MODE':
      return 'Submitted for store confirmation.';
    case 'GRACE_PERIOD_EXCEEDED':
      return 'Waiting for store confirmation.';
    case 'TRUST_FLAG_ANOMALY':
      return 'Could not verify SMS origin automatically — queued for review.';
    case 'UNDERPAID_AMOUNT':
      return 'Payment amount appears lower than order total — queued for review.';
    case 'OVERPAID_AMOUNT_MISMATCH':
      return 'Payment amount differs from order total — queued for review.';
    case 'SENDER_MISMATCH':
      return 'Mobile number does not match SMS sender — queued for review.';
    case 'STALE_SMS_TIMESTAMP':
      return 'Queued for store confirmation.';
    default:
      return 'Submitted for store confirmation.';
  }
}

function buildPrintableInvoiceHtml(params: {
  invoiceNumber: string;
  orderId: string;
  storeName: string;
  trxId: string;
  providerName: string;
  senderNumber: string;
  confirmedAtText: string;
  totalPaid: number;
  baseAmount?: number;
}): string {
  const {
    invoiceNumber,
    orderId,
    storeName,
    trxId,
    providerName,
    senderNumber,
    confirmedAtText,
    totalPaid,
    baseAmount,
  } = params;

  const hasOffset =
    typeof baseAmount === 'number' &&
    baseAmount > 0 &&
    Math.abs(totalPaid - baseAmount) >= 0.005;
  const offsetDiff = hasOffset ? Math.abs(totalPaid - (baseAmount || 0)) : 0;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ORBIT PAY Receipt — ${escapeHtml(invoiceNumber)}</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: ui-monospace, "JetBrains Mono", "SFMono-Regular", Menlo, monospace;
      background: #091224;
      color: #111827;
      padding: 32px 16px;
      min-height: 100vh;
    }
    .printer-shell {
      max-width: 380px;
      margin: 0 auto;
    }
    .paper {
      position: relative;
      background: #fcfcfa;
      padding: 26px 22px 24px;
      box-shadow: 0 20px 40px rgba(0, 0, 0, 0.45);
      border-radius: 6px 6px 2px 2px;
    }
    .brand {
      text-align: center;
      font-size: 16px;
      font-weight: 800;
      letter-spacing: 0.22em;
      color: #0f172a;
    }
    .store {
      text-align: center;
      font-size: 10.5px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #64748b;
      margin-top: 4px;
    }
    .dash {
      border-top: 1px dashed #cbd5e1;
      margin: 14px 0;
    }
    .row {
      display: flex;
      justify-content: space-between;
      gap: 14px;
      padding: 4px 0;
      font-size: 11.5px;
      line-height: 1.4;
    }
    .label { color: #64748b; flex-shrink: 0; }
    .val { color: #0f172a; font-weight: 600; text-align: right; word-break: break-all; }
    .total-row {
      display: flex;
      justify-content: space-between;
      align-items: baseline;
      gap: 12px;
    }
    .total-label { font-size: 12px; font-weight: 700; letter-spacing: 0.08em; color: #334155; }
    .total-val { font-size: 22px; font-weight: 800; color: #020617; }
    .status-row {
      display: flex;
      justify-content: space-between;
      font-size: 10.5px;
      margin-top: 8px;
    }
    .status-ok { color: #047857; font-weight: 700; letter-spacing: 0.06em; }
    .stamp {
      position: absolute;
      bottom: 44px;
      left: 18px;
      width: 68px;
      height: 68px;
      border-radius: 50%;
      border: 2px solid rgba(37, 99, 235, 0.85);
      padding: 3px;
      transform: rotate(-13deg);
      opacity: 0.9;
      background: rgba(255, 255, 255, 0.65);
    }
    .stamp-inner {
      width: 100%;
      height: 100%;
      border-radius: 50%;
      border: 1px dashed rgba(37, 99, 235, 0.75);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      color: #2563eb;
      text-align: center;
    }
    .stamp-top { font-size: 6px; font-weight: 700; letter-spacing: 0.14em; }
    .stamp-mid { font-size: 13px; font-weight: 800; letter-spacing: 0.14em; margin: 2px 0; }
    .stamp-bot { font-size: 6px; font-weight: 600; }
    .footer-note {
      text-align: center;
      font-size: 10px;
      color: #64748b;
      margin-top: 14px;
    }
    @media print {
      body { background: #ffffff; padding: 0; }
      .paper { box-shadow: none; border: 1px solid #e2e8f0; }
    }
  </style>
</head>
<body>
  <div class="printer-shell">
    <div class="paper">
      <div class="brand">ORBIT PAY</div>
      <div class="store">${escapeHtml(storeName)}</div>
      <div class="dash"></div>
      <div class="row"><span class="label">RECEIPT</span><span class="val">${escapeHtml(orderId || invoiceNumber)}</span></div>
      <div class="row"><span class="label">DATE</span><span class="val">${escapeHtml(confirmedAtText)}</span></div>
      <div class="row"><span class="label">METHOD</span><span class="val">${escapeHtml(providerName)}</span></div>
      ${trxId ? `<div class="row"><span class="label">TRX ID</span><span class="val">${escapeHtml(trxId)}</span></div>` : ''}
      ${senderNumber ? `<div class="row"><span class="label">SENDER</span><span class="val">${escapeHtml(senderNumber)}</span></div>` : ''}
      ${hasOffset ? `<div class="row"><span class="label">SUBTOTAL</span><span class="val">${escapeHtml(formatBDT(baseAmount!))}</span></div>` : ''}
      ${hasOffset ? `<div class="row"><span class="label">VERIFY OFFSET</span><span class="val">+${escapeHtml(formatBDT(offsetDiff))}</span></div>` : ''}
      <div class="dash"></div>
      <div class="total-row">
        <span class="total-label">TOTAL</span>
        <span class="total-val">${escapeHtml(formatBDT(totalPaid))}</span>
      </div>
      <div class="status-row">
        <span class="label">STATUS</span>
        <span class="status-ok">APPROVED &bull; VERIFIED</span>
      </div>
      <div class="stamp">
        <div class="stamp-inner">
          <span class="stamp-top">ORBIT PAY</span>
          <span class="stamp-mid">PAID</span>
          <span class="stamp-bot">VERIFIED</span>
        </div>
      </div>
      <div class="dash"></div>
      <div class="footer-note">Thank you for paying with ORBIT Pay</div>
    </div>
  </div>
</body>
</html>`;
}

export function PollingStatus({
  orderId,
  expectedAmount,
  provider,
  trxId,
  senderNumber,
  merchantId,
  wsToken = null,
  deviceOnline: _deviceOnline = true,
  storeName,
  baseAmount,
  offsetCents,
  initialVerified = false,
  initialStatus = 'PENDING_VERIFICATION',
  initialEscalationReason = null,
  returnUrl = null,
  cancelUrl = null,
  submitAttempts = 1,
  maxSubmitAttempts = 3,
  onEditSubmission,
  onStatusChange,
  onVerified,
  onReceiptReady,
  onClose,
}: PollingStatusProps) {
  const [pollStatus, setPollStatus] = useState<CheckoutPollStatus>(
    initialVerified ? 'VERIFIED' : initialStatus,
  );
  const [verifiedAmount, setVerifiedAmount] = useState<number>(expectedAmount);
  const [escalationReason, setEscalationReason] = useState<string | null>(initialEscalationReason);
  const [confirmedAt, setConfirmedAt] = useState<Date>(() => new Date());
  const [wsConnected, setWsConnected] = useState(false);

  const hasNotifiedVerifiedRef = useRef(initialVerified);
  const isCheckingStatusRef = useRef(false);

  useEffect(() => {
    if (initialVerified) {
      setPollStatus('VERIFIED');
      hasNotifiedVerifiedRef.current = true;
    } else {
      setPollStatus(initialStatus);
    }
  }, [initialVerified, initialStatus]);

  useEffect(() => {
    if (initialEscalationReason !== undefined) setEscalationReason(initialEscalationReason);
  }, [initialEscalationReason]);

  const meta = MFS_METADATA[provider] || {
    name: provider,
    color: 'currentColor',
    bgSoft: 'var(--color-background-secondary-default)',
    textClass: 'text-text-primary',
    borderClass: 'border-border-button-default',
  };

  // WebSocket-first server push with adaptive backoff fallback when WS is unavailable
  useEffect(() => {
    if (pollStatus === 'VERIFIED' || pollStatus === 'REJECTED' || pollStatus === 'EXPIRED') {
      setWsConnected(false);
      return;
    }

    let stopped = false;
    let ws: WebSocket | null = null;
    let pingTimer: number | null = null;
    let reconnectTimer: number | null = null;
    let pollTimer: number | null = null;
    let wsAttempt = 0;
    let pollAttempt = 0;

    const applyStatusData = (data: CheckoutStatusResponse): boolean => {
      if (stopped || !data?.status) return false;
      const normalized = String(data.status).toUpperCase();

      if (normalized === 'VERIFIED') {
        const finalAmount = Number(data.amount ?? expectedAmount);
        const resolvedMatchType = data.matchType ?? null;
        setVerifiedAmount(finalAmount);
        setConfirmedAt(data.verifiedAt ? new Date(data.verifiedAt) : new Date());
        setPollStatus('VERIFIED');
        if (!hasNotifiedVerifiedRef.current) {
          hasNotifiedVerifiedRef.current = true;
          toast.success('Payment verified!', {
            id: `buyer-verified-${orderId}`,
            description: `${formatBDT(finalAmount)} confirmed via ${meta.name}${data.trxId || trxId ? ` · TrxID ${data.trxId || trxId}` : ''}`,
            duration: 5000,
          });
          onVerified(data.trxId || trxId, finalAmount, resolvedMatchType);
        }
        return true;
      }

      if (normalized === 'MANUAL_REVIEW_REQUIRED') {
        setPollStatus('MANUAL_REVIEW_REQUIRED');
        setEscalationReason(data.escalationReason ?? null);
        onStatusChange?.({
          status: 'MANUAL_REVIEW_REQUIRED',
          escalationReason: data.escalationReason ?? null,
          trxId: data.trxId || trxId,
          amount: data.amount ?? expectedAmount,
        });
        return false;
      }

      if (normalized === 'REJECTED' || normalized === 'EXPIRED') {
        const terminalStatus = normalized as 'REJECTED' | 'EXPIRED';
        setPollStatus(terminalStatus);
        setEscalationReason(data.escalationReason ?? null);
        onStatusChange?.({
          status: terminalStatus,
          escalationReason: data.escalationReason ?? null,
          trxId: data.trxId || trxId,
        });
        return true;
      }

      return false;
    };

    const checkStatus = async () => {
      if (stopped || isCheckingStatusRef.current) return false;
      if (typeof document !== 'undefined' && document.hidden) return false;
      isCheckingStatusRef.current = true;
      try {
        const res = await fetch(
          `/api/v1/checkout/status/${encodeURIComponent(orderId)}?merchantId=${encodeURIComponent(merchantId)}`,
        );
        if (!res.ok) return false;
        const json = await res.json();
        const data: CheckoutStatusResponse = json?.data ?? json;
        return applyStatusData(data);
      } catch {
        return false;
      } finally {
        isCheckingStatusRef.current = false;
      }
    };

    const clearPollTimer = () => {
      if (pollTimer !== null) {
        window.clearTimeout(pollTimer);
        pollTimer = null;
      }
    };

    const scheduleFallbackPoll = () => {
      clearPollTimer();
      if (stopped) return;
      // Adaptive backoff (10s -> 15s -> 25s -> 45s -> 60s) only while WS is not connected
      const delays = [10_000, 15_000, 25_000, 45_000, 60_000];
      const delay = delays[Math.min(pollAttempt, delays.length - 1)];
      pollTimer = window.setTimeout(async () => {
        if (stopped) return;
        if (ws && ws.readyState === WebSocket.OPEN) return;
        pollAttempt += 1;
        const done = await checkStatus();
        if (!done && !stopped && (!ws || ws.readyState !== WebSocket.OPEN)) {
          scheduleFallbackPoll();
        }
      }, delay);
    };

    const connectWs = () => {
      if (stopped || !wsToken || typeof window === 'undefined' || typeof WebSocket === 'undefined') {
        scheduleFallbackPoll();
        return;
      }
      const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${wsProtocol}//${window.location.host}/api/v1/checkout/ws?token=${encodeURIComponent(wsToken)}`;
      try {
        const socket = new WebSocket(wsUrl);
        ws = socket;

        socket.onopen = () => {
          if (stopped || ws !== socket) return;
          wsAttempt = 0;
          pollAttempt = 0;
          setWsConnected(true);
          clearPollTimer();
          if (pingTimer !== null) window.clearInterval(pingTimer);
          pingTimer = window.setInterval(() => {
            if (socket.readyState === WebSocket.OPEN) {
              try {
                socket.send('ping');
              } catch {
                // ignore
              }
            }
          }, 25_000);
        };

        socket.onmessage = (ev) => {
          if (stopped || typeof ev.data !== 'string' || ev.data === 'pong') return;
          try {
            const msg = JSON.parse(ev.data) as {
              type?: string;
              event?: string;
              data?: CheckoutStatusResponse & { status?: string };
            };
            if (msg.type !== 'realtime' || !msg.data) return;
            if (msg.event === 'PAYMENT_VERIFIED') {
              applyStatusData({ ...msg.data, status: 'VERIFIED' });
            } else if (
              msg.event === 'CHECKOUT_SNAPSHOT' ||
              msg.event === 'QUEUE_UPDATED' ||
              msg.event === 'ORDER_UPDATED'
            ) {
              applyStatusData(msg.data);
            }
          } catch {
            // ignore non-JSON frames
          }
        };

        socket.onclose = () => {
          if (pingTimer !== null) {
            window.clearInterval(pingTimer);
            pingTimer = null;
          }
          if (ws === socket) ws = null;
          if (stopped) return;
          setWsConnected(false);
          scheduleFallbackPoll();
          const backoffMs = Math.min(30_000, 2_000 * Math.pow(2, wsAttempt));
          wsAttempt += 1;
          reconnectTimer = window.setTimeout(connectWs, backoffMs);
        };

        socket.onerror = () => {
          try {
            socket.close();
          } catch {
            // ignore
          }
        };
      } catch {
        setWsConnected(false);
        scheduleFallbackPoll();
      }
    };

    const handleResume = () => {
      if (stopped || (typeof document !== 'undefined' && document.hidden)) return;
      void checkStatus();
      if (!ws && wsToken) {
        if (reconnectTimer !== null) {
          window.clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        connectWs();
      }
    };

    connectWs();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleResume);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleResume);
    }

    return () => {
      stopped = true;
      setWsConnected(false);
      clearPollTimer();
      if (pingTimer !== null) window.clearInterval(pingTimer);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (ws) {
        try {
          ws.close(1000, 'Unmount');
        } catch {
          // ignore
        }
        ws = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleResume);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleResume);
      }
    };
  }, [merchantId, orderId, trxId, expectedAmount, pollStatus, wsToken, meta.name, onVerified, onStatusChange]);

  const canEditTrx = Boolean(onEditSubmission) && submitAttempts < maxSubmitAttempts;

  const isSafeRedirectUrl = (raw?: string | null): raw is string => {
    if (!raw) return false;
    try {
      const parsed = new URL(raw, window.location.origin);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
      return false;
    }
  };

  const handleContinue = () => {
    if (onClose) {
      onClose();
      return;
    }
    if (isSafeRedirectUrl(returnUrl)) {
      window.location.assign(returnUrl);
    }
  };

  const handleSaveReceipt = () => {
    const resolvedStore = storeName?.trim() || 'ORBIT Pay';
    const isWhole = Math.abs(verifiedAmount - Math.round(verifiedAmount)) < 0.005;
    const tkText = isWhole ? `${Math.round(verifiedAmount)}tk` : `${verifiedAmount.toFixed(2)}tk`;
    const invoiceNumber = `${resolvedStore}||${tkText}||verified`;

    const html = buildPrintableInvoiceHtml({
      invoiceNumber,
      orderId,
      storeName: resolvedStore,
      trxId,
      providerName: meta.name,
      senderNumber,
      confirmedAtText: formatDate(confirmedAt),
      totalPaid: verifiedAmount,
      baseAmount,
    });

    const popup = window.open('', '_blank', 'width=720,height=840');
    if (popup && popup.document) {
      popup.document.open();
      popup.document.write(html);
      popup.document.close();
      popup.focus();
      setTimeout(() => {
        try {
          popup.print();
        } catch {
          // User can print manually
        }
      }, 150);
      return;
    }

    const safeFileSlug = (trxId || orderId || 'payment').replace(/[^a-zA-Z0-9_-]/g, '');
    const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `receipt-${safeFileSlug || 'payment'}.html`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
    toast.success('Receipt downloaded');
  };

  if (pollStatus === 'VERIFIED') {
    const hasPrimaryContinue = Boolean(onClose || returnUrl);
    const continueLabel = returnUrl && !onClose ? 'Continue' : 'Done';

    return (
      <div className="orbit-step-enter py-1 flex flex-col items-center space-y-3">
        <OrbitReceiptPrinter
          orderId={orderId}
          storeName={storeName}
          amount={verifiedAmount}
          baseAmount={baseAmount}
          offsetCents={offsetCents}
          providerName={meta.name}
          trxId={trxId}
          senderNumber={senderNumber}
          confirmedAt={confirmedAt}
          hasPrimaryContinue={hasPrimaryContinue}
          continueLabel={continueLabel}
          onSaveReceipt={handleSaveReceipt}
          onContinue={handleContinue}
          onPrintComplete={onReceiptReady}
        />

        <a
          href="https://orbitsaas.cloud"
          target="_blank"
          rel="noopener noreferrer"
          className="w-full flex items-center justify-between gap-2 px-3.5 py-2 rounded-xl border border-separator-border bg-background-secondary-default/50 hover:bg-background-secondary-default text-caption-1-medium text-text-secondary hover:text-text-primary transition-colors"
        >
          <span className="truncate">Visit orbitsaas.cloud — Automated Payment System</span>
          <RiArrowRightUpLine className="size-4 shrink-0 text-foreground-icon-tertiary" aria-hidden />
        </a>
      </div>
    );
  }

  if (pollStatus === 'REJECTED' || pollStatus === 'EXPIRED') {
    const isRejected = pollStatus === 'REJECTED';
    return (
      <div className="orbit-step-enter py-4 flex flex-col items-center text-center space-y-5">
        <div className="size-14 rounded-full bg-notification-error-background text-notification-error-foreground flex items-center justify-center">
          <RiErrorWarningLine className="size-7" aria-hidden />
        </div>

        <div className="space-y-1.5 max-w-sm">
          <Chip variant="caption" color="rose">
            {isRejected ? 'Rejected' : 'Expired'}
          </Chip>
          <h3 className="text-title-3-semibold text-text-primary">
            {isRejected ? 'Could not verify this TrxID' : 'Session expired'}
          </h3>
          <p className="text-body-regular text-text-secondary">
            {isRejected
              ? escalationReason || 'Please check your mobile number and TrxID and try again.'
              : 'This payment session expired before confirmation.'}
          </p>
        </div>

        <div className="w-full flex flex-col sm:flex-row items-center gap-2.5">
          {isRejected && canEditTrx && (
            <Button
              variant="primary"
              size="medium"
              onClick={onEditSubmission}
              leadingIcon={RiEditLine}
              className="w-full sm:flex-1 min-h-11"
            >
              Edit Details &amp; Retry
            </Button>
          )}
          {(onClose || isSafeRedirectUrl(cancelUrl)) && (
            <Button
              variant="secondary"
              size="medium"
              onClick={() => {
                if (onClose) onClose();
                else if (isSafeRedirectUrl(cancelUrl)) window.location.assign(cancelUrl);
              }}
              className="w-full sm:flex-1 min-h-11"
            >
              Close
            </Button>
          )}
        </div>
      </div>
    );
  }

  const isManualReview = pollStatus === 'MANUAL_REVIEW_REQUIRED';

  return (
    <div className="orbit-step-enter py-4 flex flex-col items-center text-center space-y-5">
      {isManualReview ? (
        <div className="size-14 rounded-full bg-status-yellow-background text-status-yellow-text flex items-center justify-center">
          <RiAdminLine className="size-7" aria-hidden />
        </div>
      ) : (
        <div className="size-14 rounded-full bg-background-secondary-default border border-border-button-default flex items-center justify-center">
          <Spinner size="lg" aria-label="Verifying payment" className="text-text-primary" />
        </div>
      )}

      <div className="space-y-1.5 max-w-sm">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-background-secondary-default border border-border-button-default text-[11px] font-medium text-text-secondary">
          <span
            className={`size-1.5 rounded-full ${wsConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`}
          />
          <span>
            {wsConnected
              ? 'Live push connected (zero-polling)'
              : 'Auto-sync active'}
          </span>
        </div>
        <h3 className="text-title-3-semibold text-text-primary">
          {isManualReview ? 'Payment submitted' : 'Verifying payment...'}
        </h3>
        <p className="text-body-regular text-text-secondary">
          {isManualReview
            ? formatEscalationLabel(escalationReason)
            : `Checking your ${meta.name} Transaction ID. This updates automatically.`}
        </p>
      </div>

      <div className="w-full p-3.5 rounded-2xl bg-background-secondary-default border border-border-button-default grid grid-cols-3 gap-2 text-center">
        <div className="min-w-0">
          <span className="text-caption-2-medium text-text-tertiary block">TrxID</span>
          <span className="font-mono text-caption-1-semibold text-text-primary truncate block">
            {trxId || '—'}
          </span>
        </div>
        <div className="min-w-0 border-x border-separator-border px-2">
          <span className="text-caption-2-medium text-text-tertiary block">Amount</span>
          <span className="font-mono text-caption-1-semibold text-text-primary tnum whitespace-nowrap block">
            {formatBDT(expectedAmount)}
          </span>
        </div>
        <div className="min-w-0">
          <span className="text-caption-2-medium text-text-tertiary block">Mobile</span>
          <span className="font-mono text-caption-1-medium text-text-secondary tnum truncate block">
            {senderNumber || '—'}
          </span>
        </div>
      </div>

      {canEditTrx && (
        <Button
          variant="secondary"
          size="small"
          onClick={onEditSubmission}
          leadingIcon={RiEditLine}
        >
          Edit Details
        </Button>
      )}
    </div>
  );
}
