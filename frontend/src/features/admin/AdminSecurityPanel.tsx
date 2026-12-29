import { useState, type FormEvent } from 'react';
import {
  RiAddLine,
  RiCheckLine,
  RiCheckboxCircleLine,
  RiCloseCircleLine,
  RiComputerLine,
  RiDatabase2Line,
  RiDeleteBinLine,
  RiEqualizerLine,
  RiErrorWarningLine,
  RiEyeLine,
  RiEyeOffLine,
  RiFileCopyLine,
  RiGlobalLine,
  RiHistoryLine,
  RiKey2Line,
  RiLock2Line,
  RiLogoutBoxRLine,
  RiMailLine,
  RiRefreshLine,
  RiShieldCheckLine,
  RiShieldKeyholeLine,
  RiShieldUserLine,
  RiSmartphoneLine,
  RiUserAddLine,
  RiUserLine,
} from '@remixicon/react';
import { Chip, type ChipColor } from '@/components/base/badges/chip';
import { StatusDot } from '@/components/base/badges/status-dot';
import { Button } from '@/components/base/buttons/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/base/card/card';
import { Checkbox } from '@/components/base/checkbox/checkbox';
import { Input, InputBase, TextField } from '@/components/base/input/input';
import { Label } from '@/components/base/input/label';
import {
  AlertDialog,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '@/components/base/modal/modal';
import { Select, SelectItem } from '@/components/base/select/select';
import { Skeleton } from '@/components/base/skeleton/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableColumn,
  TableHeader,
  TableRow,
} from '@/components/base/table/table';
import { toast } from '@/components/base/toast/toast';
import { cx } from '@/utils/cx';
import { formatDate } from '@/shared/utils/format';
import {
  type ActiveMonitorSessionInfo,
  type AdminAuthSessionInfo,
  type AdminMonitorScopeEntry,
  type AdminProjectSummary,
  type AdminSystemHealth,
  type AdminUserProfile,
  useAdminProjects,
  useAdminSecurityState,
  useBootstrapAdminMutation,
  useCreateAdminUserMutation,
  useEnsureAdminSchemaMutation,
  useRevokeAdminSessionMutation,
  useRevokeImpersonationMutation,
  useUpdateAdminScopesMutation,
  useUpdateAdminUserMutation,
} from './useAdmin';

type CreatableAdminRole = 'SUPER_ADMIN' | 'ADMIN_OPERATOR' | 'SUPPORT_MONITOR';

interface AdminSecurityPanelProps {
  admin: AdminUserProfile | null;
  session: AdminAuthSessionInfo | null;
  hasAdminUsersProp: boolean | null;
  systemHealth?: AdminSystemHealth;
  isHealthLoading: boolean;
  isLoggingOut: boolean;
  onLogout: () => Promise<void>;
  onLogoutAll: () => Promise<void>;
  onRefreshAuth: () => Promise<boolean>;
}

function generateStrongPassword(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*';
  const bytes = new Uint32Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => chars[b % chars.length]).join('');
}

function getSessionStatus(ses: {
  revokedAt?: string | null;
  expiresAt?: string;
}): {
  label: 'Active' | 'Revoked' | 'Expired';
  color: ChipColor;
} {
  if (ses.revokedAt) {
    return { label: 'Revoked', color: 'rose' };
  }
  if (ses.expiresAt && new Date(ses.expiresAt).getTime() <= Date.now()) {
    return { label: 'Expired', color: 'neutral' };
  }
  return { label: 'Active', color: 'lime' };
}

function getRoleChipColor(role: string | null | undefined): ChipColor {
  if (role === 'SUPER_ADMIN' || role === 'MASTER_ADMIN') return 'rose';
  if (role === 'SUPPORT_MONITOR') return 'yellow';
  return 'cyan';
}

function formatScopeSummary(
  role: string,
  scopes: AdminMonitorScopeEntry[],
): string {
  if (role !== 'SUPPORT_MONITOR') {
    return 'All projects';
  }
  if (scopes.length === 0) {
    return '0 projects';
  }
  const supportCount = scopes.filter((s) => s.canResolvePayments).length;
  const projectLabel =
    scopes.length === 1 ? '1 project' : `${scopes.length} projects`;
  if (supportCount === scopes.length) {
    return `${projectLabel} · Support`;
  }
  if (supportCount > 0) {
    return `${projectLabel} · ${supportCount} Support`;
  }
  return `${projectLabel} · Read-Only`;
}

interface MonitorScopeEditorProps {
  projects: AdminProjectSummary[];
  isLoading: boolean;
  scopes: AdminMonitorScopeEntry[];
  onChange: (next: AdminMonitorScopeEntry[]) => void;
}

