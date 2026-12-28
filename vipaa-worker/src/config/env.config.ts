/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { z } from 'zod';

export const workerEnvSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8082),
  HOST: z.string().min(1).default('0.0.0.0'),
  DB_URL: z.string().optional(),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().optional(),
  S3_ENDPOINT: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  TASK_RELAY_CALLBACK_TOKEN: z.string().optional(),
  INTERNAL_API_SECRET: z.string().optional(),
});

export type WorkerEnvConfig = z.infer<typeof workerEnvSchema>;

export function loadWorkerEnv(
  env: NodeJS.ProcessEnv = process.env,
): WorkerEnvConfig {
  return workerEnvSchema.parse(env);
}
