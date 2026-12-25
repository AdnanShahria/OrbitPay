import { useEffect, useState } from 'react';
import {
  RiCheckLine,
  RiErrorWarningLine,
  RiEyeLine,
  RiEyeOffLine,
  RiFileCopyLine,
  RiFolder3Line,
  RiKey2Line,
  RiRefreshLine,
  RiShieldKeyholeLine,
  RiStore2Line,
} from '@remixicon/react';
import { Chip } from '@/components/base/badges/chip';
import { Button } from '@/components/base/buttons/button';
import { Input } from '@/components/base/input/input';
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '@/components/base/modal/modal';
import { Skeleton } from '@/components/base/skeleton/skeleton';
import { toast } from '@/components/base/toast/toast';
import {
  type AdminProjectSummary,
  useAdminProjectCredentials,
  useAdminRotateProjectKeysMutation,
  useAdminRotateSubProjectKeysMutation,
} from './useAdmin';

interface ProjectCredentialsModalProps {
  project: AdminProjectSummary | null;
  onClose: () => void;
  onOpenInspect?: (project: AdminProjectSummary) => void;
}

function maskSecret(value: string, fallbackPrefix?: string | null): string {
  if (fallbackPrefix) return `${fallbackPrefix}••••••••••••••••`;
  if (value.length <= 12) return '••••••••••••••••';
  return `${value.slice(0, 10)}••••••••••••••••${value.slice(-4)}`;
}

