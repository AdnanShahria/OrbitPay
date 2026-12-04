import { useQuery } from '@tanstack/react-query';
import {
  RiAndroidLine,
  RiArrowLeftLine,
} from '@remixicon/react';
import { ThemeToggle } from '@/components/application/theme/theme-toggle';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/base/card/card';
import { OrbitFloatingWhatsapp, OrbitMarketingBar } from '@/features/platform/OrbitMarketingBar';
import { AndroidReleaseDetails } from './CompanionAppSection';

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

  const release = data?.hasRelease ? data.release : null;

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

          <CardContent className="pt-2">
            <AndroidReleaseDetails
              release={release}
              isLoading={isLoading}
              isError={isError}
              error={error}
              isFetching={isFetching}
              onRetry={() => refetch()}
            />
          </CardContent>
        </Card>

        <OrbitMarketingBar compact />
      </div>

      <OrbitFloatingWhatsapp />
    </div>
  );
}
