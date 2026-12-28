/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import crypto from 'node:crypto';
import fs from 'node:fs';
import {
  BACKEND_URL,
  WORKER_URL,
  ACCOUNTS_FILE,
  AUTH_DIR,
} from '../helpers/env';
import { registerAccount, requestJson } from '../helpers/api';
import {
  ROLE_NAMES,
  type AccountRecord,
  type RoleName,
} from '../fixtures/roles';

const E2E_PASSWORD = 'E2ePassw0rd!';
const HEALTH_WAIT_TIMEOUT_MS = 60_000;
const HEALTH_POLL_INTERVAL_MS = 500;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function waitForHealth(
  url: string,
  label: string,
  check: (status: number, body: unknown) => boolean,
): Promise<void> {
  const deadline = Date.now() + HEALTH_WAIT_TIMEOUT_MS;
  let lastObservation = 'no response yet';

  while (Date.now() < deadline) {
    try {
      const response = await requestJson<unknown>('GET', url);
      if (check(response.status, response.body)) {
        return;
      }
      lastObservation = `status=${response.status} body=${JSON.stringify(response.body)}`;
    } catch (error: unknown) {
      lastObservation = error instanceof Error ? error.message : String(error);
    }
    await new Promise<void>((resolve) => setTimeout(resolve, HEALTH_POLL_INTERVAL_MS));
  }

  throw new Error(
    `Timed out after ${HEALTH_WAIT_TIMEOUT_MS}ms waiting for ${label} at ${url}; last observation: ${lastObservation}`,
  );
}

function buildRunPhone(runId: string, roleIndex: number): string {
  let hash = 0;
  for (const char of runId) {
    hash = (hash * 31 + char.charCodeAt(0)) % 100000;
  }
  const runPart = String(hash).padStart(5, '0');
  const rolePart = String(roleIndex).padStart(2, '0');
  const randomPart = String(crypto.randomInt(0, 100)).padStart(2, '0');
  return `13${runPart}${rolePart}${randomPart}`;
}

export default async function globalSetup(): Promise<void> {
  await waitForHealth(
    `${BACKEND_URL}/health`,
    'vipaa-backend',
    (status, body) =>
      status === 200 && isRecord(body) && body.db === 'connected',
  );
  await waitForHealth(
    `${WORKER_URL}/health`,
    'vipaa-worker',
    (status) => status === 200,
  );

  fs.mkdirSync(AUTH_DIR, { recursive: true });

  const runId = process.env.E2E_RUN_ID ?? `manual${Date.now().toString(36)}`;
  const accounts = {} as Record<RoleName, AccountRecord>;

  for (let index = 0; index < ROLE_NAMES.length; index += 1) {
    const role = ROLE_NAMES[index];
    const phone = buildRunPhone(runId, index + 1);
    const registered = await registerAccount(phone, E2E_PASSWORD);
    accounts[role] = {
      role,
      phone: registered.phone,
      password: registered.password,
      userId: registered.userId,
      accessToken: registered.accessToken,
      refreshToken: registered.refreshToken,
    };
  }

  fs.writeFileSync(ACCOUNTS_FILE, `${JSON.stringify(accounts, null, 2)}\n`, {
    mode: 0o600,
  });
  fs.chmodSync(ACCOUNTS_FILE, 0o600);

  console.log(
    `[e2e-live] global-setup seeded roles ${ROLE_NAMES.join(', ')} into ${ACCOUNTS_FILE}`,
  );
}
