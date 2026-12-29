import { z } from 'zod';
import {
  ACCOUNT_MODES,
  ACCOUNT_TYPES,
  ADMIN_ROLES,
  DEVICE_TYPES,
  MFS_PROVIDERS,
  MONITOR_ACCESS_MODES,
  USER_ROLES,
  VERIFICATION_MODES,
} from '../../db/schema';

const BANGLADESHI_PHONE_REGEX = /^01[3-9]\d{8,9}$/;

const optionalWebhookUrl = z
  .union([
    z.string().trim().url('A valid HTTPS/HTTP webhook URL is required'),
    z.literal(''),
  ])
  .optional()
  .default('');

const optionalBlankToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess((val) => (typeof val === 'string' && val.trim() === '' ? undefined : val), schema.optional());

export const verifyAdminKeySchema = z.object({
  adminKey: z.string().trim().min(1, 'Admin key is required'),
});

export const adminLoginSchema = z
  .object({
    email: optionalBlankToUndefined(
      z
        .string()
        .trim()
        .email('Valid email is required')
        .transform((v) => v.toLowerCase())
    ),
    password: optionalBlankToUndefined(z.string().min(1, 'Password is required')),
    adminKey: optionalBlankToUndefined(z.string().trim().min(1, 'Admin key is required')),
    deviceType: z.enum(DEVICE_TYPES).optional().default('WEB'),
    deviceName: optionalBlankToUndefined(z.string().trim().max(120)),
  })
  .refine((data) => Boolean(data.adminKey) || Boolean(data.email && data.password), {
    message: 'Provide either an adminKey or both email and password',
  });

export const impersonateProjectSchema = z.object({
  accessMode: z.enum(MONITOR_ACCESS_MODES).optional().default('READ_ONLY'),
  deviceType: z.enum(DEVICE_TYPES).optional().default('ANDROID'),
  ttlSeconds: z.number().int().min(300).max(3600).optional().default(900),
});

export const exitImpersonationSchema = z.object({
  impersonationSessionId: optionalBlankToUndefined(z.string().trim().min(3).max(128)),
  merchantId: optionalBlankToUndefined(z.string().trim().min(3).max(128)),
});

export const adminQueueQuerySchema = z.object({
  status: z
    .enum(['ALL', 'MANUAL_REVIEW_REQUIRED', 'WAITING_FOR_SMS'])
    .optional()
    .default('ALL'),
  merchantId: optionalBlankToUndefined(z.string().trim().min(3).max(128)),
});

export const bootstrapAdminSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Valid email is required')
    .transform((v) => v.toLowerCase()),
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
});

export const monitorScopeEntrySchema = z.object({
  merchantId: z.string().trim().min(1, 'Merchant ID is required'),
  canResolvePayments: z.boolean().default(false),
});

export const createAdminUserSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Valid email is required')
    .transform((v) => v.toLowerCase()),
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters'),
  password: optionalBlankToUndefined(z.string().min(8, 'Password must be at least 8 characters')),
  role: z.enum(ADMIN_ROLES).default('ADMIN_OPERATOR'),
  scopes: z.array(monitorScopeEntrySchema).max(200).optional(),
});

export const updateAdminScopesSchema = z.object({
  scopes: z.array(monitorScopeEntrySchema).max(200),
});

export const updateAdminUserSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').optional(),
  role: z.enum(ADMIN_ROLES).optional(),
  isActive: z.boolean().optional(),
  resetPassword: z
    .union([
      z.boolean(),
      z.string().min(8, 'Password must be at least 8 characters'),
    ])
    .optional(),
});

export const logoutAllAdminSchema = z.object({
  includeCurrent: z.boolean().optional().default(false),
});

export const initialWalletInputSchema = z.object({
  provider: z.enum(MFS_PROVIDERS),
  walletNumber: z
    .string()
    .trim()
    .regex(BANGLADESHI_PHONE_REGEX, 'Must be a valid 11 or 12-digit Bangladeshi mobile number starting with 01'),
  accountType: z.enum(ACCOUNT_TYPES).optional().default('PERSONAL'),
  label: z.string().trim().max(60).optional().nullable(),
  isPrimary: z.boolean().optional(),
});

