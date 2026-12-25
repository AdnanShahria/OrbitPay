import { useState } from 'react';
import {
  useWalletsOverview,
  useToggleWalletStatusMutation,
  useSetPrimaryWalletMutation,
  useDeleteWalletMutation,
  type Wallet,
  type WalletRotationState,
} from './useWallets';
import { useMerchant } from '@/features/merchants/useMerchant';
import { VolumeProgressBar } from './VolumeProgressBar';
import { AddWalletDialog } from './AddWalletDialog';
import { Card, CardHeader, CardTitle, CardDescription, CardContent } from '@/components/base/card/card';
import { Button } from '@/components/base/buttons/button';
import { Chip, type ChipColor } from '@/components/base/badges/chip';
import { StatusDot } from '@/components/base/badges/status-dot';
import { Switch } from '@/components/base/switch/switch';
import { Skeleton } from '@/components/base/skeleton/skeleton';
import { Notification } from '@/components/base/notification/notification';
import { toast } from '@/components/base/toast/toast';
import { MFS_METADATA, formatBDT, formatDate } from '@/shared/utils/format';
import { cx } from '@/utils/cx';
import {
  RiAddLine,
  RiSmartphoneLine,
  RiFileCopyLine,
  RiCheckLine,
  RiEditLine,
  RiStarFill,
  RiStarLine,
  RiFlashlightLine,
  RiErrorWarningLine,
  RiDeleteBinLine,
  RiBatteryLine,
  RiSimCard2Line,
} from '@remixicon/react';

const PLACEHOLDER_WALLET_NUMBERS = new Set(['01700000000', '01800000000']);

function isPlaceholderWallet(wallet: Wallet): boolean {
  return Boolean(wallet.isPlaceholder) || PLACEHOLDER_WALLET_NUMBERS.has(wallet.walletNumber.trim());
}

function resolveRotationState(wallet: Wallet): WalletRotationState {
  if (wallet.rotationState) return wallet.rotationState;
  if (!wallet.isActive) return 'DISABLED';
  const hardLimit = wallet.monthlyVolumeLimit > 0 ? wallet.monthlyVolumeLimit : 300000;
  const safeLimit = wallet.safeVolumeLimit > 0 ? wallet.safeVolumeLimit : 250000;
  if (wallet.currentMonthVolume >= hardLimit) return 'HARD_LIMIT_REACHED';
  if (wallet.deviceOnline === false) return 'DEVICE_OFFLINE';
  if (wallet.currentMonthVolume >= safeLimit) return 'SAFE_LIMIT_OVERFLOW';
  return wallet.isPrimary ? 'ACTIVE_PRIMARY' : 'HEALTHY_STANDBY';
}

function RotationStateBadge({ state }: { state: WalletRotationState }) {
  switch (state) {
    case 'ACTIVE_PRIMARY':
      return (
        <Chip variant="bold" color="lime" className="gap-1.5">
          <StatusDot color="green" />
          <span>Primary route</span>
        </Chip>
      );
    case 'HEALTHY_STANDBY':
      return (
        <Chip variant="bold" color="neutral">
          Standby
        </Chip>
      );
    case 'SAFE_LIMIT_OVERFLOW':
      return (
        <Chip variant="bold" color="yellow" className="gap-1">
          <RiFlashlightLine className="size-3.5 shrink-0" aria-hidden />
          <span>250k overflow</span>
        </Chip>
      );
    case 'HARD_LIMIT_REACHED':
      return (
        <Chip variant="bold" color="rose">
          300k hard limit
        </Chip>
      );
    case 'DEVICE_OFFLINE':
      return (
        <Chip variant="bold" color="orange" className="gap-1.5">
          <StatusDot color="yellow" />
          <span>Device offline</span>
        </Chip>
      );
    case 'DISABLED':
    default:
      return (
        <Chip variant="bold" color="neutral">
          Disabled
        </Chip>
      );
  }
}

