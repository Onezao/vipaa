/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export const ACCOUNT_DELETION_COMPENSATION_JOB_KEY =
  'vipaa-account-deletion-compensate';
export const ACCOUNT_DELETION_COMPENSATION_CRON = '*/15 * * * *';
export const ACCOUNT_DELETION_COMPENSATION_TIMEZONE = 'Asia/Shanghai';
export const ACCOUNT_DELETION_COMPENSATION_ROUTE_PATH =
  '/api/v1/internal/jobs/account-deletion-compensate';

export interface AccountLifecycleCompensationService<TResult = unknown> {
  compensatePendingDeletions(limit: number): Promise<TResult>;
}

export interface AccountDeletionCompensationHandlerDependencies<
  TResult = unknown,
> {
  accountLifecycleService: AccountLifecycleCompensationService<TResult>;
}

export type AccountDeletionCompensationHandler<TResult = unknown> = (
  limit?: number,
) => Promise<TResult>;

export function createAccountDeletionCompensationHandler<TResult = unknown>(
  deps: AccountDeletionCompensationHandlerDependencies<TResult>,
): AccountDeletionCompensationHandler<TResult> {
  const { accountLifecycleService } = deps;

  return async (limit = 50): Promise<TResult> => {
    return accountLifecycleService.compensatePendingDeletions(limit);
  };
}