export const createProjectSchema = z.object({
  id: optionalBlankToUndefined(
    z.string().trim().min(3, 'Project ID must be at least 3 characters').regex(/^[a-z0-9_-]+$/i, 'Alphanumeric project ID required')
  ),
  storeName: z.string().trim().min(2, 'Store name must be at least 2 characters'),
  slug: optionalBlankToUndefined(
    z
      .string()
      .trim()
      .min(2, 'Slug must be at least 2 characters')
      .max(48)
      .regex(/^[a-z0-9-]+$/i, 'Slug may only contain letters, numbers, and hyphens')
      .transform((v) => v.toLowerCase())
  ),
  webhookUrl: optionalWebhookUrl,
  gracePeriodMinutes: z.number().int().min(5).max(1440).default(1440),
  accountMode: z.enum(ACCOUNT_MODES).default('WEBHOOK_CONNECTED'),
  verificationMode: z.enum(VERIFICATION_MODES).default('AUTO'),
  ignoreStorefrontSync: z.boolean().optional(),
  initialWallets: z.array(initialWalletInputSchema).max(10).optional(),
  createStarterPaymentLink: z.boolean().optional(),
  starterLinkTitle: optionalBlankToUndefined(z.string().trim().min(2).max(160)),
  starterLinkAmountType: z.enum(['FIXED', 'OPEN']).default('OPEN'),
  starterLinkAmount: z.number().positive().optional(),
  ownerEmail: optionalBlankToUndefined(
    z
      .string()
      .trim()
      .email('Valid owner email is required')
      .transform((v) => v.toLowerCase())
  ),
  ownerPassword: optionalBlankToUndefined(z.string().min(6, 'Owner password must be at least 6 characters')),
  ownerName: optionalBlankToUndefined(z.string().trim().min(2, 'Owner name must be at least 2 characters')),
});

export const updateProjectSchema = z.object({
  storeName: z.string().trim().min(2).optional(),
  slug: optionalBlankToUndefined(
    z
      .string()
      .trim()
      .min(2)
      .max(48)
      .regex(/^[a-z0-9-]+$/i, 'Slug may only contain letters, numbers, and hyphens')
      .transform((v) => v.toLowerCase())
  ),
  webhookUrl: z.union([z.string().trim().url('Must be a valid HTTP/HTTPS URL'), z.literal('')]).optional(),
  gracePeriodMinutes: z.number().int().min(5).max(1440).optional(),
  isActive: z.boolean().optional(),
  accountMode: z.enum(ACCOUNT_MODES).optional(),
  verificationMode: z.enum(VERIFICATION_MODES).optional(),
  ignoreStorefrontSync: z.boolean().optional(),
  ecommerceEnabled: z.boolean().optional(),
});

export const createProjectUserSchema = z.object({
  email: z
    .string()
    .trim()
    .email('Valid user email is required')
    .transform((v) => v.toLowerCase()),
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').default('Merchant User'),
  password: z.string().min(6, 'Password must be at least 6 characters').optional(),
  role: z.enum(USER_ROLES).default('MERCHANT_STAFF'),
});

export const resetUserPasswordSchema = z.object({
  password: z.string().min(6, 'Password must be at least 6 characters').optional(),
});

export type CreateProjectDTO = z.infer<typeof createProjectSchema>;
export type UpdateProjectDTO = z.infer<typeof updateProjectSchema>;
export type CreateProjectUserDTO = z.infer<typeof createProjectUserSchema>;
export type ResetUserPasswordDTO = z.infer<typeof resetUserPasswordSchema>;
export type AdminLoginDTO = z.infer<typeof adminLoginSchema>;
export type ImpersonateProjectDTO = z.infer<typeof impersonateProjectSchema>;
export type ExitImpersonationDTO = z.infer<typeof exitImpersonationSchema>;
export type AdminQueueQueryDTO = z.infer<typeof adminQueueQuerySchema>;
export type BootstrapAdminDTO = z.infer<typeof bootstrapAdminSchema>;
export type CreateAdminUserDTO = z.infer<typeof createAdminUserSchema>;
export type UpdateAdminUserDTO = z.infer<typeof updateAdminUserSchema>;
export type MonitorScopeEntryDTO = z.infer<typeof monitorScopeEntrySchema>;
export type UpdateAdminScopesDTO = z.infer<typeof updateAdminScopesSchema>;
export type LogoutAllAdminDTO = z.infer<typeof logoutAllAdminSchema>;
