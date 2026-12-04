import { useState } from 'react';
import {
  RiAndroidLine,
  RiBatteryChargeLine,
  RiCheckLine,
  RiDownloadLine,
  RiErrorWarningLine,
  RiExternalLinkLine,
  RiFileCopyLine,
  RiLinksLine,
  RiNotification3Line,
  RiQrCodeLine,
  RiRefreshLine,
  RiShieldCheckLine,
  RiSmartphoneLine,
  RiWifiLine,
  RiWifiOffLine,
} from '@remixicon/react';
import { Chip } from '@/components/base/badges/chip';
import { StatusDot } from '@/components/base/badges/status-dot';
import { Button, ButtonLink } from '@/components/base/buttons/button';
import { Spinner } from '@/components/base/spinner/spinner';
import { cx } from '@/utils/cx';
import { toast } from '@/components/base/toast/toast';
import { useDeviceStats } from '@/features/device/useDeviceStats';
import { formatDate, formatRelativeTime } from '@/shared/utils/format';
import {
  formatApkBytes,
  useLatestPublicRelease,
  type PublicAppRelease,
} from './AppDownloadPage';

interface AndroidReleaseDetailsProps {
  release: PublicAppRelease | null;
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  isFetching: boolean;
  onRetry: () => void;
  showCopyLinkButton?: boolean;
}

const INSTALL_GUIDE_STEPS = [
  {
    icon: RiShieldCheckLine,
    iconClass: 'text-status-lime-text',
    title: '1. Play Protect Prompt',
    description: (
      <>
        Because the app reads official bKash/Nagad SMS outside the Play Store, Android may warn on
        install. Tap <strong>More details</strong> → <strong>Install anyway</strong>.
      </>
    ),
  },
  {
    icon: RiNotification3Line,
    iconClass: 'text-foreground-icon-primary',
    title: '2. Restricted Settings',
    description: (
      <>
        On Android 13/14/15, open <strong>App Info</strong> → tap <strong>⋮</strong> (top right)
        → <strong>Allow restricted settings</strong> before enabling Notification Access.
      </>
    ),
  },
  {
    icon: RiBatteryChargeLine,
    iconClass: 'text-status-cyan-text',
    title: '3. Keep Alive & Autostart',
    description: (
      <>
        Set Battery to <strong>Unrestricted</strong> and enable <strong>Autostart</strong>{' '}
        (Xiaomi, OPPO, Realme, Vivo, Samsung) so payments sync reliably after reboot.
      </>
    ),
  },
];