function MonitorScopeEditor({
  projects,
  isLoading,
  scopes,
  onChange,
}: MonitorScopeEditorProps) {
  const scopeMap = new Map(scopes.map((s) => [s.merchantId, s.canResolvePayments]));
  const selectedCount = scopes.length;
  const supportCount = scopes.filter((s) => s.canResolvePayments).length;
  const allSupportEnabled = selectedCount > 0 && supportCount === selectedCount;
  const someSupportEnabled = supportCount > 0 && supportCount < selectedCount;

  const handleToggleProject = (merchantId: string, isSelected: boolean) => {
    if (isSelected) {
      if (scopeMap.has(merchantId)) return;
      onChange([...scopes, { merchantId, canResolvePayments: false }]);
    } else {
      onChange(scopes.filter((s) => s.merchantId !== merchantId));
    }
  };

  const handleToggleSupport = (merchantId: string, canResolvePayments: boolean) => {
    if (!scopeMap.has(merchantId)) {
      onChange([...scopes, { merchantId, canResolvePayments }]);
      return;
    }
    onChange(
      scopes.map((s) =>
        s.merchantId === merchantId ? { ...s, canResolvePayments } : s,
      ),
    );
  };

  const handleSelectAll = () => {
    onChange(
      projects.map((p) => ({
        merchantId: p.id,
        canResolvePayments: scopeMap.get(p.id) ?? false,
      })),
    );
  };

  const handleClearAll = () => {
    onChange([]);
  };

  const handleToggleAllSupport = (enable: boolean) => {
    onChange(scopes.map((s) => ({ ...s, canResolvePayments: enable })));
  };

  return (
    <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3.5 space-y-3">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-body-medium text-text-primary">
            Merchant Access &amp; Support Mode
          </span>
          <span className="text-caption-2-medium text-text-tertiary tabular-nums tnum">
            {selectedCount} selected · {supportCount} Support
          </span>
        </div>
        <p className="text-caption-2-regular text-text-tertiary">
          Choose which client projects this monitor can open. Merchants will not see monitor sessions.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="secondary"
            size="xs"
            disabled={isLoading || projects.length === 0}
            onClick={handleSelectAll}
          >
            Select All
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={selectedCount === 0}
            onClick={handleClearAll}
          >
            Clear All
          </Button>
        </div>

        <Checkbox
          size="sm"
          isSelected={allSupportEnabled}
          isIndeterminate={someSupportEnabled}
          isDisabled={selectedCount === 0}
          onChange={handleToggleAllSupport}
        >
          <span className="text-caption-1-medium text-text-secondary">
            Enable Support Mode on All
          </span>
        </Checkbox>
      </div>

      <div className="max-h-56 overflow-y-auto rounded-xl border border-separator-border bg-background-primary-default divide-y divide-separator-border">
        {isLoading ? (
          <div aria-busy="true" className="p-3 space-y-2">
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-9 w-full rounded-lg" />
          </div>
        ) : projects.length === 0 ? (
          <div className="p-4 text-center text-caption-1-regular text-text-tertiary">
            No client merchant projects available yet.
          </div>
        ) : (
          projects.map((proj) => {
            const isAssigned = scopeMap.has(proj.id);
            const canResolve = scopeMap.get(proj.id) ?? false;

            return (
              <div
                key={proj.id}
                className={cx(
                  'flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3 py-2.5 transition-colors',
                  isAssigned && 'bg-background-secondary-default',
                )}
              >
                <Checkbox
                  size="sm"
                  isSelected={isAssigned}
                  onChange={(checked) => handleToggleProject(proj.id, checked)}
                  className="min-w-0 flex-1"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-caption-1-medium text-text-primary truncate">
                      {proj.storeName}
                    </span>
                    {proj.slug && (
                      <span className="font-mono text-caption-2-regular text-text-tertiary truncate">
                        {proj.slug}
                      </span>
                    )}
                    {!proj.isActive && (
                      <Chip variant="caption" color="neutral" className="shrink-0">
                        Inactive
                      </Chip>
                    )}
                  </div>
                </Checkbox>

                <div className="flex items-center gap-2 shrink-0 pl-5 sm:pl-0">
                  {isAssigned && (
                    <Chip
                      variant="caption"
                      color={canResolve ? 'yellow' : 'neutral'}
                    >
                      {canResolve ? 'Support' : 'Read-Only'}
                    </Chip>
                  )}
                  <Checkbox
                    size="sm"
                    isSelected={canResolve}
                    isDisabled={!isAssigned}
                    onChange={(checked) => handleToggleSupport(proj.id, checked)}
                  >
                    <span
                      className={cx(
                        'text-caption-2-medium whitespace-nowrap',
                        isAssigned ? 'text-text-secondary' : 'text-text-tertiary',
                      )}
                    >
                      Support Mode
                    </span>
                  </Checkbox>
                </div>
              </div>
            );
          })
        )}
      </div>

      <p className="text-caption-2-regular text-text-tertiary">
        <span className="font-medium text-text-secondary">Support Mode</span> allows approving/rejecting stuck payments &amp; order actions. Leave unchecked for <span className="font-medium text-text-secondary">Read-Only</span> inspection only.
      </p>
    </div>
  );
}