export function WalletManager() {
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingWallet, setEditingWallet] = useState<Wallet | null>(null);
  const [copiedNumber, setCopiedNumber] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const { data: merchantProfile } = useMerchant();
  const { data: overview, isLoading } = useWalletsOverview();
  const toggleMutation = useToggleWalletStatusMutation();
  const setPrimaryMutation = useSetPrimaryWalletMutation();
  const deleteMutation = useDeleteWalletMutation();

  const wallets = overview?.wallets ?? [];
  const devices = overview?.devices ?? [];
  const numberHistory = overview?.numberHistory ?? [];
  const summary = overview?.summary;

  const placeholderWallets = wallets.filter((w) => isPlaceholderWallet(w));
  const activeRealWalletCount = wallets.filter(
    (w) => w.isActive && !isPlaceholderWallet(w)
  ).length;
  const hasPlaceholderWallets = placeholderWallets.length > 0;
  const showReadinessWarning = !isLoading && (activeRealWalletCount === 0 || hasPlaceholderWallets);
  const isWebhookSyncing =
    merchantProfile?.accountMode === 'WEBHOOK_CONNECTED' &&
    !merchantProfile?.ignoreStorefrontSync;

  const handleCopy = (num: string) => {
    navigator.clipboard.writeText(num);
    setCopiedNumber(num);
    toast.success('Wallet number copied', { description: num });
    setTimeout(() => setCopiedNumber(null), 1800);
  };

  const handleToggleActive = (id: string, currentStatus: boolean) => {
    if (toggleMutation.isPending) return;
    toggleMutation.mutate(
      { id, isActive: !currentStatus },
      {
        onSuccess: () => {
          toast.success(currentStatus ? 'SIM disabled' : 'SIM activated');
        },
        onError: () => {
          toast.error('Failed to update SIM status');
        },
      }
    );
  };

  const handleSetPrimary = (wallet: Wallet) => {
    if (setPrimaryMutation.isPending) return;
    const metaName = MFS_METADATA[wallet.provider]?.name ?? wallet.provider;
    setPrimaryMutation.mutate(wallet.id, {
      onSuccess: () => {
        toast.success('Primary SIM updated', {
          description: `${metaName} (${wallet.walletNumber}) is now the primary route.`,
        });
      },
      onError: (err: unknown) => {
        const message = err instanceof Error ? err.message : 'Failed to promote SIM';
        toast.error(message);
      },
    });
  };

  const handleConfirmDelete = (wallet: Wallet) => {
    if (deleteMutation.isPending) return;
    const metaName = MFS_METADATA[wallet.provider]?.name ?? wallet.provider;
    deleteMutation.mutate(wallet.id, {
      onSuccess: () => {
        setConfirmDeleteId(null);
        toast.success('SIM removed', {
          description: `${metaName} (${wallet.walletNumber}) was removed from the active pool. Its transaction history remains preserved below.`,
        });
      },
      onError: (err: unknown) => {
        const message = err instanceof Error ? err.message : 'Failed to remove SIM';
        toast.error(message);
      },
    });
  };

  const onlineDeviceCount = summary?.onlineDeviceCount ?? devices.filter((d) => d.isOnline).length;
  const totalDeviceCount = summary?.totalDeviceCount ?? devices.length;

  return (
    <div className="w-full space-y-6">
      {/* Top Banner & Add Action */}
      <Card>
        <CardContent className="flex flex-col justify-between gap-4 pt-5 sm:flex-row sm:items-center sm:pt-6">
          <div className="flex items-start gap-3.5 min-w-0">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-border-button-default bg-background-secondary-default text-foreground-icon-primary">
              <RiSmartphoneLine className="size-5" aria-hidden />
            </div>
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-title-2-medium text-text-primary">
                  MFS SIM Rotation Pool
                </h2>
                {merchantProfile && (
                  <Chip variant="caption" color={isWebhookSyncing ? 'cyan' : 'soft'}>
                    {isWebhookSyncing ? 'Syncs with connected website' : 'Personal Hub setup'}
                  </Chip>
                )}
              </div>
              <p className="text-body-regular text-text-secondary">
                Automatic standby rotation across bKash, Nagad, Rocket, Upay, and Cellfin at ৳250k safe / ৳300k hard cap.
              </p>
            </div>
          </div>

          <Button
            variant="primary"
            size="small"
            onClick={() => {
              setEditingWallet(null);
              setIsAddOpen(true);
            }}
            leadingIcon={RiAddLine}
            className="min-h-11 sm:min-h-10 shrink-0"
          >
            Add new SIM
          </Button>
        </CardContent>
      </Card>

      {/* Connected Verifier Devices Strip */}
      <Card>
        <CardContent className="space-y-3.5 pt-5 sm:pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-body-medium text-text-primary">
                Connected verifier devices
              </span>
              <Chip
                variant="caption"
                color={onlineDeviceCount > 0 ? 'lime' : 'yellow'}
                className="gap-1.5"
              >
                <StatusDot color={onlineDeviceCount > 0 ? 'green' : 'yellow'} />
                <span className="tabular-nums">
                  {onlineDeviceCount}/{totalDeviceCount} online
                </span>
              </Chip>
            </div>

            {summary && (summary.overflowWarningCount > 0 || summary.hardLimitReachedCount > 0) && (
              <div className="flex flex-wrap items-center gap-2">
                {summary.overflowWarningCount > 0 && (
                  <Chip variant="caption" color="yellow" className="tabular-nums">
                    {summary.overflowWarningCount} in 250k overflow
                  </Chip>
                )}
                {summary.hardLimitReachedCount > 0 && (
                  <Chip variant="caption" color="rose" className="tabular-nums">
                    {summary.hardLimitReachedCount} at 300k cap
                  </Chip>
                )}
              </div>
            )}
          </div>

          {isLoading ? (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {Array.from({ length: 2 }, (_, idx) => (
                <Skeleton key={idx} className="h-[76px] w-full rounded-2xl" />
              ))}
            </div>
          ) : devices.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border-button-default bg-background-secondary-default px-4 py-3 text-caption-1-regular text-text-secondary">
              No companion Android verifier devices paired yet. Pair a phone in Device Pairing QR to monitor battery and SIM slots live.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
              {devices.map((device) => (
                <div
                  key={device.id}
                  className="flex flex-col gap-2 rounded-2xl border border-separator-border bg-background-secondary-default p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <StatusDot color={device.isOnline ? 'green' : 'yellow'} />
                      <span className="truncate text-body-medium text-text-primary">
                        {device.deviceName}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 text-caption-2-medium text-text-secondary tabular-nums">
                      <RiBatteryLine className="size-3.5 text-foreground-icon-secondary" aria-hidden />
                      <span>{device.batteryLevel != null ? `${device.batteryLevel}%` : '—'}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {device.simSlots.length > 0 ? (
                      device.simSlots.map((slot) => (
                        <Chip
                          key={`${device.id}-sim-${slot.slotIndex}`}
                          variant="caption"
                          color="soft"
                          className="gap-1 border border-separator-border"
                        >
                          <RiSimCard2Line className="size-3 text-foreground-icon-secondary" aria-hidden />
                          <span>
                            SIM {slot.slotIndex}
                            {slot.carrierName ? ` · ${slot.carrierName}` : ''}
                          </span>
                        </Chip>
                      ))
                    ) : (
                      <span className="text-caption-2-medium text-text-tertiary">
                        SIM slots awaiting telemetry
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {showReadinessWarning && (
        <Notification
          status={hasPlaceholderWallets ? 'error' : 'information'}
          icon={RiErrorWarningLine}
          dismissible={false}
          title={
            hasPlaceholderWallets
              ? activeRealWalletCount === 0
                ? 'Placeholder SIM wallets detected — no active real MFS numbers'
                : 'Placeholder SIM wallet detected'
              : 'Add your MFS receiving number'
          }
          description={
            hasPlaceholderWallets
              ? 'Placeholder numbers (01700000000 / 01800000000) cannot receive payments. Edit or replace them with your real MFS SIM numbers to start receiving payments.'
              : 'Add your MFS receiving number to activate Payment Links & checkout.'
          }
          actions={[
            {
              label: hasPlaceholderWallets ? 'Add real SIM' : 'Add MFS number',
              onClick: () => {
                setEditingWallet(null);
                setIsAddOpen(true);
              },
              variant: 'primary',
            },
          ]}
          className={hasPlaceholderWallets ? undefined : 'shadow-none'}
        />
      )}

      {/* Grid of SIM Wallets */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {isLoading ? (
          Array.from({ length: 3 }, (_, index) => (
            <Skeleton key={index} className="h-[296px] w-full rounded-3xl" />
          ))
        ) : wallets.length === 0 ? (
          <Card className="col-span-full border-dashed">
            <CardContent className="py-12 text-center text-body-regular text-text-secondary">
              Add your MFS receiving number to activate Payment Links &amp; checkout.
            </CardContent>
          </Card>
        ) : (
          wallets.map((wallet) => {
            const meta = MFS_METADATA[wallet.provider] || {
              name: wallet.provider,
              color: 'var(--color-text-secondary)',
              hoverColor: 'var(--color-text-primary)',
              bgSoft: 'var(--color-background-secondary-default)',
              textClass: 'text-text-primary',
              borderClass: 'border-border-button-default',
            };
            const rotationState = resolveRotationState(wallet);
            const isPlaceholder = isPlaceholderWallet(wallet);
            const canSetPrimary =
              !wallet.isPrimary &&
              wallet.isActive &&
              rotationState !== 'HARD_LIMIT_REACHED';
            const canRemove = !wallet.isPrimary || !wallet.isActive;
            const isConfirmingDelete = confirmDeleteId === wallet.id;

            const deviceBadgeColor: ChipColor = wallet.deviceName
              ? wallet.deviceOnline === false
                ? 'orange'
                : 'blue'
              : 'soft';

            return (
              <Card
                key={wallet.id}
                variant={wallet.isActive ? 'default' : 'inset'}
                className={cx('hover:border-border-button-hover', !wallet.isActive && 'opacity-75')}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className="flex size-8 shrink-0 items-center justify-center rounded-lg text-caption-1-semibold text-text-white shadow-xs"
                        style={{ backgroundColor: meta.color }}
                      >
                        {wallet.provider.slice(0, 1)}
                      </div>
                      <div className="min-w-0">
                        <CardTitle className="flex items-center gap-1.5 text-headline-medium">
                          <span className="truncate">{meta.name}</span>
                          {wallet.isPrimary && (
                            <span title="Primary active SIM" className="inline-flex shrink-0 text-status-yellow-text">
                              <RiStarFill className="size-4" aria-hidden />
                            </span>
                          )}
                        </CardTitle>
                        <CardDescription className="truncate text-caption-1-regular">
                          {wallet.label
                            ? `${wallet.label} · ${wallet.accountType}`
                            : `${wallet.accountType} account`}
                        </CardDescription>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-caption-2-medium text-text-tertiary">
                        {wallet.isActive ? 'Active' : 'Disabled'}
                      </span>
                      <Switch
                        size="sm"
                        isSelected={wallet.isActive}
                        onChange={() => handleToggleActive(wallet.id, wallet.isActive)}
                        aria-label={`Toggle ${meta.name} ${wallet.walletNumber}`}
                      />
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-4">
                  {/* Linked Device Badge */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Chip variant="caption" color={deviceBadgeColor} className="gap-1.5">
                      {wallet.deviceName ? (
                        <>
                          <StatusDot color={wallet.deviceOnline === false ? 'yellow' : 'green'} />
                          <span>
                            {wallet.deviceName}
                            {wallet.simSlotIndex != null ? ` · SIM ${wallet.simSlotIndex}` : ''}
                          </span>
                        </>
                      ) : (
                        <>
                          <RiSmartphoneLine className="size-3.5 shrink-0" aria-hidden />
                          <span>Any online device</span>
                        </>
                      )}
                    </Chip>

                    {isPlaceholder && (
                      <Chip variant="caption" color="orange">
                        Placeholder
                      </Chip>
                    )}
                  </div>

                  {/* Phone Number Box */}
                  <div className="flex items-center justify-between rounded-xl border border-separator-border bg-background-secondary-default px-3 py-2.5">
                    <span className="font-mono text-title-3-semibold text-text-primary tabular-nums tnum">
                      {wallet.walletNumber}
                    </span>
                    <div className="flex items-center gap-1">
                      <Button
                        variant="ghost"
                        size="xs"
                        iconOnly
                        leadingIcon={RiEditLine}
                        aria-label={`Edit ${wallet.walletNumber}`}
                        onClick={() => {
                          setEditingWallet(wallet);
                          setIsAddOpen(true);
                        }}
                        className="text-foreground-icon-secondary"
                      />
                      <Button
                        variant="ghost"
                        size="xs"
                        iconOnly
                        leadingIcon={copiedNumber === wallet.walletNumber ? RiCheckLine : RiFileCopyLine}
                        aria-label={`Copy ${wallet.walletNumber}`}
                        onClick={() => handleCopy(wallet.walletNumber)}
                        className={
                          copiedNumber === wallet.walletNumber
                            ? 'text-notification-success-foreground'
                            : 'text-foreground-icon-secondary'
                        }
                      />
                    </div>
                  </div>

                  {/* Volume Quota Progress */}
                  <VolumeProgressBar
                    currentVolume={wallet.currentMonthVolume}
                    safeLimit={wallet.safeVolumeLimit}
                    limitVolume={wallet.monthlyVolumeLimit}
                  />

                  {/* Badges & Quick Actions Footer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator-border pt-3">
                    <RotationStateBadge state={rotationState} />

                    <div className="flex items-center gap-1.5">
                      {!isConfirmingDelete && (
                        <Button
                          variant="secondary"
                          size="xs"
                          leadingIcon={RiEditLine}
                          onClick={() => {
                            setEditingWallet(wallet);
                            setIsAddOpen(true);
                          }}
                        >
                          Edit
                        </Button>
                      )}

                      {canSetPrimary && !isConfirmingDelete && (
                        <Button
                          variant="secondary"
                          size="xs"
                          leadingIcon={RiStarLine}
                          isLoading={setPrimaryMutation.isPending && setPrimaryMutation.variables === wallet.id}
                          onClick={() => handleSetPrimary(wallet)}
                        >
                          Set primary
                        </Button>
                      )}

                      {canRemove && (
                        isConfirmingDelete ? (
                          <div className="flex items-center gap-1">
                            <Button
                              variant="danger"
                              size="xs"
                              isLoading={deleteMutation.isPending && deleteMutation.variables === wallet.id}
                              onClick={() => handleConfirmDelete(wallet)}
                            >
                              Confirm
                            </Button>
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        ) : (
                          <Button
                            variant="ghost"
                            size="xs"
                            leadingIcon={RiDeleteBinLine}
                            onClick={() => setConfirmDeleteId(wallet.id)}
                          >
                            Remove
                          </Button>
                        )
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>

      {/* Permanent Receiving Number History (includes deleted SIMs) */}
      {numberHistory.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle>Number Transaction History</CardTitle>
            <CardDescription>
              Cumulative totals recorded per receiving wallet number from the SMS ledger — preserved permanently even after a SIM number is removed.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-2">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-separator-border text-caption-1-medium text-text-secondary">
                    <th className="py-2.5 pr-4">Number</th>
                    <th className="py-2.5 px-3">Provider</th>
                    <th className="py-2.5 px-3">Pool Status</th>
                    <th className="py-2.5 px-3 text-right">Total Received</th>
                    <th className="py-2.5 px-3 text-right">Verified</th>
                    <th className="py-2.5 px-3 text-right">Txns</th>
                    <th className="py-2.5 pl-3 text-right">Last Received</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-separator-border">
                  {numberHistory.map((entry) => {
                    const meta = MFS_METADATA[entry.provider] || {
                      name: entry.provider,
                      color: 'var(--color-text-secondary)',
                      textClass: 'text-text-primary',
                      borderClass: 'border-border-button-default',
                    };
                    return (
                      <tr key={`${entry.provider}:${entry.walletNumber}`} className="hover:bg-background-secondary-default/50">
                        <td className="py-2.5 pr-4 font-mono font-medium text-text-primary tabular-nums whitespace-nowrap">
                          {entry.walletNumber}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={cx(
                              'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-caption-1-medium bg-background-secondary-default',
                              meta.borderClass,
                              meta.textClass,
                            )}
                          >
                            <span
                              aria-hidden
                              className="size-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: meta.color }}
                            />
                            <span>{meta.name}</span>
                          </span>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          {entry.isDeleted ? (
                            <Chip variant="caption" color="rose">
                              Deleted (History kept)
                            </Chip>
                          ) : (
                            <Chip variant="caption" color="lime">
                              Active in pool
                            </Chip>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono font-semibold text-text-primary tabular-nums whitespace-nowrap">
                          {formatBDT(entry.totalAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-text-secondary tabular-nums whitespace-nowrap">
                          {formatBDT(entry.verifiedAmount)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-text-secondary tabular-nums whitespace-nowrap">
                          {entry.verifiedCount}/{entry.transactionCount}
                        </td>
                        <td className="py-2.5 pl-3 text-right text-caption-1-regular text-text-secondary tabular-nums whitespace-nowrap">
                          {entry.lastReceivedAt ? formatDate(entry.lastReceivedAt) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      )}

      <AddWalletDialog
        isOpen={isAddOpen}
        onClose={() => {
          setIsAddOpen(false);
          setEditingWallet(null);
        }}
        walletToEdit={editingWallet}
      />
    </div>
  );
}