export function AndroidReleaseDetails({
  release,
  isLoading,
  isError,
  error,
  isFetching,
  onRetry,
  showCopyLinkButton = false,
}: AndroidReleaseDetailsProps) {
  const [copiedSha, setCopiedSha] = useState(false);
  const [copiedDownloadUrl, setCopiedDownloadUrl] = useState(false);

  const resolvedDownloadHref = release?.downloadUrl || '/api/v1/app/download/latest';
  const absoluteDownloadUrl =
    typeof window !== 'undefined'
      ? new URL(resolvedDownloadHref, window.location.origin).toString()
      : resolvedDownloadHref;

  const handleCopySha = () => {
    if (!release?.sha256) return;
    navigator.clipboard.writeText(release.sha256);
    setCopiedSha(true);
    toast.success('SHA-256 checksum copied');
    setTimeout(() => setCopiedSha(false), 2000);
  };

  const handleCopyDownloadUrl = () => {
    navigator.clipboard.writeText(absoluteDownloadUrl);
    setCopiedDownloadUrl(true);
    toast.success('Direct APK link copied', {
      description: 'Open or send this link on your Android SIM device to install.',
    });
    setTimeout(() => setCopiedDownloadUrl(false), 2000);
  };

  return (
    <div className="space-y-5">
      {isLoading ? (
        <div className="py-10 flex flex-col items-center justify-center gap-3">
          <Spinner size="lg" aria-label="Loading latest release" className="text-text-primary" />
          <span className="text-caption-1-regular text-text-secondary">
            Fetching latest signed Android build...
          </span>
        </div>
      ) : isError ? (
        <div
          role="alert"
          className="rounded-2xl border border-border-error-default/25 bg-notification-error-background p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-caption-1-medium text-notification-error-foreground">
            <RiErrorWarningLine className="size-4 shrink-0 mt-0.5" aria-hidden />
            <span>
              {error instanceof Error ? error.message : 'Unable to fetch APK manifest.'}
            </span>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="small"
            leadingIcon={RiRefreshLine}
            isLoading={isFetching}
            onClick={onRetry}
          >
            Retry
          </Button>
        </div>
      ) : !release ? (
        <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-6 text-center space-y-2">
          <RiSmartphoneLine
            className="size-7 mx-auto text-foreground-icon-tertiary"
            aria-hidden
          />
          <p className="text-body-medium text-text-primary">
            No Android APK release is published yet
          </p>
          <p className="text-caption-1-regular text-text-secondary">
            Upload a signed APK from the Root Admin Hub → App Releases (or run{' '}
            <code className="font-mono text-text-primary">.\app</code> → option 3) to publish it
            here.
          </p>
        </div>
      ) : (
        <>
          {/* Primary Download Box */}
          <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-body-medium text-text-primary truncate">
                  {release.fileName}
                </span>
                <Chip variant="caption" color="lime">
                  v{release.versionName} (Build {release.versionCode})
                </Chip>
                <Chip variant="caption" color="cyan">
                  {formatApkBytes(release.sizeBytes)}
                </Chip>
                {release.mandatory && (
                  <Chip variant="caption" color="rose">
                    Required Update
                  </Chip>
                )}
              </div>
              <p className="text-caption-1-regular text-text-secondary">
                Published {formatDate(release.createdAt)} · Android 8.0+ (API 26+)
              </p>
              {release.releaseNotes && (
                <p className="text-caption-1-regular text-text-primary pt-1">
                  {release.releaseNotes}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {showCopyLinkButton && (
                <Button
                  type="button"
                  variant="secondary"
                  size="medium"
                  leadingIcon={copiedDownloadUrl ? RiCheckLine : RiLinksLine}
                  onClick={handleCopyDownloadUrl}
                  className="min-h-11 sm:min-h-10"
                >
                  {copiedDownloadUrl ? 'Link Copied' : 'Copy Link'}
                </Button>
              )}
              <ButtonLink
                href={resolvedDownloadHref}
                download={release.fileName}
                variant="primary"
                size="medium"
                leadingIcon={RiDownloadLine}
                className="min-h-11 sm:min-h-10 px-4"
              >
                Download APK
              </ButtonLink>
            </div>
          </div>

          {/* SHA-256 Checksum */}
          <div className="rounded-2xl border border-separator-border bg-background-primary-default px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-caption-2-medium text-text-tertiary block">
                SHA-256 Checksum (Integrity Verification)
              </span>
              <code className="font-mono text-caption-1-regular text-text-secondary break-all">
                {release.sha256}
              </code>
            </div>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              leadingIcon={copiedSha ? RiCheckLine : RiFileCopyLine}
              onClick={handleCopySha}
              className="shrink-0 self-start sm:self-center"
            >
              {copiedSha ? 'Copied' : 'Copy SHA-256'}
            </Button>
          </div>
        </>
      )}

      {/* Installation & Anti-Kill Setup Guide */}
      <div className="pt-2 border-t border-separator-border space-y-3">
        <h3 className="text-body-medium text-text-primary">
          Android Installation &amp; Background Reliability Guide
        </h3>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {INSTALL_GUIDE_STEPS.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.title}
                className="rounded-2xl border border-separator-border bg-background-secondary-default p-3.5 space-y-1.5"
              >
                <div className="flex items-center gap-2 text-caption-1-semibold text-text-primary">
                  <Icon className={cx('size-4 shrink-0', step.iconClass)} aria-hidden />
                  <span>{step.title}</span>
                </div>
                <p className="text-caption-2-regular text-text-secondary leading-relaxed">
                  {step.description}
                </p>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export interface CompanionAppSectionProps {
  merchantId: string;
  onOpenDevicePairing?: () => void;
}

export function CompanionAppSection({
  merchantId,
  onOpenDevicePairing,
}: CompanionAppSectionProps) {
  const { data, isLoading, isError, error, refetch, isFetching } = useLatestPublicRelease();
  const { data: deviceStats, isLoading: statsLoading } = useDeviceStats(merchantId);

  const release = data?.hasRelease ? data.release : null;
  const isOnline = deviceStats?.isOnline ?? false;

  return (
    <div className="space-y-5">
      {/* Live Companion Device & Shortcut Header */}
      <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3.5 min-w-0">
          <div className="size-10 rounded-xl bg-text-primary text-background-primary-default flex items-center justify-center shrink-0">
            <RiAndroidLine className="size-5" aria-hidden />
          </div>
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-body-medium text-text-primary">
                ORBIT Pay Android Companion
              </span>
              <Chip variant="caption" color={isOnline ? 'lime' : 'yellow'} className="gap-1.5">
                <StatusDot color={isOnline ? 'green' : 'yellow'} />
                {isOnline ? (
                  <>
                    <RiWifiLine className="size-3 shrink-0" aria-hidden />
                    <span>Online &amp; syncing</span>
                  </>
                ) : (
                  <>
                    <RiWifiOffLine className="size-3 shrink-0" aria-hidden />
                    <span>Offline or waiting for heartbeat</span>
                  </>
                )}
              </Chip>
            </div>
            <p className="text-caption-1-regular text-text-secondary">
              {statsLoading ? (
                'Checking companion device telemetry...'
              ) : (
                <>
                  Last seen {formatRelativeTime(deviceStats?.lastSeenAt ?? null)}
                  {deviceStats?.batteryLevel !== undefined && (
                    <> · Battery {deviceStats.batteryLevel}%</>
                  )}
                  {' · '}
                  {deviceStats?.syncMethod === 'BACKGROUND_WORKER'
                    ? 'Background worker sync'
                    : 'FCM sub-second push'}
                </>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="secondary"
            size="small"
            leadingIcon={RiRefreshLine}
            isLoading={isFetching}
            onClick={() => refetch()}
            className="min-h-10"
          >
            Check Update
          </Button>
          {onOpenDevicePairing && (
            <Button
              type="button"
              variant="secondary"
              size="small"
              leadingIcon={RiQrCodeLine}
              onClick={onOpenDevicePairing}
              className="min-h-10"
            >
              Pair Device QR
            </Button>
          )}
          <ButtonLink
            href="/download"
            target="_blank"
            rel="noreferrer"
            variant="ghost"
            size="small"
            trailingIcon={RiExternalLinkLine}
            className="min-h-10"
          >
            Public /download page
          </ButtonLink>
        </div>
      </div>

      <AndroidReleaseDetails
        release={release}
        isLoading={isLoading}
        isError={isError}
        error={error}
        isFetching={isFetching}
        onRetry={() => refetch()}
        showCopyLinkButton
      />
    </div>
  );
}
