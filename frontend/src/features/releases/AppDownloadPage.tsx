import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  RiAndroidLine,
  RiArrowLeftLine,
  RiBatteryChargeLine,
  RiCheckLine,
  RiDownloadLine,
  RiErrorWarningLine,
  RiFileCopyLine,
  RiNotification3Line,
  RiRefreshLine,
  RiShieldCheckLine,
  RiSmartphoneLine,
} from '@remixicon/react';
import { ThemeToggle } from '@/components/application/theme/theme-toggle';
import { Chip } from '@/components/base/badges/chip';
import { Button, ButtonLink } from '@/components/base/buttons/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/base/card/card';
import { Spinner } from '@/components/base/spinner/spinner';
import { OrbitFloatingWhatsapp, OrbitMarketingBar } from '@/features/platform/OrbitMarketingBar';
import { formatDate } from '@/shared/utils/format';

export interface PublicAppRelease {
  id: string;
  platform: string;
  versionCode: number;
  versionName: string;
  minSupportedVersionCode: number;
  mandatory: boolean;
  releaseNotes: string;
  fileName: string;
  sha256: string;
  sizeBytes: number;
  isActive: boolean;
  downloadUrl: string;
  createdAt: string;
}

export interface LatestAppManifest {
  hasRelease: boolean;
  updateAvailable: boolean;
  forceUpdate: boolean;
  release: PublicAppRelease | null;
}

export function formatApkBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(2)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function useLatestPublicRelease() {
  return useQuery<LatestAppManifest>({
    queryKey: ['public', 'app-latest'],
    queryFn: async () => {
      const res = await fetch('/api/v1/app/latest', {
        headers: { Accept: 'application/json' },
      });
      const json = (await res.json().catch(() => null)) as
        | { success?: boolean; data?: LatestAppManifest; error?: { message?: string } }
        | null;
      if (!res.ok || !json?.success || !json.data) {
        throw new Error(json?.error?.message || `Failed to load APK release (${res.status})`);
      }
      return json.data;
    },
    staleTime: 60_000,
    retry: 1,
  });
}

interface AppDownloadPageProps {
  onBackToLogin: () => void;
}

export function AppDownloadPage({ onBackToLogin }: AppDownloadPageProps) {
  const { data, isLoading, isError, error, refetch, isFetching } = useLatestPublicRelease();
  const [copiedSha, setCopiedSha] = useState(false);

  const release = data?.hasRelease ? data.release : null;

  const handleCopySha = () => {
    if (!release?.sha256) return;
    navigator.clipboard.writeText(release.sha256);
    setCopiedSha(true);
    setTimeout(() => setCopiedSha(false), 2000);
  };

  return (
    <div className="min-h-screen bg-background-full flex flex-col items-center justify-center p-4 sm:p-6 antialiased relative">
      <div className="w-full max-w-2xl flex items-center justify-between mb-4">
        <Button
          type="button"
          variant="secondary"
          size="small"
          leadingIcon={RiArrowLeftLine}
          onClick={onBackToLogin}
        >
          Back to Merchant Sign In
        </Button>
        <ThemeToggle appearance="segmented" size="small" />
      </div>

      <div className="w-full max-w-2xl space-y-4">
        <Card variant="default">
          <CardHeader className="pb-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div
                  aria-hidden
                  className="size-12 rounded-2xl bg-text-primary text-background-primary-default flex items-center justify-center shrink-0 shadow-card"
                >
                  <RiAndroidLine className="size-6" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="text-title-2-medium text-text-primary">
                      ORBIT Pay Companion APK
                    </CardTitle>
                    {release && (
                      <Chip variant="caption" color="lime">
                        v{release.versionName} (Build {release.versionCode})
                      </Chip>
                    )}
                  </div>
                  <CardDescription className="mt-0.5">
                    Official Android SMS &amp; MFS verification companion for bKash, Nagad, Rocket &amp; Upay
                  </CardDescription>
                </div>
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-5 pt-2">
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
                  onClick={() => refetch()}
                >
                  Retry
                </Button>
              </div>
            ) : !release ? (
              <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-6 text-center space-y-2">
                <RiSmartphoneLine className="size-7 mx-auto text-foreground-icon-tertiary" aria-hidden />
                <p className="text-body-medium text-text-primary">
                  No Android APK release is published yet
                </p>
                <p className="text-caption-1-regular text-text-secondary">
                  Upload a signed APK from the Root Admin Hub → App Releases to make it available here.
                </p>
              </div>
            ) : (
              <>
                {/* Primary Download Box */}
                <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-body-medium text-text-primary truncate">
                        {release.fileName}
                      </span>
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

                  <ButtonLink
                    href={release.downloadUrl || '/api/v1/app/download/latest'}
                    download={release.fileName}
                    variant="primary"
                    size="medium"
                    leadingIcon={RiDownloadLine}
                    className="min-h-11 px-4 shrink-0"
                  >
                    Download APK
                  </ButtonLink>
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
              <h2 className="text-body-medium text-text-primary">
                Android Installation &amp; Background Reliability Guide
              </h2>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 text-caption-1-semibold text-text-primary">
                    <RiShieldCheckLine className="size-4 text-status-lime-text shrink-0" aria-hidden />
                    <span>1. Play Protect Prompt</span>
                  </div>
                  <p className="text-caption-2-regular text-text-secondary leading-relaxed">
                    Because the app reads official bKash/Nagad SMS outside the Play Store, Android may warn on install. Tap <strong>More details</strong> → <strong>Install anyway</strong>.
                  </p>
                </div>

                <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 text-caption-1-semibold text-text-primary">
                    <RiNotification3Line className="size-4 text-foreground-icon-primary shrink-0" aria-hidden />
                    <span>2. Restricted Settings</span>
                  </div>
                  <p className="text-caption-2-regular text-text-secondary leading-relaxed">
                    On Android 13/14/15, open <strong>App Info</strong> → tap <strong>⋮</strong> (top right) → <strong>Allow restricted settings</strong> before enabling Notification Access.
                  </p>
                </div>

                <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3.5 space-y-1.5">
                  <div className="flex items-center gap-2 text-caption-1-semibold text-text-primary">
                    <RiBatteryChargeLine className="size-4 text-status-cyan-text shrink-0" aria-hidden />
                    <span>3. Keep Alive &amp; Autostart</span>
                  </div>
                  <p className="text-caption-2-regular text-text-secondary leading-relaxed">
                    Set Battery to <strong>Unrestricted</strong> and enable <strong>Autostart</strong> (Xiaomi, OPPO, Realme, Vivo, Samsung) so payments sync reliably after reboot.
                  </p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <OrbitMarketingBar compact />
      </div>

      <OrbitFloatingWhatsapp />
    </div>
  );
}