export function ProjectCredentialsModal({
  project,
  onClose,
  onOpenInspect,
}: ProjectCredentialsModalProps) {
  const projectId = project?.id ?? null;
  const { data, isLoading, isError, error } = useAdminProjectCredentials(projectId);
  const rotateMerchantMutation = useAdminRotateProjectKeysMutation(projectId);
  const rotateSubProjectMutation = useAdminRotateSubProjectKeysMutation(projectId);

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({});
  const [confirmRotateKey, setConfirmRotateKey] = useState<string | null>(null);
  const [freshMerchantKeys, setFreshMerchantKeys] = useState<{
    apiKey?: string;
    webhookSecret?: string;
    publishableKey?: string;
  }>({});
  const [freshSubKeys, setFreshSubKeys] = useState<
    Record<string, { apiKey?: string; webhookSecret?: string; publishableKey?: string }>
  >({});

  useEffect(() => {
    setRevealedKeys({});
    setConfirmRotateKey(null);
    setFreshMerchantKeys({});
    setFreshSubKeys({});
    setCopiedKey(null);
  }, [projectId]);

  const handleCopy = (text: string, keyId: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(keyId);
    toast.success(`${label} copied to clipboard`);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const toggleReveal = (keyId: string) => {
    setRevealedKeys((prev) => ({ ...prev, [keyId]: !prev[keyId] }));
  };

  const handleRotateMerchantApiKey = async () => {
    if (rotateMerchantMutation.isPending) return;
    try {
      const res = await rotateMerchantMutation.mutateAsync('API_KEY');
      setFreshMerchantKeys((prev) => ({
        ...prev,
        apiKey: res.apiKey,
        publishableKey: res.publishableKey ?? prev.publishableKey,
      }));
      setRevealedKeys((prev) => ({ ...prev, 'mer-api': true }));
      setConfirmRotateKey(null);
      toast.success('New merchant API key generated');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to rotate API key');
    }
  };

  const handleRotateMerchantWebhookSecret = async () => {
    if (rotateMerchantMutation.isPending) return;
    try {
      const res = await rotateMerchantMutation.mutateAsync('WEBHOOK_SECRET');
      setFreshMerchantKeys((prev) => ({
        ...prev,
        webhookSecret: res.webhookSecret,
      }));
      setRevealedKeys((prev) => ({ ...prev, 'mer-whsec': true }));
      setConfirmRotateKey(null);
      toast.success('New webhook secret generated');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to rotate webhook secret');
    }
  };

  const handleRotateSubProjectApiKey = async (subProjectId: string, name: string) => {
    if (rotateSubProjectMutation.isPending) return;
    try {
      const res = await rotateSubProjectMutation.mutateAsync({
        subProjectId,
        target: 'api',
      });
      setFreshSubKeys((prev) => ({
        ...prev,
        [subProjectId]: {
          ...prev[subProjectId],
          apiKey: res.apiKey,
          publishableKey: res.publishableKey ?? prev[subProjectId]?.publishableKey,
        },
      }));
      setRevealedKeys((prev) => ({ ...prev, [`sp-api-${subProjectId}`]: true }));
      setConfirmRotateKey(null);
      toast.success(`New API key generated for ${name}`);
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to rotate project API key');
    }
  };

  const merchantId = data?.merchantId ?? project?.id ?? '';
  const merchantSlug = data?.slug ?? project?.slug ?? '';
  const merchantWebhookUrl = data?.webhookUrl ?? project?.webhookUrl ?? '';
  const merchantWebhookSecret =
    freshMerchantKeys.webhookSecret ?? data?.webhookSecret ?? project?.webhookSecret ?? '';
  const merchantApiKey = freshMerchantKeys.apiKey ?? data?.apiKey ?? null;
  const merchantApiKeyPrefix = data?.apiKeyPrefix ?? null;
  const merchantPublishableKey = freshMerchantKeys.publishableKey ?? data?.publishableKey ?? null;
  const subProjects = data?.subProjects ?? [];
  const baseUrl =
    typeof window !== 'undefined' ? window.location.origin : 'https://payment.orbitsaas.cloud';

  const buildEnvBlock = (opts: {
    projectId?: string;
    apiKey?: string | null;
    webhookSecret?: string;
  }) =>
    [
      `ORBIT_PAY_BASE_URL="${baseUrl}"`,
      `ORBIT_PAY_MERCHANT_ID="${merchantId}"`,
      `ORBIT_PAY_PROJECT_ID="${opts.projectId ?? ''}"`,
      `ORBIT_PAY_API_KEY="${opts.apiKey ?? ''}"`,
      `ORBIT_PAY_WEBHOOK_SECRET="${opts.webhookSecret ?? ''}"`,
    ].join('\n');

  const renderCopyableRow = ({
    id,
    label,
    value,
    isSecret = false,
    placeholder,
    hint,
  }: {
    id: string;
    label: string;
    value: string;
    isSecret?: boolean;
    placeholder?: string;
    hint?: string;
  }) => {
    const isRevealed = Boolean(revealedKeys[id]);
    const displayValue = isSecret && !isRevealed && value ? maskSecret(value) : value;
    return (
      <div className="flex items-end gap-2">
        <Input
          label={label}
          isReadOnly
          value={displayValue}
          placeholder={placeholder}
          hint={hint}
          className="flex-1 min-w-0"
          inputClassName="font-mono text-caption-1-regular"
        />
        {isSecret && value && (
          <Button
            variant="secondary"
            size="medium"
            iconOnly
            onClick={() => toggleReveal(id)}
            leadingIcon={isRevealed ? RiEyeOffLine : RiEyeLine}
            aria-label={isRevealed ? `Hide ${label}` : `Show ${label}`}
            title={isRevealed ? `Hide ${label}` : `Show ${label}`}
          />
        )}
        <Button
          variant="secondary"
          size="medium"
          disabled={!value}
          onClick={() => handleCopy(value, id, label)}
          leadingIcon={copiedKey === id ? RiCheckLine : RiFileCopyLine}
        >
          {copiedKey === id ? 'Copied' : 'Copy'}
        </Button>
      </div>
    );
  };

  return (
    <Modal
      isOpen={project !== null}
      onOpenChange={(open) => !open && onClose()}
      size="lg"
    >
      {project && (
        <>
          <ModalHeader
            title={`Credentials: ${data?.storeName ?? project.storeName}`}
            description="Merchant ID, Project IDs, API keys, publishable keys, and HMAC webhook secrets for storefront integration."
            icon={RiShieldKeyholeLine}
          />
          <ModalBody className="space-y-5">
            {isError && (
              <div
                role="alert"
                className="rounded-xl border border-border-error-default/20 bg-notification-error-background px-3 py-2 text-caption-1-medium text-notification-error-foreground flex items-center gap-2"
              >
                <RiErrorWarningLine className="size-4 shrink-0" aria-hidden />
                <span>
                  {error instanceof Error
                    ? error.message
                    : 'Could not load full API keys and sub-project credentials.'}
                </span>
              </div>
            )}

            {/* Primary Merchant Credentials */}
            <section className="rounded-2xl border border-separator-border bg-background-secondary-default p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-body-medium text-text-primary flex items-center gap-2">
                  <RiStore2Line className="size-4 text-foreground-icon-secondary" aria-hidden />
                  <span>Merchant Credentials</span>
                </h4>
                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    size="xs"
                    leadingIcon={copiedKey === 'mer-env' ? RiCheckLine : RiFileCopyLine}
                    onClick={() =>
                      handleCopy(
                        buildEnvBlock({
                          apiKey: merchantApiKey,
                          webhookSecret: merchantWebhookSecret,
                        }),
                        'mer-env',
                        'Merchant .env block',
                      )
                    }
                  >
                    {copiedKey === 'mer-env' ? 'Copied' : 'Copy .env'}
                  </Button>
                  <Chip variant="caption" color={project.isActive ? 'lime' : 'neutral'}>
                    {project.isActive ? 'Active' : 'Paused'}
                  </Chip>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3">
                {renderCopyableRow({
                  id: 'mer-id',
                  label: 'Merchant ID (X-Merchant-Id)',
                  value: merchantId,
                })}

                {merchantSlug &&
                  renderCopyableRow({
                    id: 'mer-slug',
                    label: 'Merchant Slug (Also accepted as X-Merchant-Id)',
                    value: merchantSlug,
                  })}

                {/* Merchant API Key (sk_live_...) */}
                {isLoading ? (
                  <div className="space-y-1.5" aria-busy="true">
                    <Skeleton shape="text" className="h-3 w-36" />
                    <Skeleton shape="rect" className="h-10 w-full rounded-xl" />
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-end gap-2">
                      <Input
                        label="Merchant API Key (X-Merchant-Api-Key)"
                        isReadOnly
                        value={
                          merchantApiKey
                            ? revealedKeys['mer-api']
                              ? merchantApiKey
                              : maskSecret(merchantApiKey, merchantApiKeyPrefix)
                            : merchantApiKeyPrefix
                              ? `${merchantApiKeyPrefix}••••••••••••••••`
                              : 'Not generated yet'
                        }
                        hint={
                          merchantApiKey
                            ? undefined
                            : merchantApiKeyPrefix
                              ? 'Older key was stored as a one-way hash only. Click Rotate Key to create a viewable API key.'
                              : 'No API key exists for this merchant yet. Click Generate Key to create one.'
                        }
                        className="flex-1 min-w-0"
                        inputClassName="font-mono text-caption-1-regular"
                      />
                      {merchantApiKey && (
                        <>
                          <Button
                            variant="secondary"
                            size="medium"
                            iconOnly
                            onClick={() => toggleReveal('mer-api')}
                            leadingIcon={revealedKeys['mer-api'] ? RiEyeOffLine : RiEyeLine}
                            aria-label={revealedKeys['mer-api'] ? 'Hide API Key' : 'Show API Key'}
                            title={revealedKeys['mer-api'] ? 'Hide API Key' : 'Show API Key'}
                          />
                          <Button
                            variant="secondary"
                            size="medium"
                            onClick={() =>
                              handleCopy(merchantApiKey, 'mer-api', 'Merchant API Key')
                            }
                            leadingIcon={copiedKey === 'mer-api' ? RiCheckLine : RiFileCopyLine}
                          >
                            {copiedKey === 'mer-api' ? 'Copied' : 'Copy'}
                          </Button>
                        </>
                      )}
                      {!merchantApiKey && confirmRotateKey !== 'mer-api' && (
                        <Button
                          variant="primary"
                          size="medium"
                          leadingIcon={RiKey2Line}
                          onClick={() => {
                            if (merchantApiKeyPrefix) {
                              setConfirmRotateKey('mer-api');
                            } else {
                              void handleRotateMerchantApiKey();
                            }
                          }}
                          isLoading={rotateMerchantMutation.isPending}
                        >
                          {merchantApiKeyPrefix ? 'Rotate Key' : 'Generate Key'}
                        </Button>
                      )}
                    </div>

                    {merchantApiKey && confirmRotateKey !== 'mer-api' && (
                      <div className="flex justify-end">
                        <Button
                          variant="ghost"
                          size="xs"
                          leadingIcon={RiRefreshLine}
                          onClick={() => setConfirmRotateKey('mer-api')}
                        >
                          Rotate API Key
                        </Button>
                      </div>
                    )}

                    {confirmRotateKey === 'mer-api' && (
                      <div className="rounded-xl border border-border-error-default/25 bg-background-primary-default p-3 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-caption-2-regular text-text-secondary">
                          Generating a new key will immediately invalidate the previous API key.
                        </span>
                        <div className="flex items-center gap-1.5">
                          <Button
                            variant="ghost"
                            size="xs"
                            onClick={() => setConfirmRotateKey(null)}
                          >
                            Cancel
                          </Button>
                          <Button
                            variant="danger"
                            size="xs"
                            isLoading={rotateMerchantMutation.isPending}
                            onClick={handleRotateMerchantApiKey}
                          >
                            Confirm Rotate
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {merchantPublishableKey &&
                  renderCopyableRow({
                    id: 'mer-pk',
                    label: 'Publishable Key',
                    value: merchantPublishableKey,
                  })}

                {/* HMAC Webhook Secret */}
                <div className="space-y-2">
                  {renderCopyableRow({
                    id: 'mer-whsec',
                    label: 'HMAC Webhook Secret',
                    value: merchantWebhookSecret,
                    isSecret: true,
                  })}
                  {confirmRotateKey === 'mer-whsec' ? (
                    <div className="rounded-xl border border-border-error-default/25 bg-background-primary-default p-3 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-caption-2-regular text-text-secondary">
                        Rotating this secret requires updating webhook signature verification on the storefront.
                      </span>
                      <div className="flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="xs"
                          onClick={() => setConfirmRotateKey(null)}
                        >
                          Cancel
                        </Button>
                        <Button
                          variant="danger"
                          size="xs"
                          isLoading={rotateMerchantMutation.isPending}
                          onClick={handleRotateMerchantWebhookSecret}
                        >
                          Confirm Rotate
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex justify-end">
                      <Button
                        variant="ghost"
                        size="xs"
                        leadingIcon={RiRefreshLine}
                        onClick={() => setConfirmRotateKey('mer-whsec')}
                      >
                        Rotate Webhook Secret
                      </Button>
                    </div>
                  )}
                </div>

                {renderCopyableRow({
                  id: 'mer-whurl',
                  label: 'Storefront Callback URL',
                  value: merchantWebhookUrl,
                  placeholder: 'Not configured',
                })}
              </div>
            </section>

            {/* Sub-Project Credentials */}
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-body-medium text-text-primary flex items-center gap-2">
                  <RiFolder3Line className="size-4 text-foreground-icon-secondary" aria-hidden />
                  <span>Sub-Project IDs &amp; Scoped API Keys ({subProjects.length})</span>
                </h4>
                {onOpenInspect && (
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={() => {
                      onClose();
                      onOpenInspect(project);
                    }}
                  >
                    Manage in Inspect
                  </Button>
                )}
              </div>

              {isLoading ? (
                <div className="space-y-2" aria-busy="true">
                  <Skeleton shape="rect" className="h-28 w-full rounded-2xl" />
                </div>
              ) : subProjects.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-button-default p-4 text-center text-caption-1-regular text-text-secondary">
                  No sub-projects created under this merchant yet. Use the Merchant ID and API key above, or open <strong>Inspect</strong> to add sub-projects (<span className="font-mono">prj_...</span>).
                </div>
              ) : (
                <div className="space-y-3">
                  {subProjects.map((sp) => {
                    const fresh = freshSubKeys[sp.id];
                    const spApiKey = fresh?.apiKey ?? sp.apiKey;
                    const spWhSecret = fresh?.webhookSecret ?? sp.webhookSecret;
                    const spPubKey = fresh?.publishableKey ?? sp.publishableKey;
                    const spApiFieldId = `sp-api-${sp.id}`;
                    const spConfirmId = `sp-rotate-${sp.id}`;

                    return (
                      <div
                        key={sp.id}
                        className="rounded-2xl border border-border-button-default bg-background-primary-default p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="text-body-medium text-text-primary truncate">
                              {sp.name}
                            </span>
                            <Chip variant="caption" color={sp.isActive ? 'lime' : 'neutral'}>
                              {sp.isActive ? 'Active' : 'Paused'}
                            </Chip>
                            {sp.isDefault && (
                              <Chip variant="caption" color="cyan">
                                Default
                              </Chip>
                            )}
                            <Chip variant="caption" color="soft">
                              {sp.walletSelectionMode === 'SPECIFIC' ? 'Specific SIMs' : 'Common Pool'}
                            </Chip>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-caption-2-regular text-text-tertiary">
                              slug: {sp.slug}
                            </span>
                            <Button
                              variant="secondary"
                              size="xs"
                              leadingIcon={
                                copiedKey === `sp-env-${sp.id}` ? RiCheckLine : RiFileCopyLine
                              }
                              onClick={() =>
                                handleCopy(
                                  buildEnvBlock({
                                    projectId: sp.id,
                                    apiKey: spApiKey ?? merchantApiKey,
                                    webhookSecret: spWhSecret,
                                  }),
                                  `sp-env-${sp.id}`,
                                  `${sp.name} .env block`,
                                )
                              }
                            >
                              {copiedKey === `sp-env-${sp.id}` ? 'Copied' : 'Copy .env'}
                            </Button>
                          </div>
                        </div>

                        {renderCopyableRow({
                          id: `sp-id-${sp.id}`,
                          label: 'Project ID (X-Project-Id)',
                          value: sp.id,
                        })}

                        <div className="space-y-2">
                          <div className="flex items-end gap-2">
                            <Input
                              label="Project API Key (sk_proj_...)"
                              isReadOnly
                              value={
                                spApiKey
                                  ? revealedKeys[spApiFieldId]
                                    ? spApiKey
                                    : maskSecret(spApiKey, sp.apiKeyPrefix)
                                  : sp.apiKeyPrefix
                                    ? `${sp.apiKeyPrefix}••••••••••••••••`
                                    : 'Not generated yet'
                              }
                              hint={
                                spApiKey
                                  ? undefined
                                  : 'Older key was stored as a one-way hash only. Rotate to generate a viewable key.'
                              }
                              className="flex-1 min-w-0"
                              inputClassName="font-mono text-caption-1-regular"
                            />
                            {spApiKey && (
                              <>
                                <Button
                                  variant="secondary"
                                  size="medium"
                                  iconOnly
                                  onClick={() => toggleReveal(spApiFieldId)}
                                  leadingIcon={
                                    revealedKeys[spApiFieldId] ? RiEyeOffLine : RiEyeLine
                                  }
                                  aria-label={
                                    revealedKeys[spApiFieldId]
                                      ? `Hide API key for ${sp.name}`
                                      : `Show API key for ${sp.name}`
                                  }
                                />
                                <Button
                                  variant="secondary"
                                  size="medium"
                                  onClick={() =>
                                    handleCopy(spApiKey, spApiFieldId, `${sp.name} API Key`)
                                  }
                                  leadingIcon={
                                    copiedKey === spApiFieldId ? RiCheckLine : RiFileCopyLine
                                  }
                                >
                                  {copiedKey === spApiFieldId ? 'Copied' : 'Copy'}
                                </Button>
                              </>
                            )}
                            {!spApiKey && confirmRotateKey !== spConfirmId && (
                              <Button
                                variant="primary"
                                size="medium"
                                leadingIcon={RiKey2Line}
                                onClick={() => setConfirmRotateKey(spConfirmId)}
                              >
                                Rotate Key
                              </Button>
                            )}
                          </div>

                          {spApiKey && confirmRotateKey !== spConfirmId && (
                            <div className="flex justify-end">
                              <Button
                                variant="ghost"
                                size="xs"
                                leadingIcon={RiRefreshLine}
                                onClick={() => setConfirmRotateKey(spConfirmId)}
                              >
                                Rotate Project API Key
                              </Button>
                            </div>
                          )}

                          {confirmRotateKey === spConfirmId && (
                            <div className="rounded-xl border border-border-error-default/25 bg-background-secondary-default p-3 flex flex-wrap items-center justify-between gap-2">
                              <span className="text-caption-2-regular text-text-secondary">
                                Rotating replaces the active API key for <strong>{sp.name}</strong>.
                              </span>
                              <div className="flex items-center gap-1.5">
                                <Button
                                  variant="ghost"
                                  size="xs"
                                  onClick={() => setConfirmRotateKey(null)}
                                >
                                  Cancel
                                </Button>
                                <Button
                                  variant="danger"
                                  size="xs"
                                  isLoading={rotateSubProjectMutation.isPending}
                                  onClick={() => handleRotateSubProjectApiKey(sp.id, sp.name)}
                                >
                                  Confirm Rotate
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>

                        {spPubKey &&
                          renderCopyableRow({
                            id: `sp-pk-${sp.id}`,
                            label: 'Project Publishable Key',
                            value: spPubKey,
                          })}

                        {renderCopyableRow({
                          id: `sp-whsec-${sp.id}`,
                          label: 'Project Webhook Secret',
                          value: spWhSecret,
                          isSecret: true,
                        })}

                        {sp.webhookUrl &&
                          renderCopyableRow({
                            id: `sp-whurl-${sp.id}`,
                            label: 'Project Webhook URL',
                            value: sp.webhookUrl,
                          })}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </ModalBody>
          <ModalFooter>
            <Button variant="primary" size="medium" onClick={onClose}>
              Close
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  );
}
