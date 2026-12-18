import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  RiArrowRightLine,
  RiCheckLine,
  RiPrinterLine,
  RiRestartLine,
} from '@remixicon/react';
import { formatBDT, formatDate } from '@/shared/utils/format';
import { cx } from '@/utils/cx';

export interface OrbitReceiptPrinterProps {
  orderId: string;
  storeName?: string;
  amount: number;
  baseAmount?: number;
  offsetCents?: number;
  providerName: string;
  trxId?: string;
  senderNumber?: string;
  confirmedAt: Date;
  hasPrimaryContinue: boolean;
  continueLabel?: string;
  onSaveReceipt: () => void;
  onContinue?: () => void;
  onPrintComplete?: () => void;
  className?: string;
}

interface BarcodeBar {
  x: number;
  width: number;
  opacity: number;
}

/**
 * Generates deterministic 1D thermal-style barcode bars from an order/TrxID seed.
 */
function generateBarcodeBars(seed: string): BarcodeBar[] {
  const normalized = (seed || 'ORBITPAY').trim() || 'ORBITPAY';
  let hash = 2166136261;
  for (let i = 0; i < normalized.length; i += 1) {
    hash ^= normalized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const bars: BarcodeBar[] = [];
  let cursorX = 4;
  // Guard bars at start
  bars.push({ x: cursorX, width: 2, opacity: 0.95 });
  cursorX += 4;
  bars.push({ x: cursorX, width: 1.5, opacity: 0.95 });
  cursorX += 4;

  let state = hash >>> 0;
  for (let i = 0; i < 40 && cursorX < 206; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const width = (state % 3) + 1.2; // 1.2 .. 3.2
    const gap = ((state >>> 4) % 3) + 1.6;
    const opacity = 0.86 + (((state >>> 8) % 14) / 100);
    bars.push({ x: Number(cursorX.toFixed(1)), width: Number(width.toFixed(1)), opacity });
    cursorX += width + gap;
  }

  // Guard bars at end
  const tailX = Math.min(210, Math.max(cursorX + 1, 206));
  bars.push({ x: tailX, width: 1.5, opacity: 0.95 });
  bars.push({ x: tailX + 3.5, width: 2, opacity: 0.95 });

  return bars;
}

function formatCompactRef(raw: string): string {
  const clean = raw.trim();
  if (!clean) return '—';
  if (clean.length <= 18) return clean;
  return `${clean.slice(0, 8)}…${clean.slice(-6)}`;
}

function formatStampDate(date: Date): string {
  if (Number.isNaN(date.getTime())) return 'VERIFIED';
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
  })
    .format(date)
    .toUpperCase();
}

const SAWTOOTH_PATH = (() => {
  const teeth = 24;
  const step = 240 / teeth;
  const points: string[] = ['M0,0', 'L240,0', 'L240,2'];
  for (let i = teeth; i >= 1; i -= 1) {
    const midX = ((i - 0.5) * step).toFixed(2);
    const leftX = ((i - 1) * step).toFixed(2);
    points.push(`L${midX},9`, `L${leftX},2`);
  }
  points.push('Z');
  return points.join(' ');
})();

