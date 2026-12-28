/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import fs from 'node:fs';
import path from 'node:path';
import { expect, type Page } from '@playwright/test';
import {
  createBackendApiCaller,
  type ApiCaller,
} from '../helpers/api';
import { ACCOUNTS_FILE, AUTH_DIR } from '../helpers/env';

export const ROLE_NAMES = ['creator', 'learner', 'outsider'] as const;
export type RoleName = (typeof ROLE_NAMES)[number];

export interface AccountRecord {
  role: RoleName;
  phone: string;
  password: string;
  userId: string;
  accessToken: string;
  refreshToken: string;
}

export interface RoleApi extends ApiCaller {
  role: RoleName;
  account: AccountRecord;
  token: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(record: Record<string, unknown>, field: string, role: RoleName): string {
  const value = record[field];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`Invalid account record for role "${role}": field "${field}" must be a non-empty string`);
  }
  return value;
}

function parseAccountRecord(role: RoleName, raw: unknown): AccountRecord {
  if (!isRecord(raw)) {
    throw new Error(`Invalid account record for role "${role}": expected an object`);
  }
  return {
    role,
    phone: requireString(raw, 'phone', role),
    password: requireString(raw, 'password', role),
    userId: requireString(raw, 'userId', role),
    accessToken: requireString(raw, 'accessToken', role),
    refreshToken: requireString(raw, 'refreshToken', role),
  };
}

export function loadAccounts(): Record<RoleName, AccountRecord> {
  let rawText: string;
  try {
    rawText = fs.readFileSync(ACCOUNTS_FILE, 'utf8');
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Unable to read ${ACCOUNTS_FILE}: ${message}. Did globalSetup run?`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid JSON in ${ACCOUNTS_FILE}: ${message}`);
  }

  if (!isRecord(parsed)) {
    throw new Error(`Invalid accounts file ${ACCOUNTS_FILE}: expected an object keyed by role`);
  }

  return {
    creator: parseAccountRecord('creator', parsed.creator),
    learner: parseAccountRecord('learner', parsed.learner),
    outsider: parseAccountRecord('outsider', parsed.outsider),
  };
}

export function storageStatePath(role: RoleName): string {
  return path.join(AUTH_DIR, `${role}.json`);
}

/**
 * Log in through the real UI with an explicit phone/password and wait for `/home`.
 *
 * The frontend keeps the access token only in memory, so after login the test
 * must not call `page.goto()` / `page.reload()` (which would drop the session);
 * navigate via in-app clicks or router navigation instead.
 */
export async function loginWithCredentials(
  page: Page,
  phone: string,
  password: string,
): Promise<void> {
  await page.goto('/auth/login');
  await page.locator('#login-account').fill(phone);
  await page.locator('#login-password').fill(password);

  const submit = page.getByRole('button', { name: '登录' });
  await expect(submit).toBeEnabled();
  await submit.click();

  await expect(page).toHaveURL(/\/home$/);
  await expect(page.getByText('今日学习总览')).toBeVisible();
}

/**
 * Log in through the real UI as a seeded role and wait for `/home`.
 */
export async function loginAs(page: Page, role: RoleName): Promise<void> {
  const account = loadAccounts()[role];
  await loginWithCredentials(page, account.phone, account.password);
}

/**
 * Build an authenticated backend API caller bound to a seeded role's access token.
 */
export function apiFor(role: RoleName): RoleApi {
  const account = loadAccounts()[role];
  const caller = createBackendApiCaller(account.accessToken);
  return {
    ...caller,
    role,
    account,
    token: account.accessToken,
  };
}