export function AdminSecurityPanel({
  admin,
  session,
  hasAdminUsersProp,
  systemHealth,
  isHealthLoading,
  isLoggingOut,
  onLogout,
  onLogoutAll,
  onRefreshAuth,
}: AdminSecurityPanelProps) {
  const {
    data: security,
    isLoading: isSecurityLoading,
    isFetching: isSecurityFetching,
    refetch: refetchSecurity,
  } = useAdminSecurityState(true);

  const ensureSchemaMutation = useEnsureAdminSchemaMutation();
  const bootstrapMutation = useBootstrapAdminMutation();
  const revokeSessionMutation = useRevokeAdminSessionMutation();
  const revokeImpersonationMutation = useRevokeImpersonationMutation();
  const createUserMutation = useCreateAdminUserMutation();
  const updateUserMutation = useUpdateAdminUserMutation();
  const updateScopesMutation = useUpdateAdminScopesMutation();

  const { data: allProjects = [], isLoading: isProjectsLoading } = useAdminProjects(true);

  // Logout All confirmation
  const [isLogoutAllOpen, setIsLogoutAllOpen] = useState(false);

  // Bootstrap first admin state
  const [bootEmail, setBootEmail] = useState('');
  const [bootFullName, setBootFullName] = useState('');
  const [bootPassword, setBootPassword] = useState('');
  const [showBootPassword, setShowBootPassword] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  // Create Admin Modal state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [newEmail, setNewEmail] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<CreatableAdminRole>('ADMIN_OPERATOR');
  const [newScopes, setNewScopes] = useState<AdminMonitorScopeEntry[]>([]);
  const [newPassword, setNewPassword] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);

  // Manage Monitor Scopes Modal state
  const [scopesTarget, setScopesTarget] = useState<AdminUserProfile | null>(null);
  const [editingScopes, setEditingScopes] = useState<AdminMonitorScopeEntry[]>([]);
  const [scopesError, setScopesError] = useState<string | null>(null);

  // Track which live monitor row is currently revoking
  const [revokingMonitorId, setRevokingMonitorId] = useState<string | null>(null);

  // Revealed one-time password banner
  const [revealedSecret, setRevealedSecret] = useState<{
    email: string;
    password: string;
    title: string;
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);

  // Reset Password Modal state
  const [resetTarget, setResetTarget] = useState<AdminUserProfile | null>(null);
  const [resetPasswordInput, setResetPasswordInput] = useState('');

  const currentAdmin = security?.currentAdmin ?? admin;
  const currentSession = security?.currentSession ?? session;
  const hasAdminUsers = security?.hasAdminUsers ?? hasAdminUsersProp ?? false;
  const adminUsers = security?.adminUsers ?? [];
  const sessions = security?.sessions ?? [];
  const auditLogs = security?.auditLogs ?? [];
  const monitorScopesMap = security?.monitorScopes ?? {};
  const activeMonitors: ActiveMonitorSessionInfo[] = security?.activeMonitors ?? [];
  const activeMonitorCount =
    security?.activeMonitorCount ??
    activeMonitors.filter((m) => getSessionStatus(m).label === 'Active').length;

  const handleRepairSchema = async () => {
    try {
      await ensureSchemaMutation.mutateAsync();
      toast.success('D1 schema verified and repaired');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Schema repair failed');
    }
  };

  const handleBootstrap = async (e: FormEvent) => {
    e.preventDefault();
    if (bootstrapMutation.isPending) return;

    const cleanEmail = bootEmail.trim();
    const cleanName = bootFullName.trim() || 'Super Admin';
    if (!cleanEmail || bootPassword.length < 8) {
      setBootError('Enter a valid email and a password with at least 8 characters.');
      return;
    }

    setBootError(null);
    try {
      await bootstrapMutation.mutateAsync({
        email: cleanEmail,
        fullName: cleanName,
        password: bootPassword,
      });
      toast.success(`Super Admin account ${cleanEmail} bootstrapped`);
      setBootEmail('');
      setBootFullName('');
      setBootPassword('');
      await onRefreshAuth();
      await refetchSecurity();
    } catch (err: unknown) {
      setBootError(err instanceof Error ? err.message : 'Bootstrap failed');
    }
  };

  const handleCreateAdminUser = async (e: FormEvent) => {
    e.preventDefault();
    if (createUserMutation.isPending) return;

    const cleanEmail = newEmail.trim();
    const cleanName = newFullName.trim() || cleanEmail.split('@')[0] || 'Hub Admin';
    if (!cleanEmail || cleanName.length < 2) {
      setCreateError('Admin email address and name (min 2 chars) are required.');
      return;
    }

    setCreateError(null);
    try {
      const res = await createUserMutation.mutateAsync({
        email: cleanEmail,
        fullName: cleanName,
        role: newRole,
        password: newPassword.trim() || undefined,
        scopes: newRole === 'SUPPORT_MONITOR' ? newScopes : undefined,
      });
      const generated =
        res.temporaryPassword || res.generatedPassword || res.password || newPassword.trim();
      if (generated) {
        setRevealedSecret({
          email: res.user.email,
          password: generated,
          title: 'Admin Account Created',
        });
      }
      toast.success(`Created admin account ${res.user.email}`);
      setIsCreateModalOpen(false);
      setNewEmail('');
      setNewFullName('');
      setNewRole('ADMIN_OPERATOR');
      setNewScopes([]);
      setNewPassword('');
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : 'Failed to create admin account');
    }
  };

  const handleOpenScopesModal = (user: AdminUserProfile) => {
    const existingScopes = monitorScopesMap[user.id] ?? user.scopes ?? [];
    setScopesTarget(user);
    setEditingScopes(existingScopes.map((s) => ({ ...s })));
    setScopesError(null);
  };

  const handleSaveScopes = async (e: FormEvent) => {
    e.preventDefault();
    if (!scopesTarget || updateScopesMutation.isPending) return;

    setScopesError(null);
    try {
      await updateScopesMutation.mutateAsync({
        id: scopesTarget.id,
        scopes: editingScopes,
      });
      toast.success(`Updated merchant scopes for ${scopesTarget.email}`);
      setScopesTarget(null);
      setEditingScopes([]);
    } catch (err: unknown) {
      setScopesError(err instanceof Error ? err.message : 'Failed to update monitor scopes');
    }
  };

  const handleRevokeMonitor = async (impersonationSessionId: string) => {
    setRevokingMonitorId(impersonationSessionId);
    try {
      await revokeImpersonationMutation.mutateAsync(impersonationSessionId);
      toast.success('Live monitor session revoked');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to revoke monitor session');
    } finally {
      setRevokingMonitorId(null);
    }
  };

  const handleToggleUserActive = async (user: AdminUserProfile) => {
    try {
      await updateUserMutation.mutateAsync({
        id: user.id,
        updates: { isActive: !user.isActive },
      });
      toast.success(
        user.isActive ? `Disabled ${user.email}` : `Re-enabled ${user.email}`,
      );
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to update admin user');
    }
  };

  const handleConfirmResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!resetTarget || updateUserMutation.isPending) return;

    const nextPwd = resetPasswordInput.trim() || generateStrongPassword();
    if (nextPwd.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }

    try {
      const res = await updateUserMutation.mutateAsync({
        id: resetTarget.id,
        updates: { resetPassword: nextPwd },
      });
      const finalPwd =
        res.temporaryPassword || res.generatedPassword || res.password || nextPwd;
      setRevealedSecret({
        email: resetTarget.email,
        password: finalPwd,
        title: 'Admin Password Reset',
      });
      toast.success(`Password updated for ${resetTarget.email}`);
      setResetTarget(null);
      setResetPasswordInput('');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Password reset failed');
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    try {
      await revokeSessionMutation.mutateAsync(sessionId);
      toast.success('Admin session revoked');
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to revoke session');
    }
  };

  const handleCopyRevealed = () => {
    if (!revealedSecret) return;
    navigator.clipboard.writeText(
      `Email: ${revealedSecret.email}\nPassword: ${revealedSecret.password}`,
    );
    setCopiedSecret(true);
    toast.success('Admin credentials copied to clipboard');
    setTimeout(() => setCopiedSecret(false), 2000);
  };

  return (
    <div className="space-y-6">
      {/* One-time revealed password banner */}
      {revealedSecret && (
        <div className="rounded-2xl border border-separator-border bg-notification-success-background p-4 text-notification-success-foreground space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-body-medium">
              {revealedSecret.title} — Save Credentials Now
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="secondary"
                size="xs"
                leadingIcon={copiedSecret ? RiCheckLine : RiFileCopyLine}
                onClick={handleCopyRevealed}
              >
                {copiedSecret ? 'Copied' : 'Copy Email & Password'}
              </Button>
              <Button
                variant="ghost"
                size="xs"
                onClick={() => setRevealedSecret(null)}
              >
                Dismiss
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-caption-1-regular">
            <div>
              <span className="opacity-75 block text-caption-2-medium">Email</span>
              <span className="select-all">{revealedSecret.email}</span>
            </div>
            <div>
              <span className="opacity-75 block text-caption-2-medium">Password</span>
              <span className="select-all">{revealedSecret.password}</span>
            </div>
          </div>
        </div>
      )}

      {/* 1. Current Session & Quick Actions */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-button-default bg-background-secondary-default text-foreground-icon-primary">
                <RiShieldKeyholeLine className="size-4" aria-hidden />
              </span>
              <div>
                <CardTitle>Current Admin Session</CardTitle>
                <CardDescription>
                  Active Root Hub identity, token lifecycle, and emergency controls.
                </CardDescription>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="small"
                onClick={() => refetchSecurity()}
                isLoading={isSecurityFetching && !isSecurityLoading}
                leadingIcon={RiRefreshLine}
              >
                Refresh
              </Button>
              <Button
                variant="secondary"
                size="small"
                onClick={onLogout}
                isLoading={isLoggingOut}
                leadingIcon={RiLogoutBoxRLine}
              >
                Logout Current Session
              </Button>
              <Button
                variant="danger"
                size="small"
                onClick={() => setIsLogoutAllOpen(true)}
                leadingIcon={RiDeleteBinLine}
              >
                Logout Everywhere
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3.5 space-y-1">
              <span className="text-caption-2-medium text-text-tertiary block">
                Signed-In Identity
              </span>
              <span className="text-body-medium text-text-primary block truncate">
                {currentAdmin?.email || 'Master Security Key'}
              </span>
              <div className="flex items-center gap-1.5 pt-0.5">
                <Chip variant="caption" color="rose">
                  {currentAdmin?.role || 'MASTER_ADMIN'}
                </Chip>
              </div>
            </div>

            <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3.5 space-y-1">
              <span className="text-caption-2-medium text-text-tertiary block">
                Authentication Method
              </span>
              <span className="text-body-medium text-text-primary block">
                {currentSession?.authMethod === 'PASSWORD'
                  ? 'Password JWT'
                  : currentSession?.authMethod === 'MASTER_KEY'
                    ? 'Master Key JWT'
                    : currentAdmin?.id && currentAdmin.id !== 'master_admin'
                      ? 'Password JWT'
                      : 'Master Key'}
              </span>
              <span className="text-caption-2-regular text-text-tertiary block">
                HMAC-SHA256 D1 Session
              </span>
            </div>

            <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3.5 space-y-1">
              <span className="text-caption-2-medium text-text-tertiary block">
                Session ID
              </span>
              <span className="font-mono text-caption-1-medium text-text-primary block truncate">
                {currentSession?.id || 'Stateless Master Key'}
              </span>
              <span className="text-caption-2-regular text-text-tertiary block truncate">
                IP: {currentSession?.ipAddress || 'Edge verified'}
              </span>
            </div>

            <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3.5 space-y-1">
              <span className="text-caption-2-medium text-text-tertiary block">
                Session Expiry
              </span>
              <span className="text-caption-1-medium text-text-primary tabular-nums block">
                {currentSession?.expiresAt
                  ? formatDate(currentSession.expiresAt)
                  : '24h rolling'}
              </span>
              <span className="text-caption-2-regular text-text-tertiary block">
                Auto-revoked on logout
              </span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 2. System Health & D1 Schema Diagnostics */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-button-default bg-background-secondary-default text-foreground-icon-primary">
                <RiDatabase2Line className="size-4" aria-hidden />
              </span>
              <div>
                <CardTitle>System Health &amp; D1 Schema Diagnostics</CardTitle>
                <CardDescription>
                  Runtime bindings, Durable Objects, R2 storage, and D1 table integrity.
                </CardDescription>
              </div>
            </div>

            <Button
              variant="secondary"
              size="small"
              onClick={handleRepairSchema}
              isLoading={ensureSchemaMutation.isPending}
              leadingIcon={RiShieldCheckLine}
            >
              Verify &amp; Repair Schema
            </Button>
          </div>
        </CardHeader>

        <CardContent className="space-y-4">
          {isHealthLoading ? (
            <div aria-busy="true" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {[1, 2, 3, 4, 5].map((idx) => (
                <Skeleton key={idx} className="h-16 w-full rounded-2xl" />
              ))}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3 space-y-1">
                  <span className="text-caption-2-medium text-text-tertiary block">Environment</span>
                  <Chip
                    variant="caption"
                    color={systemHealth?.environment === 'production' ? 'cyan' : 'yellow'}
                  >
                    {systemHealth?.environment || 'unknown'}
                  </Chip>
                </div>

                <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3 space-y-1">
                  <span className="text-caption-2-medium text-text-tertiary block">R2 Bucket</span>
                  <Chip
                    variant="caption"
                    color={systemHealth?.r2Configured ? 'lime' : 'yellow'}
                    className="gap-1.5"
                  >
                    <StatusDot color={systemHealth?.r2Configured ? 'green' : 'yellow'} />
                    <span>{systemHealth?.r2Configured ? 'Bound' : 'Missing'}</span>
                  </Chip>
                </div>

                <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3 space-y-1">
                  <span className="text-caption-2-medium text-text-tertiary block">
                    Durable Object PUSH_HUB
                  </span>
                  <Chip
                    variant="caption"
                    color={systemHealth?.pushHubConfigured ? 'lime' : 'neutral'}
                    className="gap-1.5"
                  >
                    {systemHealth?.pushHubConfigured && <StatusDot color="green" />}
                    <span>{systemHealth?.pushHubConfigured ? 'Active' : 'Unbound'}</span>
                  </Chip>
                </div>

                <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3 space-y-1">
                  <span className="text-caption-2-medium text-text-tertiary block">FCM HTTP v1</span>
                  <Chip
                    variant="caption"
                    color={systemHealth?.fcmConfigured ? 'lime' : 'neutral'}
                  >
                    {systemHealth?.fcmConfigured ? 'Configured' : 'Optional / Off'}
                  </Chip>
                </div>

                <div className="rounded-2xl border border-separator-border bg-background-secondary-default p-3 space-y-1">
                  <span className="text-caption-2-medium text-text-tertiary block">SMS Simulator</span>
                  <Chip
                    variant="caption"
                    color={systemHealth?.simulatorEnabled ? 'yellow' : 'neutral'}
                  >
                    {systemHealth?.simulatorEnabled ? 'Dev Enabled' : 'Prod Locked'}
                  </Chip>
                </div>
              </div>

              {systemHealth?.tables && systemHealth.tables.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {systemHealth.tables.map((t) => (
                    <div
                      key={t.name}
                      className="rounded-xl border border-separator-border bg-background-primary-default px-3 py-2.5 flex items-center justify-between gap-2"
                    >
                      <span className="font-mono text-caption-2-medium text-text-primary truncate">
                        {t.name}
                      </span>
                      {t.exists ? (
                        <RiCheckboxCircleLine
                          className="size-4 text-status-lime-text shrink-0"
                          aria-label="Table present"
                        />
                      ) : (
                        <RiCloseCircleLine
                          className="size-4 text-status-rose-text shrink-0"
                          aria-label="Table missing"
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* 3. Bootstrap First Admin OR Admin Accounts Management */}
      {!hasAdminUsers ? (
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-button-default bg-background-secondary-default text-foreground-icon-primary">
                <RiUserAddLine className="size-4" aria-hidden />
              </span>
              <div>
                <CardTitle>Bootstrap First Super Admin Account</CardTitle>
                <CardDescription>
                  Create the first SUPER_ADMIN to sign in without exposing the Master Key.
                </CardDescription>
              </div>
            </div>
          </CardHeader>

          <CardContent>
            <form onSubmit={handleBootstrap} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Input
                  label="Super Admin Email"
                  type="email"
                  placeholder="founder@orbitsaas.cloud"
                  value={bootEmail}
                  onChange={setBootEmail}
                  leadingIcon={RiMailLine}
                  isRequired
                />
                <Input
                  label="Full Name"
                  placeholder="e.g. Adnan Rahman"
                  value={bootFullName}
                  onChange={setBootFullName}
                  leadingIcon={RiUserLine}
                />
              </div>

              <div className="flex flex-col sm:flex-row sm:items-end gap-2">
                <TextField
                  value={bootPassword}
                  onChange={setBootPassword}
                  isRequired
                  className="flex-1"
                >
                  {({ isRequired }) => (
                    <>
                      <Label isRequired={isRequired}>Password (min 8 chars)</Label>
                      <InputBase
                        type={showBootPassword ? 'text' : 'password'}
                        placeholder="Enter a strong password..."
                        leadingIcon={RiLock2Line}
                        className="font-mono"
                        trailingAddon={
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            iconOnly
                            leadingIcon={showBootPassword ? RiEyeOffLine : RiEyeLine}
                            aria-label={showBootPassword ? 'Hide password' : 'Show password'}
                            onClick={() => setShowBootPassword((p) => !p)}
                          />
                        }
                      />
                    </>
                  )}
                </TextField>

                <Button
                  type="button"
                  variant="secondary"
                  size="medium"
                  leadingIcon={RiRefreshLine}
                  onClick={() => {
                    setBootPassword(generateStrongPassword());
                    setShowBootPassword(true);
                  }}
                >
                  Generate
                </Button>

                <Button
                  type="submit"
                  variant="primary"
                  size="medium"
                  isLoading={bootstrapMutation.isPending}
                  leadingIcon={RiShieldCheckLine}
                >
                  Create Super Admin
                </Button>
              </div>

              {bootError && (
                <div
                  role="alert"
                  className="rounded-xl border border-border-error-default/20 bg-notification-error-background px-3 py-2 text-caption-1-medium text-notification-error-foreground flex items-center gap-2"
                >
                  <RiErrorWarningLine className="size-4 shrink-0" aria-hidden />
                  <span>{bootError}</span>
                </div>
              )}
            </form>
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-button-default bg-background-secondary-default text-foreground-icon-primary">
                  <RiShieldUserLine className="size-4" aria-hidden />
                </span>
                <div>
                  <CardTitle>Admin Accounts ({adminUsers.length})</CardTitle>
                  <CardDescription>
                    Manage SUPER_ADMIN, ADMIN_OPERATOR, and SUPPORT_MONITOR credentials for the ORBIT Central Hub.
                  </CardDescription>
                </div>
              </div>

              <Button
                variant="primary"
                size="small"
                onClick={() => {
                  setCreateError(null);
                  setNewRole('ADMIN_OPERATOR');
                  setNewScopes([]);
                  setIsCreateModalOpen(true);
                }}
                leadingIcon={RiAddLine}
              >
                Create Admin Account
              </Button>
            </div>
          </CardHeader>

          <CardContent className="p-0">
            {isSecurityLoading ? (
              <div aria-busy="true" className="p-5 space-y-3">
                <Skeleton className="h-12 w-full rounded-xl" />
                <Skeleton className="h-12 w-full rounded-xl" />
              </div>
            ) : adminUsers.length === 0 ? (
              <div className="p-6 text-center text-caption-1-regular text-text-secondary">
                No admin accounts found.
              </div>
            ) : (
              <Table aria-label="Admin accounts" size="sm">
                <TableHeader>
                  <TableColumn isRowHeader>Admin user</TableColumn>
                  <TableColumn>Role</TableColumn>
                  <TableColumn>Status</TableColumn>
                  <TableColumn>Last login</TableColumn>
                  <TableColumn className="text-end">Actions</TableColumn>
                </TableHeader>
                <TableBody>
                  {adminUsers.map((u) => {
                    const userScopes = monitorScopesMap[u.id] ?? u.scopes ?? [];
                    const isMonitor = u.role === 'SUPPORT_MONITOR';
                    return (
                      <TableRow key={u.id} id={u.id}>
                        <TableCell>
                          <div className="flex flex-col min-w-0">
                            <span title={u.email} className="text-body-medium text-text-primary truncate max-w-[200px]">
                              {u.email}
                            </span>
                            <span className="text-caption-2-regular text-text-tertiary truncate">
                              {u.fullName || 'Administrator'}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <div className="flex flex-col items-start gap-1">
                            <Chip
                              variant="caption"
                              color={getRoleChipColor(u.role)}
                            >
                              {u.role}
                            </Chip>
                            <span className="text-caption-2-regular text-text-tertiary whitespace-nowrap tabular-nums tnum">
                              {formatScopeSummary(u.role, userScopes)}
                            </span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <Chip
                            variant="bold"
                            color={u.isActive !== false ? 'lime' : 'neutral'}
                          >
                            {u.isActive !== false ? 'Active' : 'Disabled'}
                          </Chip>
                        </TableCell>
                        <TableCell className="text-caption-1-regular text-text-secondary whitespace-nowrap tabular-nums tnum">
                          {u.lastLoginAt ? formatDate(u.lastLoginAt) : 'Never'}
                        </TableCell>
                        <TableCell className="text-end">
                          <div className="shrink-0 flex items-center justify-end gap-1.5">
                            {isMonitor && (
                              <Button
                                variant="secondary"
                                size="xs"
                                leadingIcon={RiEqualizerLine}
                                onClick={() => handleOpenScopesModal(u)}
                              >
                                Scopes
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              size="xs"
                              onClick={() => handleToggleUserActive(u)}
                              isLoading={updateUserMutation.isPending}
                            >
                              {u.isActive !== false ? 'Disable' : 'Enable'}
                            </Button>
                            <Button
                              variant="secondary"
                              size="xs"
                              leadingIcon={RiKey2Line}
                              onClick={() => {
                                setResetTarget(u);
                                setResetPasswordInput('');
                              }}
                            >
                              Reset Password
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* 4. Live Active Monitors (Private to Super Admin) */}
      <Card>
        <CardHeader>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-button-default bg-background-secondary-default text-foreground-icon-primary">
                <RiEyeLine className="size-4" aria-hidden />
              </span>
              <div>
                <CardTitle className="tabular-nums tnum">
                  Live Active Monitors ({activeMonitorCount} active)
                </CardTitle>
                <CardDescription>
                  Invisible to merchants. Shows every admin/support monitor currently inspecting a client store.
                </CardDescription>
              </div>
            </div>

            {activeMonitorCount > 0 && (
              <Chip variant="caption" color="lime" className="gap-1.5 self-start sm:self-center">
                <StatusDot color="green" />
                <span className="tabular-nums tnum">{activeMonitorCount} live</span>
              </Chip>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {isSecurityLoading ? (
            <div aria-busy="true" className="p-5 space-y-3">
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="h-12 w-full rounded-xl" />
            </div>
          ) : activeMonitors.length === 0 ? (
            <div className="p-6 text-center text-caption-1-regular text-text-secondary">
              No active monitor sessions recorded. Merchant store inspections by admins or support monitors will appear here privately.
            </div>
          ) : (
            <Table aria-label="Live active monitors" size="sm">
              <TableHeader>
                <TableColumn isRowHeader>Status</TableColumn>
                <TableColumn>Monitor</TableColumn>
                <TableColumn>Target merchant</TableColumn>
                <TableColumn>Access mode</TableColumn>
                <TableColumn>Device</TableColumn>
                <TableColumn>IP address</TableColumn>
                <TableColumn>Expires</TableColumn>
                <TableColumn className="text-end">Action</TableColumn>
              </TableHeader>
              <TableBody>
                {activeMonitors.map((mon) => {
                  const statusMeta = getSessionStatus(mon);
                  const isActive = statusMeta.label === 'Active';
                  return (
                    <TableRow key={mon.id} id={mon.id}>
                      <TableCell>
                        <Chip
                          variant="bold"
                          color={statusMeta.color}
                          className="gap-1.5"
                        >
                          {isActive && <StatusDot color="green" />}
                          <span>{statusMeta.label}</span>
                        </Chip>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col items-start gap-0.5 min-w-0">
                          <span
                            title={mon.adminEmail || mon.adminUserId}
                            className="text-caption-1-medium text-text-primary truncate max-w-[180px]"
                          >
                            {mon.adminEmail || mon.adminUserId}
                          </span>
                          <Chip
                            variant="caption"
                            color={getRoleChipColor(mon.adminRole)}
                          >
                            {mon.adminRole || 'ADMIN'}
                          </Chip>
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col min-w-0">
                          <span
                            title={mon.merchantName || mon.targetMerchantId}
                            className="text-caption-1-medium text-text-primary truncate max-w-[180px]"
                          >
                            {mon.merchantName || mon.targetMerchantId}
                          </span>
                          <span className="font-mono text-caption-2-regular text-text-tertiary truncate max-w-[180px]">
                            {mon.merchantSlug || mon.targetMerchantId}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Chip
                          variant="caption"
                          color={mon.accessMode === 'SUPPORT' ? 'yellow' : 'cyan'}
                        >
                          {mon.accessMode}
                        </Chip>
                      </TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-1.5 text-caption-1-medium text-text-secondary whitespace-nowrap">
                          {mon.deviceType === 'ANDROID' ? (
                            <RiSmartphoneLine className="size-3.5 text-foreground-icon-primary" aria-hidden />
                          ) : (
                            <RiGlobalLine className="size-3.5 text-foreground-icon-primary" aria-hidden />
                          )}
                          <span>{mon.deviceType}</span>
                        </span>
                      </TableCell>
                      <TableCell className="font-mono text-caption-1-regular text-text-secondary whitespace-nowrap tabular-nums tnum">
                        {mon.ipAddress || '—'}
                      </TableCell>
                      <TableCell className="text-caption-1-regular text-text-secondary whitespace-nowrap tabular-nums tnum">
                        {mon.expiresAt ? formatDate(mon.expiresAt) : '—'}
                      </TableCell>
                      <TableCell className="text-end">
                        <div className="shrink-0 flex items-center justify-end">
                          {isActive ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              leadingIcon={RiDeleteBinLine}
                              className="text-text-destructive"
                              isLoading={
                                revokeImpersonationMutation.isPending &&
                                revokingMonitorId === mon.id
                              }
                              onClick={() => handleRevokeMonitor(mon.id)}
                            >
                              Revoke
                            </Button>
                          ) : (
                            <span className="text-caption-2-regular text-text-tertiary">
                              —
                            </span>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* 5. Active & Recent Admin Sessions */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-button-default bg-background-secondary-default text-foreground-icon-primary">
              <RiComputerLine className="size-4" aria-hidden />
            </span>
            <div>
              <CardTitle>Active &amp; Recent Admin Sessions ({sessions.length})</CardTitle>
              <CardDescription>
                Every admin JWT session is persisted in D1 and can be revoked instantaneously.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {isSecurityLoading ? (
            <div aria-busy="true" className="p-5 space-y-3">
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="h-12 w-full rounded-xl" />
            </div>
          ) : sessions.length === 0 ? (
            <div className="p-6 text-center text-caption-1-regular text-text-secondary">
              No admin sessions recorded yet.
            </div>
          ) : (
            <Table aria-label="Admin sessions" size="sm">
              <TableHeader>
                <TableColumn isRowHeader>Session ID</TableColumn>
                <TableColumn>Identity &amp; method</TableColumn>
                <TableColumn>Role</TableColumn>
                <TableColumn>IP address</TableColumn>
                <TableColumn>User agent</TableColumn>
                <TableColumn>Status</TableColumn>
                <TableColumn className="text-end">Action</TableColumn>
              </TableHeader>
              <TableBody>
                {sessions.map((ses) => {
                  const statusMeta = getSessionStatus(ses);
                  const isCurrent = currentSession?.id === ses.id;
                  return (
                    <TableRow key={ses.id} id={ses.id}>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <span
                            title={ses.id}
                            className="font-mono text-caption-1-medium text-text-primary truncate max-w-36"
                          >
                            {ses.id}
                          </span>
                          {isCurrent && (
                            <Chip variant="caption" color="cyan" className="shrink-0">
                              Current
                            </Chip>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-col min-w-0">
                          <span
                            title={ses.email || 'Master Key Session'}
                            className="text-caption-1-medium text-text-primary truncate max-w-[180px]"
                          >
                            {ses.email || 'Master Key Session'}
                          </span>
                          <span className="text-caption-2-regular text-text-tertiary whitespace-nowrap">
                            {ses.authMethod || 'JWT'}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Chip variant="caption" color="soft">
                          {ses.role || 'ADMIN'}
                        </Chip>
                      </TableCell>
                      <TableCell className="font-mono text-caption-1-regular text-text-secondary whitespace-nowrap tabular-nums tnum">
                        {ses.ipAddress || '—'}
                      </TableCell>
                      <TableCell>
                        <span
                          title={ses.userAgent || ''}
                          className="text-caption-2-regular text-text-tertiary block max-w-44 truncate"
                        >
                          {ses.userAgent || '—'}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Chip variant="bold" color={statusMeta.color}>
                          {statusMeta.label}
                        </Chip>
                      </TableCell>
                      <TableCell className="text-end">
                        <div className="shrink-0 flex items-center justify-end gap-1.5">
                          {statusMeta.label === 'Active' ? (
                            <Button
                              variant="ghost"
                              size="xs"
                              leadingIcon={RiDeleteBinLine}
                              className="text-text-destructive"
                              isLoading={revokeSessionMutation.isPending}
                              onClick={() => handleRevokeSession(ses.id)}
                            >
                              Revoke
                            </Button>
                          ) : (
                            <span className="text-caption-2-regular text-text-tertiary">
                              —
                            </span>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* 5. Admin Security Audit Log */}
      <Card>
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border-button-default bg-background-secondary-default text-foreground-icon-primary">
              <RiHistoryLine className="size-4" aria-hidden />
            </span>
            <div>
              <CardTitle>Admin Security Audit Log ({auditLogs.length})</CardTitle>
              <CardDescription>
                Immutable trail of admin sign-ins, logouts, account mutations, and destructive actions.
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {isSecurityLoading ? (
            <div aria-busy="true" className="p-5 space-y-3">
              <Skeleton className="h-10 w-full rounded-xl" />
              <Skeleton className="h-10 w-full rounded-xl" />
            </div>
          ) : auditLogs.length === 0 ? (
            <div className="p-6 text-center text-caption-1-regular text-text-secondary">
              No security audit events logged yet.
            </div>
          ) : (
            <Table aria-label="Admin security audit log" size="sm">
              <TableHeader>
                <TableColumn isRowHeader>Timestamp</TableColumn>
                <TableColumn>Action</TableColumn>
                <TableColumn>Actor</TableColumn>
                <TableColumn>Target</TableColumn>
                <TableColumn>IP address</TableColumn>
              </TableHeader>
              <TableBody>
                {auditLogs.map((log) => (
                    <TableRow key={log.id} id={log.id}>
                      <TableCell className="text-caption-1-regular text-text-secondary whitespace-nowrap tabular-nums tnum">
                        {formatDate(log.createdAt)}
                      </TableCell>
                      <TableCell>
                        <Chip
                          variant="caption"
                          color={
                            log.action.includes('FAILED') || log.action.includes('DELETE') || log.action.includes('REVOKE')
                              ? 'rose'
                              : log.action.includes('LOGIN') || log.action.includes('CREATE')
                                ? 'lime'
                                : 'neutral'
                          }
                        >
                          {log.action}
                        </Chip>
                      </TableCell>
                      <TableCell className="text-caption-1-medium text-text-primary">
                        <span
                          title={log.actorEmail || log.actorId || 'System'}
                          className="block truncate max-w-[180px]"
                        >
                          {log.actorEmail || log.actorId || 'System'}
                        </span>
                      </TableCell>
                      <TableCell className="font-mono text-caption-2-regular text-text-secondary">
                        <span
                          title={
                            log.targetId
                              ? `${log.targetType ? `${log.targetType}: ` : ''}${log.targetId}`
                              : log.targetType || '—'
                          }
                          className="block truncate max-w-[200px]"
                        >
                          {log.targetId
                            ? `${log.targetType ? `${log.targetType}: ` : ''}${log.targetId}`
                            : log.targetType || '—'}
                        </span>
                      </TableCell>
                      <TableCell className="font-mono text-caption-1-regular text-text-tertiary whitespace-nowrap tabular-nums tnum">
                        {log.ipAddress || '—'}
                      </TableCell>
                    </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Logout Everywhere Confirmation */}
      <AlertDialog
        isOpen={isLogoutAllOpen}
        onOpenChange={setIsLogoutAllOpen}
        variant="danger"
        title="Logout all admin sessions?"
        description="This immediately revokes every active Root Admin session across all browsers and devices, including your current session."
        confirmLabel="Revoke All & Logout"
        pendingLabel="Revoking..."
        onConfirm={onLogoutAll}
      />

      {/* Create Admin Account Modal */}
      <Modal
        isOpen={isCreateModalOpen}
        onOpenChange={(open) => !open && setIsCreateModalOpen(false)}
        size={newRole === 'SUPPORT_MONITOR' ? 'lg' : 'md'}
      >
        <form onSubmit={handleCreateAdminUser} className="flex min-h-0 flex-1 flex-col gap-4">
          <ModalHeader
            icon={RiUserAddLine}
            title="Create Admin Account"
            description="Provision a new administrator or scoped support monitor for the ORBIT Central Hub."
          />
          <ModalBody className="space-y-4">
            <Input
              label="Admin Email"
              type="email"
              placeholder="operator@orbitsaas.cloud"
              value={newEmail}
              onChange={setNewEmail}
              leadingIcon={RiMailLine}
              isRequired
            />
            <Input
              label="Full Name"
              placeholder="e.g. Ops Lead"
              value={newFullName}
              onChange={setNewFullName}
              leadingIcon={RiUserLine}
            />
            <Select
              label="Admin Role"
              selectedKey={newRole}
              onSelectionChange={(k) => {
                if (k != null) setNewRole(String(k) as CreatableAdminRole);
              }}
            >
              <SelectItem key="ADMIN_OPERATOR" id="ADMIN_OPERATOR" textValue="Admin Operator">
                ADMIN_OPERATOR
              </SelectItem>
              <SelectItem key="SUPPORT_MONITOR" id="SUPPORT_MONITOR" textValue="Support Monitor">
                SUPPORT_MONITOR
              </SelectItem>
              <SelectItem key="SUPER_ADMIN" id="SUPER_ADMIN" textValue="Super Admin">
                SUPER_ADMIN
              </SelectItem>
            </Select>
            {newRole === 'SUPPORT_MONITOR' && (
              <MonitorScopeEditor
                projects={allProjects}
                isLoading={isProjectsLoading}
                scopes={newScopes}
                onChange={setNewScopes}
              />
            )}
            <div className="flex items-end gap-2">
              <Input
                label="Password (Optional)"
                placeholder="Blank auto-generates strong password"
                value={newPassword}
                onChange={setNewPassword}
                leadingIcon={RiKey2Line}
                className="flex-1"
                inputClassName="font-mono"
              />
              <Button
                type="button"
                variant="secondary"
                size="medium"
                leadingIcon={RiRefreshLine}
                onClick={() => setNewPassword(generateStrongPassword())}
              >
                Generate
              </Button>
            </div>
            {createError && (
              <div
                role="alert"
                className="rounded-xl border border-border-error-default/20 bg-notification-error-background px-3 py-2 text-caption-1-medium text-notification-error-foreground flex items-center gap-2"
              >
                <RiErrorWarningLine className="size-4 shrink-0" aria-hidden />
                <span>{createError}</span>
              </div>
            )}
          </ModalBody>
          <ModalFooter>
            <Button
              type="button"
              variant="ghost"
              size="medium"
              onClick={() => setIsCreateModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="medium"
              isLoading={createUserMutation.isPending}
            >
              Create Account
            </Button>
          </ModalFooter>
        </form>
      </Modal>

      {/* Manage Monitor Access Modal */}
      <Modal
        isOpen={scopesTarget !== null}
        onOpenChange={(open) => {
          if (!open) {
            setScopesTarget(null);
            setScopesError(null);
          }
        }}
        size="lg"
      >
        {scopesTarget && (
          <form onSubmit={handleSaveScopes} className="flex min-h-0 flex-1 flex-col gap-4">
            <ModalHeader
              icon={RiEqualizerLine}
              title="Manage Monitor Access"
              description={`Configure assigned merchant projects and Support Mode permissions for ${scopesTarget.email}.`}
            />
            <ModalBody className="space-y-3">
              <MonitorScopeEditor
                projects={allProjects}
                isLoading={isProjectsLoading}
                scopes={editingScopes}
                onChange={setEditingScopes}
              />
              {scopesError && (
                <div
                  role="alert"
                  className="rounded-xl border border-border-error-default/20 bg-notification-error-background px-3 py-2 text-caption-1-medium text-notification-error-foreground flex items-center gap-2"
                >
                  <RiErrorWarningLine className="size-4 shrink-0" aria-hidden />
                  <span>{scopesError}</span>
                </div>
              )}
            </ModalBody>
            <ModalFooter>
              <Button
                type="button"
                variant="ghost"
                size="medium"
                onClick={() => {
                  setScopesTarget(null);
                  setScopesError(null);
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="medium"
                isLoading={updateScopesMutation.isPending}
              >
                Save Scopes
              </Button>
            </ModalFooter>
          </form>
        )}
      </Modal>

      {/* Reset Admin Password Modal */}
      <Modal
        isOpen={resetTarget !== null}
        onOpenChange={(open) => !open && setResetTarget(null)}
        size="sm"
      >
        {resetTarget && (
          <form onSubmit={handleConfirmResetPassword} className="flex min-h-0 flex-1 flex-col gap-4">
            <ModalHeader
              icon={RiKey2Line}
              title="Reset Admin Password"
              description={`Set a new password for ${resetTarget.email}.`}
            />
            <ModalBody className="space-y-3">
              <div className="flex items-end gap-2">
                <Input
                  label="New Password (Optional)"
                  placeholder="Blank auto-generates strong password"
                  value={resetPasswordInput}
                  onChange={setResetPasswordInput}
                  leadingIcon={RiLock2Line}
                  className="flex-1"
                  inputClassName="font-mono"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="medium"
                  leadingIcon={RiRefreshLine}
                  onClick={() => setResetPasswordInput(generateStrongPassword())}
                >
                  Generate
                </Button>
              </div>
            </ModalBody>
            <ModalFooter>
              <Button
                type="button"
                variant="ghost"
                size="medium"
                onClick={() => setResetTarget(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="medium"
                isLoading={updateUserMutation.isPending}
              >
                Update Password
              </Button>
            </ModalFooter>
          </form>
        )}
      </Modal>
    </div>
  );
}
