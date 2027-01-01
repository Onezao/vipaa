/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { expect, test } from '@playwright/test';
import { createBackendApiCaller } from '../helpers/api';
import { queryRows } from '../helpers/db';
import {
  expectNoHorizontalOverflow,
  trackRuntimeErrors,
} from '../helpers/ui';
import { loginWithCredentials } from '../fixtures/roles';
import {
  createFreshAccount,
  fetchCreatorGroups,
  fetchGroupTasks,
  setPermanentRootAdmin,
  uniqueSuffix,
} from '../fixtures/dataFactory';

const STARTER_CN_ID = 'GRPSTARTCN01';
const STARTER_EN_ID = 'GRPSTARTEN01';
const STARTER_CN_TITLE = '小学必背经典古诗词（精选）';
const STARTER_EN_TITLE = '核心英语高频词汇听写（入门）';
const JINGYESI_TASK_ID = 'TSKSTRTCN002';
const JINGYESI_STEP_ID = 'STPSTRTCN002';
const JINGYESI_ORIGINAL_TEXT = '床前明月光，疑是地上霜。举头望明月，低头思故乡。';
const SEEDED_CN_TITLES = ['望庐山瀑布', '静夜思', '春晓'];
const EXPECTED_LARGE_DIFF_CONSOLE_ERROR =
  'Failed to load resource: the server responded with a status of 409 (Conflict)';

interface ErrorEnvelope {
  error?: {
    code?: string;
    message?: string;
    details?: unknown;
  };
}

interface ProfileResponseBody {
  profile?: {
    account_id?: string;
    is_permanent_root_admin?: boolean;
    [key: string]: unknown;
  };
}

interface AddedTaskSqlRow {
  id: string;
  status: string;
  sort_order: number;
  active_task_count: number;
  [key: string]: unknown;
}

interface StepPayloadSqlRow {
  payload: Record<string, unknown>;
  [key: string]: unknown;
}

interface TaskStatusSqlRow {
  id: string;
  status: string;
  removed_at: string | Date | null;
  [key: string]: unknown;
}

interface TaskGroupCountSqlRow {
  active_task_count: number;
  [key: string]: unknown;
}

