-- Idempotent runtime schema parity migration (0001-0007+ tables & safe indexes)
-- Note: SQLite does not support `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`; incremental column
-- additions on pre-existing tables continue to be reconciled via `ensureRuntimeSchema(db, { force: true })`.

CREATE TABLE IF NOT EXISTS `media_assets` (
	`id` text PRIMARY KEY NOT NULL,
	`merchant_id` text,
	`file_name` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`primary_provider` text NOT NULL,
	`storage_key` text NOT NULL,
	`public_url` text,
	`fallback_locations_json` text,
	`data_base64` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_media_merchant` ON `media_assets` (`merchant_id`,`created_at`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `router_kv_store` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`expires_at` integer,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `router_provider_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`channel` text NOT NULL,
	`selected_provider` text,
	`status` text NOT NULL,
	`fallback_triggered` integer DEFAULT 0 NOT NULL,
	`attempts_json` text NOT NULL,
	`latency_ms` integer NOT NULL,
	`caller_id` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_router_logs_channel` ON `router_provider_logs` (`channel`,`created_at`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `checkout_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`merchant_id` text NOT NULL,
	`project_id` text,
	`payment_intent_id` text,
	`vertical` text DEFAULT 'ecommerce' NOT NULL,
	`external_order_id` text NOT NULL,
	`customer_email` text NOT NULL,
	`base_amount` real NOT NULL,
	`unique_amount` real NOT NULL,
	`offset_cents` integer NOT NULL,
	`provider` text,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`display_json` text,
	`actions_json` text,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_checkout_active` ON `checkout_sessions` (`merchant_id`,`base_amount`,`status`,`expires_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_checkout_order` ON `checkout_sessions` (`merchant_id`,`external_order_id`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `merchant_users` (
	`id` text PRIMARY KEY NOT NULL,
	`merchant_id` text NOT NULL,
	`email` text NOT NULL,
	`full_name` text NOT NULL,
	`password_hash` text NOT NULL,
	`role` text DEFAULT 'MERCHANT_OWNER' NOT NULL,
	`is_active` integer DEFAULT 1 NOT NULL,
	`last_login_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `unique_merchant_user_email` ON `merchant_users` (`email`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_merchant_users_merchant` ON `merchant_users` (`merchant_id`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `auth_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`merchant_id` text NOT NULL,
	`device_type` text NOT NULL,
	`device_name` text,
	`ip_address` text,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `merchant_users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_auth_sessions_user` ON `auth_sessions` (`user_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_auth_sessions_merchant` ON `auth_sessions` (`merchant_id`,`revoked_at`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `merchant_devices` (
	`id` text PRIMARY KEY NOT NULL,
	`merchant_id` text NOT NULL,
	`user_id` text,
	`device_name` text NOT NULL,
	`device_key_hash` text NOT NULL,
	`fcm_token` text,
	`sim_slots_json` text,
	`battery_level` integer,
	`network_type` text,
	`app_version` text,
	`sms_permission` integer,
	`listener_enabled` integer,
	`last_seen_at` integer,
	`is_active` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `merchant_users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_merchant_devices_key` ON `merchant_devices` (`device_key_hash`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_merchant_devices_merchant` ON `merchant_devices` (`merchant_id`,`is_active`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `merchant_orders` (
	`id` text PRIMARY KEY NOT NULL,
	`merchant_id` text NOT NULL,
	`project_id` text,
	`payment_intent_id` text,
	`external_order_id` text NOT NULL,
	`customer_name` text,
	`customer_phone` text,
	`customer_email` text,
	`shipping_address` text,
	`items_summary` text,
	`payment_method` text DEFAULT 'ORBIT_MFS' NOT NULL,
	`payment_status` text DEFAULT 'UNPAID' NOT NULL,
	`order_status` text DEFAULT 'NEW' NOT NULL,
	`base_amount` real NOT NULL,
	`unique_amount` real,
	`paid_amount` real,
	`prepaid_amount` real DEFAULT 0 NOT NULL,
	`due_amount` real DEFAULT 0 NOT NULL,
	`trx_id` text,
	`match_type` text,
	`store_callback_url` text,
	`metadata_json` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `unique_merchant_order` ON `merchant_orders` (`merchant_id`,`external_order_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_merchant_orders_status` ON `merchant_orders` (`merchant_id`,`order_status`,`created_at`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `otp_codes` (
	`id` text PRIMARY KEY NOT NULL,
	`merchant_id` text,
	`purpose` text NOT NULL,
	`phone` text NOT NULL,
	`code_hash` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`provider` text,
	`expires_at` integer NOT NULL,
	`consumed_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_otp_phone` ON `otp_codes` (`phone`,`purpose`,`created_at`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `app_releases` (
	`id` text PRIMARY KEY NOT NULL,
	`platform` text DEFAULT 'ANDROID' NOT NULL,
	`version_code` integer NOT NULL,
	`version_name` text NOT NULL,
	`min_supported_version_code` integer DEFAULT 1 NOT NULL,
	`mandatory` integer DEFAULT 0 NOT NULL,
	`release_notes` text DEFAULT '' NOT NULL,
	`file_name` text NOT NULL,
	`r2_key` text NOT NULL,
	`sha256` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`is_active` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `unique_app_release_version` ON `app_releases` (`platform`,`version_code`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_app_releases_latest` ON `app_releases` (`platform`,`is_active`,`version_code`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `payment_intents` (
	`id` text PRIMARY KEY NOT NULL,
	`merchant_id` text NOT NULL,
	`project_id` text,
	`vertical` text DEFAULT 'ecommerce' NOT NULL,
	`external_ref_id` text NOT NULL,
	`verification_mode` text DEFAULT 'AUTO' NOT NULL,
	`status` text DEFAULT 'OPEN' NOT NULL,
	`base_amount` real NOT NULL,
	`unique_amount` real NOT NULL,
	`paid_amount` real,
	`provider` text,
	`trx_id` text,
	`sender_number` text,
	`receipt_asset_id` text,
	`receipt_url` text,
	`match_type` text,
	`trust_flag` text,
	`device_online_at_submit` integer,
	`sms_ledger_id` text,
	`sms_reconciliation_state` text,
	`escalation_reason` text,
	`resolution_source` text,
	`resolved_by_json` text,
	`rejection_reason` text,
	`callback_url` text,
	`return_url` text,
	`cancel_url` text,
	`customer_json` text,
	`display_json` text,
	`actions_json` text,
	`metadata_json` text,
	`state_version` integer DEFAULT 1 NOT NULL,
	`submit_attempts` integer DEFAULT 0 NOT NULL,
	`grace_expires_at` integer,
	`expires_at` integer NOT NULL,
	`verified_at` integer,
	`resolved_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_payment_intent_merchant_ref` ON `payment_intents` (`merchant_id`,`external_ref_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_payment_intents_status` ON `payment_intents` (`merchant_id`,`status`,`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_payment_intents_trx` ON `payment_intents` (`merchant_id`,`trx_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_payment_intents_grace` ON `payment_intents` (`status`,`grace_expires_at`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `payment_links` (
	`id` text PRIMARY KEY NOT NULL,
	`merchant_id` text NOT NULL,
	`project_id` text,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`description` text,
	`vertical` text DEFAULT 'custom' NOT NULL,
	`amount_type` text DEFAULT 'FIXED' NOT NULL,
	`fixed_amount` real,
	`min_amount` real,
	`max_amount` real,
	`currency` text DEFAULT 'BDT' NOT NULL,
	`verification_mode` text,
	`display_json` text,
	`actions_json` text,
	`metadata_json` text,
	`return_url` text,
	`cancel_url` text,
	`is_active` integer DEFAULT 1 NOT NULL,
	`max_uses` integer,
	`used_count` integer DEFAULT 0 NOT NULL,
	`expires_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
DROP INDEX IF EXISTS `uq_payment_links_slug`;
--> statement-breakpoint
DROP INDEX IF EXISTS `uq_active_unique_amount`;
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_payment_links_merchant_slug` ON `payment_links` (`merchant_id`,`slug`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_payment_links_merchant` ON `payment_links` (`merchant_id`,`is_active`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `consumed_trx_ids` (
	`merchant_id` text NOT NULL,
	`trx_id` text NOT NULL,
	`provider` text NOT NULL,
	`payment_intent_id` text,
	`external_ref_id` text,
	`resolution_source` text NOT NULL,
	`consumed_at` integer NOT NULL,
	PRIMARY KEY(`merchant_id`, `trx_id`),
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `admin_users` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`full_name` text NOT NULL,
	`password_hash` text NOT NULL,
	`role` text DEFAULT 'ADMIN_OPERATOR' NOT NULL,
	`is_active` integer DEFAULT 1 NOT NULL,
	`last_login_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `unique_admin_user_email` ON `admin_users` (`email`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `admin_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`admin_user_id` text,
	`admin_email` text,
	`auth_method` text NOT NULL,
	`role` text NOT NULL,
	`ip_address` text,
	`user_agent` text,
	`last_seen_at` integer,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_admin_sessions_active` ON `admin_sessions` (`revoked_at`,`expires_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_admin_sessions_user` ON `admin_sessions` (`admin_user_id`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `admin_audit_logs` (
	`id` text PRIMARY KEY NOT NULL,
	`admin_user_id` text,
	`admin_email` text,
	`session_id` text,
	`action` text NOT NULL,
	`target_type` text,
	`target_id` text,
	`metadata_json` text,
	`ip_address` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_admin_audit_created` ON `admin_audit_logs` (`created_at`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_admin_audit_action` ON `admin_audit_logs` (`action`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `platform_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value_json` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `merchant_projects` (
	`id` text PRIMARY KEY NOT NULL,
	`merchant_id` text NOT NULL,
	`name` text NOT NULL,
	`slug` text NOT NULL,
	`description` text,
	`account_mode` text DEFAULT 'WEBHOOK_CONNECTED' NOT NULL,
	`verification_mode` text DEFAULT 'AUTO' NOT NULL,
	`wallet_selection_mode` text DEFAULT 'COMMON' NOT NULL,
	`ignore_storefront_sync` integer DEFAULT 0 NOT NULL,
	`webhook_url` text DEFAULT '' NOT NULL,
	`webhook_secret` text NOT NULL,
	`api_key_hash` text,
	`api_key_prefix` text,
	`publishable_key` text,
	`allowed_callback_origins_json` text DEFAULT '[]' NOT NULL,
	`telegram_bot_token` text,
	`telegram_chat_id` text,
	`is_default` integer DEFAULT 0 NOT NULL,
	`is_active` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`merchant_id`) REFERENCES `merchants`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_merchant_projects_merchant` ON `merchant_projects` (`merchant_id`,`is_active`);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `uq_merchant_projects_slug` ON `merchant_projects` (`merchant_id`,`slug`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `idx_merchant_projects_api_key` ON `merchant_projects` (`api_key_hash`);
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS `merchant_project_wallets` (
	`project_id` text NOT NULL,
	`wallet_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`project_id`, `wallet_id`),
	FOREIGN KEY (`project_id`) REFERENCES `merchant_projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`wallet_id`) REFERENCES `merchant_wallets`(`id`) ON UPDATE no action ON DELETE no action
);