export function OrbitReceiptPrinter({
  orderId,
  storeName,
  amount,
  baseAmount,
  offsetCents,
  providerName,
  trxId,
  senderNumber,
  confirmedAt,
  hasPrimaryContinue,
  continueLabel = 'Done',
  onSaveReceipt,
  onContinue,
  onPrintComplete,
  className,
}: OrbitReceiptPrinterProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [printKey, setPrintKey] = useState(0);
  const [phase, setPhase] = useState<'printing' | 'stamped'>(
    prefersReducedMotion ? 'stamped' : 'printing',
  );
  const hasNotifiedCompleteRef = useRef(false);

  const notifyCompleteOnce = () => {
    if (hasNotifiedCompleteRef.current) return;
    hasNotifiedCompleteRef.current = true;
    onPrintComplete?.();
  };

  useEffect(() => {
    if (prefersReducedMotion) {
      setPhase('stamped');
      notifyCompleteOnce();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefersReducedMotion]);

  const handlePaperFeedComplete = () => {
    setPhase('stamped');
    notifyCompleteOnce();
  };

  const handleReplay = () => {
    if (prefersReducedMotion) {
      setPhase('stamped');
      return;
    }
    setPhase('printing');
    setPrintKey((prev) => prev + 1);
  };

  const barcodeBars = useMemo(
    () => generateBarcodeBars(trxId || orderId || 'ORBITPAY'),
    [trxId, orderId],
  );

  const resolvedStore = storeName?.trim() || 'AUTOMATED PAYMENT';
  const receiptRef = orderId?.trim() || trxId?.trim() || 'ORBIT-PAY';
  const hasPositiveOffset =
    typeof baseAmount === 'number' &&
    baseAmount > 0 &&
    Math.abs(amount - baseAmount) >= 0.005;
  const computedOffset =
    typeof offsetCents === 'number' && offsetCents > 0
      ? offsetCents / 100
      : hasPositiveOffset
        ? Math.abs(amount - (baseAmount || 0))
        : 0;

  return (
    <div
      className={cx(
        'w-full rounded-3xl bg-[#091224] border border-white/10 shadow-xl overflow-hidden text-white relative',
        className,
      )}
    >
      {/* Subtle top ambient radial highlight */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-44 bg-[radial-gradient(ellipse_at_top,rgba(59,130,246,0.18),transparent_68%)]"
      />

      {/* Printer Top Header */}
      <div className="relative z-20 px-5 pt-4 pb-2.5 text-center">
        <div className="inline-flex items-center justify-center gap-2">
          <span
            aria-hidden
            className={cx(
              'size-2 rounded-full transition-all duration-300',
              phase === 'printing'
                ? 'bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.85)]'
                : 'bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.9)]',
            )}
          />
          <span className="text-[11px] font-semibold tracking-[0.24em] text-slate-300 uppercase">
            ORBIT PAY
          </span>
        </div>

        <h3 className="text-[18px] font-semibold tracking-tight text-white mt-0.5 leading-snug">
          Your receipt
        </h3>

        <div className="min-h-[20px] mt-0.5 flex items-center justify-center overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            {phase === 'printing' ? (
              <motion.p
                key="status-printing"
                initial={
                  prefersReducedMotion
                    ? { opacity: 1 }
                    : { opacity: 0, y: 6, filter: 'blur(3px)' }
                }
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: -6, filter: 'blur(3px)' }
                }
                transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                className="text-[12px] text-slate-300/90 font-medium"
              >
                Printing receipt...
              </motion.p>
            ) : (
              <motion.p
                key="status-stamped"
                initial={
                  prefersReducedMotion
                    ? { opacity: 1 }
                    : { opacity: 0, y: 6, filter: 'blur(3px)' }
                }
                animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                exit={
                  prefersReducedMotion
                    ? { opacity: 0 }
                    : { opacity: 0, y: -6, filter: 'blur(3px)' }
                }
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                className="text-[12px] text-emerald-300 font-medium inline-flex items-center gap-1"
              >
                <RiCheckLine className="size-3.5 shrink-0" aria-hidden />
                <span className="tnum">
                  {formatBDT(amount)} &bull; Paid via {providerName}
                </span>
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Recessed Thermal Printer Slot */}
      <div className="mx-auto w-[90%] max-w-[332px] relative z-20 px-1">
        <div className="h-4 rounded-full bg-gradient-to-b from-slate-800 to-slate-950 p-[3px] border border-white/15 shadow-[0_3px_10px_rgba(0,0,0,0.65)]">
          <div className="h-full w-full rounded-full bg-[#03060C] shadow-[inset_0_3px_6px_rgba(0,0,0,0.95)]" />
        </div>
      </div>

      {/* Clipped Thermal Paper Feed Area */}
      <div className="mx-auto w-[84%] max-w-[308px] -mt-2 relative z-10 overflow-hidden pb-3">
        {/* Top slot exit shadow */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-4 bg-gradient-to-b from-black/45 via-black/15 to-transparent z-20"
        />

        <motion.div
          key={printKey}
          initial={prefersReducedMotion ? { y: '0%' } : { y: '-102%' }}
          animate={
            prefersReducedMotion
              ? { y: '0%' }
              : { y: ['-102%', '-76%', '-50%', '-24%', '0%'] }
          }
          transition={
            prefersReducedMotion
              ? { duration: 0.01 }
              : { duration: 1.55, times: [0, 0.25, 0.52, 0.78, 1], ease: 'easeInOut' }
          }
          onAnimationComplete={handlePaperFeedComplete}
          className="will-change-transform"
        >
          {/* Thermal Receipt Paper Sheet */}
          <div className="relative bg-[#FCFCFA] text-[#111827] px-4 pt-4.5 pb-3 shadow-[0_14px_28px_rgba(0,0,0,0.45)]">
            {/* Paper Header */}
            <div className="text-center">
              <div className="text-[14px] font-bold tracking-[0.2em] text-slate-900 uppercase">
                ORBIT PAY
              </div>
              <div
                className="text-[9.5px] uppercase tracking-[0.14em] text-slate-500 mt-0.5 truncate"
                title={resolvedStore}
              >
                {resolvedStore}
              </div>
            </div>

            <div className="my-2 border-t border-dashed border-slate-300" />

            {/* Metadata Rows */}
            <div className="space-y-1 font-mono text-[10.5px] leading-tight text-slate-700">
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 shrink-0">RECEIPT</span>
                <span
                  className="font-semibold text-slate-900 truncate text-right"
                  title={receiptRef}
                >
                  {formatCompactRef(receiptRef)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 shrink-0">DATE</span>
                <span className="text-slate-800 tnum text-right truncate">
                  {formatDate(confirmedAt)}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-500 shrink-0">METHOD</span>
                <span className="font-semibold text-slate-900 text-right">
                  {providerName}
                </span>
              </div>

              {trxId && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 shrink-0">TRX ID</span>
                  <span className="font-bold text-slate-950 text-right truncate" title={trxId}>
                    {trxId}
                  </span>
                </div>
              )}

              {senderNumber && (
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-500 shrink-0">SENDER</span>
                  <span className="text-slate-800 tnum text-right">{senderNumber}</span>
                </div>
              )}

              {hasPositiveOffset && computedOffset > 0 && (
                <>
                  <div className="flex items-center justify-between gap-3 pt-0.5">
                    <span className="text-slate-500 shrink-0">SUBTOTAL</span>
                    <span className="text-slate-700 tnum text-right">
                      {formatBDT(baseAmount!)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-slate-500 shrink-0">VERIFY OFFSET</span>
                    <span className="text-slate-700 tnum text-right">
                      +{formatBDT(computedOffset)}
                    </span>
                  </div>
                </>
              )}
            </div>

            <div className="my-2 border-t border-dashed border-slate-300" />

            {/* Total & Status */}
            <div className="flex items-baseline justify-between gap-3">
              <span className="font-mono text-[11.5px] font-bold tracking-wider text-slate-700">
                TOTAL
              </span>
              <span className="font-mono text-[18px] font-bold tnum text-slate-950 leading-none">
                {formatBDT(amount)}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3 mt-1.5 font-mono text-[10px]">
              <span className="text-slate-500">STATUS</span>
              <span className="font-bold tracking-wider text-emerald-700">
                APPROVED &bull; VERIFIED
              </span>
            </div>

            {/* Deterministic SVG Barcode */}
            <div className="mt-2.5 pt-2 border-t border-dashed border-slate-200 flex flex-col items-center">
              <svg
                viewBox="0 0 220 26"
                className="w-full max-w-[216px] h-[24px]"
                role="img"
                aria-label={`Receipt barcode ${trxId || receiptRef}`}
              >
                {barcodeBars.map((bar, idx) => (
                  <rect
                    key={idx}
                    x={bar.x}
                    y={1}
                    width={bar.width}
                    height={24}
                    fill="#111827"
                    opacity={bar.opacity}
                  />
                ))}
              </svg>
              <p className="text-[9px] font-mono text-slate-500 mt-1 text-center">
                Thank you for paying with ORBIT Pay
              </p>
            </div>

            {/* Circular PAID Rubber Stamp */}
            {phase === 'stamped' && (
              <motion.div
                initial={
                  prefersReducedMotion
                    ? { scale: 1, opacity: 0.92, rotate: -13 }
                    : { scale: 2.35, opacity: 0, rotate: -24 }
                }
                animate={{ scale: 1, opacity: 0.92, rotate: -13 }}
                transition={
                  prefersReducedMotion
                    ? { duration: 0.01 }
                    : { type: 'spring', stiffness: 420, damping: 22, mass: 0.85 }
                }
                aria-hidden
                className="pointer-events-none select-none absolute bottom-[48px] left-3.5 z-30 size-[62px] rounded-full border-2 border-[#2563EB]/85 p-[3px] bg-white/60 backdrop-blur-[0.5px] shadow-[0_2px_8px_rgba(37,99,235,0.16)]"
              >
                <div className="size-full rounded-full border border-dashed border-[#2563EB]/75 flex flex-col items-center justify-center text-[#2563EB]">
                  <span className="text-[6px] font-bold tracking-[0.16em] leading-none">
                    ORBIT PAY
                  </span>
                  <span className="text-[12.5px] font-extrabold tracking-[0.14em] leading-none my-0.5">
                    PAID
                  </span>
                  <span className="text-[6px] font-mono font-semibold leading-none">
                    {formatStampDate(confirmedAt)}
                  </span>
                </div>
              </motion.div>
            )}
          </div>

          {/* Torn Zig-Zag Bottom Edge */}
          <svg
            viewBox="0 0 240 10"
            preserveAspectRatio="none"
            className="w-full h-2.5 block drop-shadow-[0_4px_6px_rgba(0,0,0,0.28)]"
            aria-hidden
          >
            <path d={SAWTOOTH_PATH} fill="#FCFCFA" />
          </svg>
        </motion.div>
      </div>

      {/* Action Footer Bar */}
      <div className="relative z-20 px-4 pt-0.5 pb-4 flex items-center gap-2">
        <button
          type="button"
          onClick={onSaveReceipt}
          className="bg-white/10 hover:bg-white/15 active:bg-white/20 border border-white/15 text-slate-100 rounded-full px-3.5 min-h-10 text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors flex-1 sm:flex-none cursor-pointer"
        >
          <RiPrinterLine className="size-4 shrink-0" aria-hidden />
          <span>Save Receipt</span>
        </button>

        <button
          type="button"
          onClick={handleReplay}
          aria-label="Replay receipt animation"
          title="Replay print animation"
          className="size-10 shrink-0 rounded-full bg-white/8 hover:bg-white/15 active:bg-white/20 border border-white/12 text-slate-300 hover:text-white inline-flex items-center justify-center transition-colors cursor-pointer"
        >
          <RiRestartLine className="size-4" aria-hidden />
        </button>

        {hasPrimaryContinue && onContinue && (
          <button
            type="button"
            onClick={onContinue}
            className="bg-white hover:bg-slate-100 active:bg-slate-200 text-slate-950 rounded-full px-5 min-h-10 text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors flex-1 shadow-sm cursor-pointer"
          >
            <span>{continueLabel}</span>
            <RiArrowRightLine className="size-4 shrink-0" aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}