test.describe('L4 journeys: j10 starter group admin', () => {
  test('non-admin cannot list or manage official starter groups via API', async () => {
    const nonAdmin = await createFreshAccount();
    const nonAdminApi = createBackendApiCaller(nonAdmin.accessToken);

    const groupsResult = await fetchCreatorGroups(nonAdminApi);
    const groupIds = groupsResult.groups.map((group) => group.id);
    expect(groupIds).not.toContain(STARTER_CN_ID);
    expect(groupIds).not.toContain(STARTER_EN_ID);

    const forbidden = await nonAdminApi.get<ErrorEnvelope>(
      `/api/vipaa/v1/creator/task-groups/${STARTER_CN_ID}/tasks`,
    );
    expect(forbidden.status).toBe(403);
    expect(forbidden.body).toMatchObject({
      error: { code: 'TASK_GROUP_FORBIDDEN' },
    });
  });

  test('permanent root admin reviews starter groups and manages tasks via UI', async ({
    page,
  }) => {
    const admin = await createFreshAccount();
    const adminApi = createBackendApiCaller(admin.accessToken);

    // Ensure the profile row exists before flipping the root-admin flag via SQL.
    const profileResponse = await adminApi.get<ProfileResponseBody>(
      '/api/vipaa/v1/me/profile',
    );
    expect(profileResponse.status).toBe(200);
    expect(profileResponse.body.profile?.account_id).toBe(admin.userId);
    await setPermanentRootAdmin(admin.userId);

    const groupsResult = await fetchCreatorGroups(adminApi);
    const starters = groupsResult.groups.filter(
      (group) => group.is_official_starter === true,
    );
    const startersById = new Map(starters.map((group) => [group.id, group]));
    expect(startersById.get(STARTER_CN_ID)?.title).toBe(STARTER_CN_TITLE);
    expect(startersById.get(STARTER_EN_ID)?.title).toBe(STARTER_EN_TITLE);

    const seededTasks = await fetchGroupTasks(adminApi, STARTER_CN_ID);
    expect(seededTasks.tasks.map((task) => task.title)).toEqual(SEEDED_CN_TITLES);

    const suffix = uniqueSuffix();
    const addedTitle = `E2E 新增古诗 ${suffix}`;
    const addedContent = `白日依山尽，黄河入海流。欲穷千里目，更上一层楼。${suffix}`;
    const replacementText = `千山鸟飞绝，万径人踪灭。孤舟蓑笠翁，独钓寒江雪。${suffix}`;

    const errors = trackRuntimeErrors(page);
    await loginWithCredentials(page, admin.phone, admin.password);
    await expectNoHorizontalOverflow(page);

    const primaryNav = page.getByRole('navigation', { name: 'Primary' });
    const groupsFetch = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/vipaa/v1/creator/task-groups') &&
        response.request().method() === 'GET',
    );
    await primaryNav.getByRole('button', { name: '创作' }).click();
    expect((await groupsFetch).status()).toBe(200);
    await expect(page).toHaveURL(/\/create$/);
    await expect(page.getByText('今日可创建配额')).toBeVisible();

    const starterCnCard = page.locator('li').filter({ hasText: STARTER_CN_TITLE });
    const starterEnCard = page.locator('li').filter({ hasText: STARTER_EN_TITLE });
    await expect(starterCnCard).toBeVisible();
    await expect(starterEnCard).toBeVisible();
    await expect(starterCnCard.getByText('官方入门', { exact: true })).toBeVisible();
    await expect(starterEnCard.getByText('官方入门', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const tasksFetch = page.waitForResponse(
      (response) =>
        response.url().endsWith(
          `/api/vipaa/v1/creator/task-groups/${STARTER_CN_ID}/tasks`,
        ) && response.request().method() === 'GET',
    );
    await starterCnCard.getByRole('button', { name: '任务管理' }).click();
    expect((await tasksFetch).status()).toBe(200);
    await expect(page).toHaveURL(
      new RegExp(`/create/groups/${STARTER_CN_ID}/tasks$`),
    );
    await expect(page.getByRole('heading', { name: STARTER_CN_TITLE })).toBeVisible();
    await expect(page.getByText('1. 望庐山瀑布')).toBeVisible();
    await expect(page.getByText('2. 静夜思')).toBeVisible();
    await expect(page.getByText('3. 春晓')).toBeVisible();
    await expect(page.getByText('3 项任务', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    // Add a unique task through the 新增任务 sheet.
    await page.getByRole('button', { name: '新增任务' }).first().click();
    const addDialog = page.getByRole('dialog', { name: '新增任务' });
    await expect(addDialog).toBeVisible();
    await addDialog.getByPlaceholder('例如：静夜思').fill(addedTitle);
    await addDialog.getByPlaceholder('输入参考原文或题目内容').fill(addedContent);
    const appendResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(
          `/api/vipaa/v1/creator/task-groups/${STARTER_CN_ID}/tasks/batch-append`,
        ) && response.request().method() === 'POST',
    );
    await addDialog.getByRole('button', { name: '保存' }).click();
    expect((await appendResponse).status()).toBe(200);
    await expect(addDialog).toBeHidden();
    await expect(page.getByText(`4. ${addedTitle}`)).toBeVisible();
    await expect(page.getByText('4 项任务', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const addedTaskRows = await queryRows<AddedTaskSqlRow>(
      `SELECT t.id, t.status, t.sort_order, g.active_task_count
       FROM vipaa.tasks t
       JOIN vipaa.task_groups g ON g.id = t.task_group_id
       WHERE t.task_group_id = $1 AND t.title = $2`,
      [STARTER_CN_ID, addedTitle],
    );
    expect(addedTaskRows).toHaveLength(1);
    const addedTask = addedTaskRows[0];
    if (!addedTask) {
      throw new Error(`Added task row not found for title ${addedTitle}`);
    }
    expect(addedTask.status).toBe('ACTIVE');
    expect(addedTask.active_task_count).toBe(4);
    const addedStepRows = await queryRows<StepPayloadSqlRow>(
      `SELECT payload FROM vipaa.task_steps WHERE task_id = $1`,
      [addedTask.id],
    );
    expect(addedStepRows).toHaveLength(1);
    expect(addedStepRows[0]?.payload.reference_text).toBe(addedContent);
    const afterAdd = await fetchGroupTasks(adminApi, STARTER_CN_ID);
    expect(afterAdd.taskGroup.active_task_count).toBe(4);
    expect(afterAdd.tasks).toHaveLength(4);

    // Edit the published 静夜思 task with a >50% content change.
    const jingYeSiRow = page.locator('li').filter({ hasText: '静夜思' });
    await expect(jingYeSiRow).toHaveCount(1);
    await jingYeSiRow.getByRole('button', { name: '编辑任务' }).click();
    const editDialog = page.getByRole('dialog', { name: '编辑任务' });
    await expect(editDialog).toBeVisible();
    const contentField = editDialog.getByPlaceholder('输入参考原文或题目内容');
    await expect(contentField).toHaveValue(JINGYESI_ORIGINAL_TEXT);
    await contentField.fill(replacementText);

    const firstPatch = page.waitForResponse(
      (response) =>
        response.url().endsWith(
          `/api/vipaa/v1/creator/task-groups/${STARTER_CN_ID}/tasks/${JINGYESI_TASK_ID}`,
        ) && response.request().method() === 'PATCH',
    );
    await editDialog.getByRole('button', { name: '保存' }).click();
    expect((await firstPatch).status()).toBe(409);
    const largeDiffDialog = page.getByRole('dialog', { name: '原文改动较大' });
    await expect(largeDiffDialog).toBeVisible();
    await expect(largeDiffDialog.getByText(/保留学习者既有复习进度/)).toBeVisible();
    await expect(
      largeDiffDialog.getByRole('button', { name: '仍仅更新文案' }),
    ).toBeVisible();
    await expect(editDialog).toBeVisible();
    await expect(contentField).toHaveValue(replacementText);
    await expectNoHorizontalOverflow(page);

    // Cancel keeps the edit sheet and leaves the stored content untouched.
    await largeDiffDialog.getByRole('button', { name: '取消' }).click();
    await expect(largeDiffDialog).toBeHidden();
    await expect(editDialog).toBeVisible();
    await expect(contentField).toHaveValue(replacementText);
    const unchangedRows = await queryRows<StepPayloadSqlRow>(
      `SELECT payload FROM vipaa.task_steps WHERE id = $1`,
      [JINGYESI_STEP_ID],
    );
    expect(unchangedRows[0]?.payload.reference_text).toBe(JINGYESI_ORIGINAL_TEXT);

    // Retry save and confirm text-only update.
    await editDialog.getByRole('button', { name: '保存' }).click();
    await expect(largeDiffDialog).toBeVisible();
    const confirmedPatch = page.waitForResponse(
      (response) =>
        response.url().endsWith(
          `/api/vipaa/v1/creator/task-groups/${STARTER_CN_ID}/tasks/${JINGYESI_TASK_ID}`,
        ) &&
        response.request().method() === 'PATCH' &&
        response.status() === 200,
    );
    await largeDiffDialog.getByRole('button', { name: '仍仅更新文案' }).click();
    await confirmedPatch;
    await expect(largeDiffDialog).toBeHidden();
    await expect(editDialog).toBeHidden();
    await expect(page.getByText('2. 静夜思')).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const updatedRows = await queryRows<StepPayloadSqlRow>(
      `SELECT payload FROM vipaa.task_steps WHERE id = $1`,
      [JINGYESI_STEP_ID],
    );
    expect(updatedRows[0]?.payload.reference_text).toBe(replacementText);
    expect(updatedRows[0]?.payload.language).toBe('zh');
    const editedTaskRows = await queryRows<TaskStatusSqlRow>(
      `SELECT id, status, removed_at FROM vipaa.tasks WHERE id = $1`,
      [JINGYESI_TASK_ID],
    );
    expect(editedTaskRows[0]?.status).toBe('ACTIVE');
    const afterEdit = await fetchGroupTasks(adminApi, STARTER_CN_ID);
    const editedApiTask = afterEdit.tasks.find((task) => task.id === JINGYESI_TASK_ID);
    expect(editedApiTask?.steps?.[0]?.payload.reference_text).toBe(replacementText);
    expect(afterEdit.taskGroup.active_task_count).toBe(4);

    // Delete the newly added task through the UI (published group soft delete).
    const addedRow = page.locator('li').filter({ hasText: addedTitle });
    await expect(addedRow).toHaveCount(1);
    await addedRow.getByRole('button', { name: '删除任务' }).click();
    const deleteDialog = page.getByRole('dialog', { name: '确认删除该任务？' });
    await expect(deleteDialog).toBeVisible();
    const deleteResponse = page.waitForResponse(
      (response) =>
        response.url().endsWith(
          `/api/vipaa/v1/creator/task-groups/${STARTER_CN_ID}/tasks/${addedTask.id}`,
        ) && response.request().method() === 'DELETE',
    );
    await deleteDialog.getByRole('button', { name: '确认删除' }).click();
    expect((await deleteResponse).status()).toBe(200);
    await expect(deleteDialog).toBeHidden();
    await expect(page.getByText(addedTitle)).toHaveCount(0);
    await expect(page.getByText('3 项任务', { exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page);

    const removedRows = await queryRows<TaskStatusSqlRow>(
      `SELECT id, status, removed_at FROM vipaa.tasks WHERE id = $1`,
      [addedTask.id],
    );
    expect(removedRows).toHaveLength(1);
    expect(removedRows[0]?.status).toBe('REMOVED');
    expect(removedRows[0]?.removed_at).not.toBeNull();
    const groupCountRows = await queryRows<TaskGroupCountSqlRow>(
      `SELECT active_task_count FROM vipaa.task_groups WHERE id = $1`,
      [STARTER_CN_ID],
    );
    expect(groupCountRows[0]?.active_task_count).toBe(3);
    const afterDelete = await fetchGroupTasks(adminApi, STARTER_CN_ID);
    expect(afterDelete.taskGroup.active_task_count).toBe(3);
    expect(afterDelete.tasks.map((task) => task.title)).toEqual(SEEDED_CN_TITLES);

    // Chromium logs a generic console error for the two deliberate 409
    // LARGE_CONTENT_DIFF_CONFIRM_REQUIRED responses; anything else is a failure.
    const unexpectedConsoleErrors = errors.consoleErrors.filter(
      (text) => text !== EXPECTED_LARGE_DIFF_CONSOLE_ERROR,
    );
    expect(errors.pageErrors).toEqual([]);
    expect(unexpectedConsoleErrors).toEqual([]);
  });
});
