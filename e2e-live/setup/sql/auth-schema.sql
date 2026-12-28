-- (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential.
--
-- Auth-core DDL snapshot for e2e-live ephemeral databases.
-- Source: /Users/shanzao/ravll-workspace/packages/db-schema/schema.sql
-- Snapshot date: 2026-12-28
-- 精简快照，仅供 e2e-live 临时库使用；auth-core 升级后不匹配会立即失败

CREATE SCHEMA IF NOT EXISTS tauth;
CREATE SCHEMA IF NOT EXISTS admin;
CREATE SCHEMA IF NOT EXISTS security;

-------------------------------------------------------------------------------
-- Schema: tauth
-------------------------------------------------------------------------------

-- 1. Users Table
CREATE TABLE IF NOT EXISTS tauth.users (
    id character varying(16) NOT NULL PRIMARY KEY,

    email character varying UNIQUE,
    encrypted_password character varying,
    email_confirmed_at timestamp with time zone,
    invited_at timestamp with time zone,
    confirmation_token character varying,
    confirmation_sent_at timestamp with time zone,
    recovery_token character varying,
    recovery_sent_at timestamp with time zone,
    email_change_token_new character varying,
    email_change character varying,
    email_change_sent_at timestamp with time zone,
    last_sign_in_at timestamp with time zone,
    raw_app_meta_data jsonb,
    raw_user_meta_data jsonb,

    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    phone text UNIQUE,
    phone_confirmed_at timestamp with time zone,
    phone_change text,
    phone_change_token character varying,
    phone_change_sent_at timestamp with time zone,
    confirmed_at timestamp with time zone,
    email_change_token_current character varying,
    email_change_confirm_status smallint,
    banned_until timestamp with time zone,

    is_sso_user boolean DEFAULT false NOT NULL,
    deleted_at timestamp with time zone,
    is_anonymous boolean DEFAULT false NOT NULL,
    failed_login_attempts integer DEFAULT 0 NOT NULL,
    last_failed_login_at timestamp with time zone,
    must_change_password boolean DEFAULT false NOT NULL,
    is_admin boolean DEFAULT false NOT NULL,
    avatar character varying(255),
    username character varying(255) UNIQUE,
    gender character varying(10) DEFAULT 'unknown'::character varying,
    first_name character varying(255),
    last_name character varying(255)
);

-- 2. Sessions Table
CREATE TABLE IF NOT EXISTS tauth.sessions (
    id character varying(12) NOT NULL PRIMARY KEY,
    user_id character varying(16) NOT NULL REFERENCES tauth.users(id),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    factor_id uuid,
    aal text,
    not_after timestamp with time zone,
    refreshed_at timestamp with time zone,
    user_agent text,
    ip inet,
    tag text,
    oauth_client_id uuid,
    refresh_token_hmac_key text,
    refresh_token_counter bigint,
    deleted_at timestamp with time zone
);

-- 3. Refresh Tokens
CREATE TABLE IF NOT EXISTS security.refresh_tokens (
    id character varying(12) NOT NULL PRIMARY KEY,
    instance_id uuid,
    token character varying,
    user_id character varying(16) REFERENCES tauth.users(id),
    revoked boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    parent character varying,
    session_id character varying(12) REFERENCES tauth.sessions(id)
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON security.refresh_tokens(user_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_session_id ON security.refresh_tokens(session_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_parent ON security.refresh_tokens(parent);

-- 4. Identities
CREATE TABLE IF NOT EXISTS tauth.identities (
    id character varying(12) NOT NULL PRIMARY KEY,
    provider_id text NOT NULL,
    user_id character varying(16) NOT NULL REFERENCES tauth.users(id),
    identity_data jsonb NOT NULL,
    provider text NOT NULL,
    last_sign_in_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    email text,
    deleted_at timestamp with time zone,
    UNIQUE (provider, provider_id)
);

-- 5. Verification Codes
CREATE TABLE IF NOT EXISTS security.verification_codes (
    id character varying(16) NOT NULL PRIMARY KEY,
    receiver character varying(255) NOT NULL,
    code character varying(10) NOT NULL,
    message_content text,
    scenario character varying(50) NOT NULL,
    channel character varying(20) NOT NULL,
    ip_address character varying(45),
    state character varying(20) DEFAULT 'sent'::character varying NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    verified_at timestamp with time zone
);
CREATE INDEX IF NOT EXISTS idx_verification_codes_receiver ON security.verification_codes(receiver);
CREATE INDEX IF NOT EXISTS idx_verification_codes_ip ON security.verification_codes(ip_address);

-- 6. User Agreements
CREATE TABLE IF NOT EXISTS tauth.user_agreements (
    id character varying(32) NOT NULL PRIMARY KEY,
    user_id character varying(16) NOT NULL REFERENCES tauth.users(id),
    agreement_type character varying(50) NOT NULL,
    agreement_version integer NOT NULL,
    ip_address character varying(45),
    user_agent text,
    agreed_at timestamp with time zone DEFAULT now()
);

-------------------------------------------------------------------------------
-- Schema: admin
-------------------------------------------------------------------------------

-- 1. Roles
CREATE TABLE IF NOT EXISTS admin.roles (
    id character varying(12) NOT NULL PRIMARY KEY,
    name character varying(255) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone
);
CREATE INDEX IF NOT EXISTS idx_admin_roles_name ON admin.roles(name);
CREATE UNIQUE INDEX IF NOT EXISTS idx_admin_roles_name_unique ON admin.roles(name) WHERE (deleted_at IS NULL);

-- 2. Permissions
CREATE TABLE IF NOT EXISTS admin.permissions (
    id character varying(12) NOT NULL PRIMARY KEY,
    action character varying(255) NOT NULL UNIQUE,
    subject character varying(255) NOT NULL,
    name character varying(255) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone
);
CREATE INDEX IF NOT EXISTS idx_admin_permissions_action ON admin.permissions(action);
CREATE INDEX IF NOT EXISTS idx_admin_permissions_subject ON admin.permissions(subject);

-- 3. Role-Permissions (Mapping)
CREATE TABLE IF NOT EXISTS admin.role_permissions (
    role_id character varying(12) NOT NULL REFERENCES admin.roles(id),
    permission_id character varying(12) NOT NULL REFERENCES admin.permissions(id),
    created_at timestamp with time zone DEFAULT now(),
    PRIMARY KEY (role_id, permission_id)
);
CREATE INDEX IF NOT EXISTS idx_admin_role_permissions_role_id ON admin.role_permissions(role_id);
CREATE INDEX IF NOT EXISTS idx_admin_role_permissions_permission_id ON admin.role_permissions(permission_id);

-- 4. User-Roles (Mapping)
CREATE TABLE IF NOT EXISTS admin.user_roles (
    user_id character varying(16) NOT NULL REFERENCES tauth.users(id),
    role_id character varying(12) NOT NULL REFERENCES admin.roles(id),
    created_at timestamp with time zone DEFAULT now(),
    PRIMARY KEY (user_id, role_id)
);
CREATE INDEX IF NOT EXISTS idx_admin_user_roles_user_id ON admin.user_roles(user_id);
CREATE INDEX IF NOT EXISTS idx_admin_user_roles_role_id ON admin.user_roles(role_id);

-- 5. System Config
CREATE TABLE IF NOT EXISTS admin.system_config (
    key character varying(100) NOT NULL PRIMARY KEY,
    value text,
    category character varying(50) NOT NULL,
    description character varying(255),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone
);

-- 6. Audit Logs
CREATE TABLE IF NOT EXISTS admin.audit_logs (
    id character varying(32) NOT NULL PRIMARY KEY,
    user_id character varying(16),
    user_email character varying(255),
    action character varying(255) NOT NULL,
    payload jsonb,
    ip_address character varying(45),
    created_at timestamp with time zone DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_user_id ON admin.audit_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_action ON admin.audit_logs(action);
CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at ON admin.audit_logs(created_at DESC);
