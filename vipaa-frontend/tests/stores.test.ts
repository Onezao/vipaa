/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { createPinia, setActivePinia } from 'pinia';
import type { ApiClient, RequestOptions } from '@/api/client';
import { setVipaaApiClient } from '@/stores/apiClient';
import {
  useLibraryStore,
  type LibraryShelfItem,
  type StarterGroupItem,
} from '@/stores/library.store';
import {
  useCreatorStore,
  type CreatorCodeItem,
  type CreatorGroupSummary,
  type CreatorTaskItem,
} from '@/stores/creator.store';
import {
  useRecordsStore,
  type StatsOverview,
  type StudyRecordDetail,
  type StudyRecordSummary,
} from '@/stores/records.store';
import { useStudySettingsStore } from '@/stores/studySettings.store';

interface RecordedCall {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE' | 'REQUEST';
  path: string;
  body?: unknown;
  options?: RequestOptions;
}

function createMockApiClient(
  handler: (call: RecordedCall) => Promise<unknown>
): { client: ApiClient; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];

  const record = async <T>(call: RecordedCall): Promise<T> => {
    calls.push(call);
    return (await handler(call)) as T;
  };

  const client: ApiClient = {
    request<T>(path: string, options?: RequestOptions & { method?: string }): Promise<T> {
      return record<T>({
        method: 'REQUEST',
        path,
        body: options?.body,
        options,
      });
    },
    get<T>(path: string, options?: RequestOptions): Promise<T> {
      return record<T>({ method: 'GET', path, options });
    },
    post<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
      return record<T>({ method: 'POST', path, body, options });
    },
    patch<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
      return record<T>({ method: 'PATCH', path, body, options });
    },
    put<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
      return record<T>({ method: 'PUT', path, body, options });
    },
    delete<T>(path: string, options?: RequestOptions): Promise<T> {
      return record<T>({ method: 'DELETE', path, options });
    },
  };

  return { client, calls };
}

const sampleShelfItem = (overrides: Partial<LibraryShelfItem> = {}): LibraryShelfItem => ({
  taskGroupId: 'grp1',
  title: 'Poems',
  category: 'SPACED_REPETITION',
  subCategory: null,
  subject: 'CHINESE',
  groupType: null,
  status: 'PUBLISHED',
  takedownReason: null,
  activeTaskCount: 12,
  masteredCount: 4,
  isPinned: true,
  pinnedAt: '2026-12-20T00:00:00.000Z',
  hasUnreadNew: false,
  latestTaskAddedAt: '2026-12-19T00:00:00.000Z',
  lastViewedNewAt: '2026-12-20T00:00:00.000Z',
  ...overrides,
});

const sampleStarterGroup = (overrides: Partial<StarterGroupItem> = {}): StarterGroupItem => ({
  id: 'st1',
  creator_account_id: 'sys1',
  title: 'Starter Set',
  category: 'SPACED_REPETITION',
  sub_category: null,
  subject: 'CHINESE',
  group_type: null,
  visibility: 'PUBLIC',
  min_review_rounds: 3,
  step_template_key: 'default',
  status: 'PUBLISHED',
  takedown_reason: null,
  subscriber_count: 100,
  active_task_count: 8,
  is_official_starter: true,
  latest_task_added_at: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const sampleCreatorGroup = (
  overrides: Partial<CreatorGroupSummary> = {}
): CreatorGroupSummary => ({
  id: 'g1',
  creator_account_id: 'acc1',
  title: 'Unit 1',
  category: 'SPACED_REPETITION',
  sub_category: null,
  subject: null,
  group_type: null,
  visibility: 'PRIVATE',
  min_review_rounds: 3,
  step_template_key: 'default',
  status: 'DRAFT',
  takedown_reason: null,
  subscriber_count: 0,
  active_task_count: 1,
  is_official_starter: false,
  latest_task_added_at: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const sampleCreatorTask = (overrides: Partial<CreatorTaskItem> = {}): CreatorTaskItem => ({
  id: 't1',
  task_group_id: 'g1',
  sort_order: 0,
  title: 'Task 1',
  estimated_duration_sec: 120,
  status: 'ACTIVE',
  content_dedupe_hash: null,
  removed_at: null,
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

const sampleCodeItem = (overrides: Partial<CreatorCodeItem> = {}): CreatorCodeItem => ({
  id: 'c1',
  task_group_id: 'g1',
  creator_account_id: 'acc1',
  code: 'ABCD2345',
  code_type: 'SINGLE_USE',
  max_uses: 1,
  used_count: 0,
  status: 'ACTIVE',
  expires_at: null,
  created_at: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

describe('Pinia API Stores', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  afterEach(() => {
    setVipaaApiClient(null);
  });

  describe('useLibraryStore', () => {
    it('fetches active/unsubscribed shelf items, starter groups, and invokes mutations', async () => {
      const activeItem = sampleShelfItem();
      const unsubscribedItem = sampleShelfItem({
        taskGroupId: 'grp2',
        title: 'Old Set',
        isPinned: false,
      });
      const starter = sampleStarterGroup();

      const { client, calls } = createMockApiClient(async (call) => {
        if (call.path === '/api/vipaa/v1/library/subscriptions') {
          return { active: [activeItem], unsubscribed: [unsubscribedItem] };
        }
        if (call.path === '/api/vipaa/v1/starter-groups') {
          return [starter];
        }
        if (call.path.endsWith('/join')) {
          return { taskGroupId: 'st/1', firstTaskId: 't1', isNewSubscription: true };
        }
        if (call.path.endsWith('/redeem')) {
          return {
            taskGroupId: 'grp3',
            title: 'Shared Set',
            isNewSubscription: true,
            isRestored: false,
          };
        }
        return { ok: true };
      });
      setVipaaApiClient(client);

      const store = useLibraryStore();

      const shelf = await store.fetchSubscriptions();
      expect(shelf.active).toEqual([activeItem]);
      expect(shelf.unsubscribed).toEqual([unsubscribedItem]);
      expect(store.subscriptions).toEqual([activeItem]);
      expect(store.unsubscribedSubscriptions).toEqual([unsubscribedItem]);

      const starters = await store.fetchStarterGroups();
      expect(starters).toEqual([starter]);
      expect(store.starterGroups).toEqual([starter]);

      const joined = await store.joinStarterGroup('st/1');
      expect(joined.firstTaskId).toBe('t1');

      const redeemed = await store.redeemCode('VIPAA-1234');
      expect(redeemed.taskGroupId).toBe('grp3');

      await store.togglePin('grp 1', true);
      await store.unsubscribe('grp1');
      await store.restore('grp1');

      expect(store.loading).toBe(false);
      expect(store.error).toBeNull();
      expect(calls.map((c) => [c.method, c.path, c.body])).toEqual([
        ['GET', '/api/vipaa/v1/library/subscriptions', undefined],
        ['GET', '/api/vipaa/v1/starter-groups', undefined],
        ['POST', '/api/vipaa/v1/starter-groups/st%2F1/join', undefined],
        ['POST', '/api/vipaa/v1/subscriptions/redeem', { code: 'VIPAA-1234' }],
        ['POST', '/api/vipaa/v1/library/subscriptions/grp%201/pin', { pinned: true }],
        ['DELETE', '/api/vipaa/v1/library/subscriptions/grp1', undefined],
        ['POST', '/api/vipaa/v1/library/subscriptions/grp1/restore', undefined],
      ]);
    });

    it('captures error message and resets loading on failure', async () => {
      const { client } = createMockApiClient(async () => {
        throw new Error('NETWORK_DOWN');
      });
      setVipaaApiClient(client);

      const store = useLibraryStore();
      await expect(store.fetchSubscriptions()).rejects.toThrow('NETWORK_DOWN');
      expect(store.error).toBe('NETWORK_DOWN');
      expect(store.loading).toBe(false);
    });
  });

  describe('useCreatorStore', () => {
    it('calls all creator group, task, and code endpoints with backend DTO shapes', async () => {
      const createdGroup = sampleCreatorGroup();
      const createdTask = sampleCreatorTask();
      const codeItem = sampleCodeItem();

      const { client, calls } = createMockApiClient(async (call) => {
        if (call.method === 'POST' && call.path === '/api/vipaa/v1/creator/task-groups') {
          return { taskGroup: createdGroup, tasks: [createdTask] };
        }
        if (call.method === 'POST' && call.path.endsWith('/tasks/batch-append')) {
          return { duplicateCount: 0, newCount: 1, dryRun: false, appendedIds: ['t2'] };
        }
        if (call.method === 'GET' && call.path.endsWith('/codes')) {
          return { codes: [codeItem] };
        }
        return { ok: true };
      });
      setVipaaApiClient(client);

      const store = useCreatorStore();
      store.activeGroupTasks = [createdTask];

      const created = await store.createGroup({
        title: 'Unit 1',
        category: 'SPACED_REPETITION',
        subject: 'CHINESE',
      });
      expect(created.taskGroup).toEqual(createdGroup);
      expect(created.tasks).toEqual([createdTask]);
      expect(store.groups).toEqual([createdGroup]);

      await store.publishGroup('g1');
      await store.takedownGroup('g1');
      await store.republishGroup('g1');
      const appended = await store.batchAppendTasks('g1', [
        { title: 'Task 2', capability_key: 'voice_recite', payload: { text: 'hi' } },
      ]);
      expect(appended.appendedIds).toEqual(['t2']);

      await store.updateTask('g1', 't1', {
        step_id: 'step_1',
        title: 'Task 1 Updated',
        payload: { text: 'hello' },
      });
      await store.reorderTasks('g1', ['t2', 't1']);
      await store.deleteTask('g1', 't1');
      expect(store.activeGroupTasks).toEqual([]);

      const codes = await store.fetchCodes('g1');
      expect(codes).toEqual([codeItem]);
      expect(store.activeGroupCodes).toEqual([codeItem]);

      await store.createCode('g1', { code_type: 'LIMITED_SHARED', max_uses: 10 });
      await store.revokeCode('g1', 'c1');
      await store.deleteGroup('g1');
      expect(store.groups).toEqual([]);

      expect(store.loading).toBe(false);
      expect(store.error).toBeNull();
      expect(calls.map((c) => [c.method, c.path])).toEqual([
        ['POST', '/api/vipaa/v1/creator/task-groups'],
        ['POST', '/api/vipaa/v1/creator/task-groups/g1/publish'],
        ['POST', '/api/vipaa/v1/creator/task-groups/g1/takedown'],
        ['POST', '/api/vipaa/v1/creator/task-groups/g1/republish'],
        ['POST', '/api/vipaa/v1/creator/task-groups/g1/tasks/batch-append'],
        ['PATCH', '/api/vipaa/v1/creator/task-groups/g1/tasks/t1'],
        ['PUT', '/api/vipaa/v1/creator/task-groups/g1/tasks/reorder'],
        ['DELETE', '/api/vipaa/v1/creator/task-groups/g1/tasks/t1'],
        ['GET', '/api/vipaa/v1/creator/task-groups/g1/codes'],
        ['POST', '/api/vipaa/v1/creator/task-groups/g1/codes'],
        ['POST', '/api/vipaa/v1/creator/task-groups/g1/codes/c1/revoke'],
        ['DELETE', '/api/vipaa/v1/creator/task-groups/g1'],
      ]);
      expect(calls[4]?.body).toEqual({
        tasks: [{ title: 'Task 2', capability_key: 'voice_recite', payload: { text: 'hi' } }],
      });
      expect(calls[6]?.body).toEqual({ task_ids: ['t2', 't1'] });
    });

    it('fetches group tasks and maps primary step_id and payload from steps[0]', async () => {
      const groupSummary = sampleCreatorGroup({ id: 'g1', title: 'Cold Reloaded Group' });
      const rawTask = {
        ...sampleCreatorTask({ id: 't1', task_group_id: 'g1', title: 'Poem 1' }),
        steps: [
          {
            id: 'step_primary',
            step_order: 0,
            capability_key: 'voice_recite' as const,
            payload: { reference_text: '床前明月光' },
          },
          {
            id: 'step_secondary',
            step_order: 1,
            capability_key: 'vision_dictation' as const,
            payload: { prompt: 'secondary' },
          },
        ],
      };

      const { client, calls } = createMockApiClient(async () => ({
        taskGroup: groupSummary,
        tasks: [rawTask],
      }));
      setVipaaApiClient(client);

      const store = useCreatorStore();
      const mapped = await store.fetchGroupTasks('g/1');

      expect(calls[0]).toEqual({
        method: 'GET',
        path: '/api/vipaa/v1/creator/task-groups/g%2F1/tasks',
        options: undefined,
      });
      expect(store.groups).toEqual([groupSummary]);
      expect(mapped).toHaveLength(1);
      expect(mapped[0]?.step_id).toBe('step_primary');
      expect(mapped[0]?.payload).toEqual({ reference_text: '床前明月光' });
      expect(store.activeGroupTasks).toEqual(mapped);
      expect(store.loading).toBe(false);
      expect(store.error).toBeNull();
    });

    it('fetches creator groups from the list endpoint and replaces state', async () => {
      const ownGroup = sampleCreatorGroup({ id: 'g1', title: 'Mine' });
      const starterGroup = sampleCreatorGroup({
        id: 'g2',
        title: 'Official Starter',
        is_official_starter: true,
        status: 'PUBLISHED',
      });

      const { client, calls } = createMockApiClient(async () => ({
        groups: [ownGroup, starterGroup],
      }));
      setVipaaApiClient(client);

      const store = useCreatorStore();
      store.groups = [sampleCreatorGroup({ id: 'stale' })];

      const groups = await store.fetchGroups();

      expect(groups).toEqual([ownGroup, starterGroup]);
      expect(store.groups).toEqual([ownGroup, starterGroup]);
      expect(store.loading).toBe(false);
      expect(store.error).toBeNull();
      expect(calls).toEqual([
        {
          method: 'GET',
          path: '/api/vipaa/v1/creator/task-groups',
          options: undefined,
        },
      ]);
    });

    it('captures error and resets loading when fetching creator groups fails', async () => {
      const { client } = createMockApiClient(async () => {
        throw new Error('GROUP_FETCH_FAILED');
      });
      setVipaaApiClient(client);

      const store = useCreatorStore();
      const existing = sampleCreatorGroup({ id: 'keep' });
      store.groups = [existing];

      await expect(store.fetchGroups()).rejects.toThrow('GROUP_FETCH_FAILED');
      expect(store.error).toBe('GROUP_FETCH_FAILED');
      expect(store.loading).toBe(false);
      expect(store.groups).toEqual([existing]);
    });

    it('captures error message on creator action failure', async () => {
      const { client } = createMockApiClient(async () => {
        throw new Error('FORBIDDEN');
      });
      setVipaaApiClient(client);

      const store = useCreatorStore();
      await expect(store.publishGroup('g1')).rejects.toThrow('FORBIDDEN');
      expect(store.error).toBe('FORBIDDEN');
      expect(store.loading).toBe(false);
    });
  });

  describe('useRecordsStore', () => {
    it('fetches overview, paginated records with nextCursor, record detail, and clears selected record', async () => {
      const overviewData: StatsOverview = {
        today: '2026-12-28',
        days: 14,
        current_streak_days: 5,
        today_effective_study_sec: 240,
        today_remaining_sec_to_light: 0,
        heatmap: [
          {
            date: '2026-12-28',
            effective_study_sec: 240,
            attempt_count: 2,
            all_planned_cleared: true,
            heatmap_level: 2,
          },
        ],
      };

      const summaryItem: StudyRecordSummary = {
        attempt_id: 'a1',
        task_id: 't1',
        task_group_id: 'g1',
        task_group_title: 'Poems',
        title: 'Quiet Night Thought',
        capability_key: 'voice_recite',
        practice_mode: 'EXAM',
        status: 'MANUAL_PASSED',
        ai_score: 78,
        ai_passed: false,
        has_mistakes: true,
        manual_override: true,
        is_task_removed: false,
        is_group_unsubscribed: false,
        created_at: '2026-12-28T08:00:00.000Z',
      };

      const detailItem: StudyRecordDetail = {
        attempt_id: 'a1',
        task_id: 't1',
        task_group_id: 'g1',
        task_group_title: 'Poems',
        capability_key: 'voice_recite',
        practice_mode: 'EXAM',
        status: 'MANUAL_PASSED',
        ai_score: 78,
        ai_passed: false,
        has_mistakes: true,
        manual_override: true,
        manual_override_reason: 'Pronunciation acceptable',
        manual_override_at: '2026-12-28T08:05:00.000Z',
        is_task_removed: false,
        is_group_unsubscribed: false,
        consumption: {
          audio_duration_sec: 15,
          photo_count: null,
          quota_source: 'DAILY_FREE',
        },
        media_status: 'AVAILABLE',
        media_urls: [
          { media_type: 'AUDIO', sort_order: 0, url: 'https://cdn.example.test/a1.webm' },
        ],
        task_content_snapshot: { title: 'Quiet Night Thought' },
        ai_raw_result: { accuracy: 78 },
        created_at: '2026-12-28T08:00:00.000Z',
      };

      const { client, calls } = createMockApiClient(async (call) => {
        if (call.path === '/api/vipaa/v1/stats/overview') {
          return overviewData;
        }
        if (call.path === '/api/vipaa/v1/records') {
          return { items: [summaryItem], next_cursor: 'cursor_page_2' };
        }
        return detailItem;
      });
      setVipaaApiClient(client);

      const store = useRecordsStore();

      const overview = await store.fetchOverview('14');
      expect(overview).toEqual(overviewData);
      expect(store.overview).toEqual(overviewData);

      const page = await store.fetchRecords({ filter: 'MANUAL_PASSED', limit: 10 });
      expect(page).toEqual({ items: [summaryItem], next_cursor: 'cursor_page_2' });
      expect(store.records).toEqual([summaryItem]);
      expect(store.nextCursor).toBe('cursor_page_2');

      const detail = await store.fetchRecordDetail('a1');
      expect(detail).toEqual(detailItem);
      expect(store.selectedRecord).toEqual(detailItem);

      store.clearSelectedRecord();
      expect(store.selectedRecord).toBeNull();

      expect(calls[0]).toEqual({
        method: 'GET',
        path: '/api/vipaa/v1/stats/overview',
        options: { query: { days: '14' } },
      });
      expect(calls[1]).toEqual({
        method: 'GET',
        path: '/api/vipaa/v1/records',
        options: {
          query: {
            filter: 'MANUAL_PASSED',
            date: undefined,
            cursor: undefined,
            limit: 10,
          },
        },
      });
      expect(calls[2]?.path).toBe('/api/vipaa/v1/records/a1');
    });

    it('captures error message when fetching records fails', async () => {
      const { client } = createMockApiClient(async () => {
        throw new Error('SERVER_ERROR');
      });
      setVipaaApiClient(client);

      const store = useRecordsStore();
      await expect(store.fetchRecordDetail('missing')).rejects.toThrow('SERVER_ERROR');
      expect(store.error).toBe('SERVER_ERROR');
      expect(store.loading).toBe(false);
    });
  });

  describe('useStudySettingsStore', () => {
    it('saves study settings and updates state, and deletes account with required payload', async () => {
      const { client, calls } = createMockApiClient(async () => ({ ok: true }));
      setVipaaApiClient(client);

      const store = useStudySettingsStore();

      await store.saveSettings({
        daily_new_limit: 15,
        daily_review_limit: 40,
        fuzzy_pinyin_enabled: true,
      });

      expect(store.dailyNewLimit).toBe(15);
      expect(store.dailyReviewLimit).toBe(40);
      expect(store.fuzzyPinyinEnabled).toBe(true);
      expect(store.saving).toBe(false);
      expect(store.error).toBeNull();

      await store.deleteAccount({ password: 'secret-password' });

      expect(calls[0]).toEqual({
        method: 'PATCH',
        path: '/api/vipaa/v1/me/study-settings',
        body: {
          daily_new_limit: 15,
          daily_review_limit: 40,
          fuzzy_pinyin_enabled: true,
        },
        options: undefined,
      });
      expect(calls[1]).toEqual({
        method: 'DELETE',
        path: '/api/vipaa/v1/me/account',
        body: undefined,
        options: { body: { password: 'secret-password' } },
      });
    });

    it('fetches and updates user profile', async () => {
      const fetchedProfile = {
        account_id: 'acc1',
        nickname: 'Alice',
        bio: 'Learner',
        gender: null,
        locale: 'zh-CN',
      };
      const updatedProfile = {
        ...fetchedProfile,
        nickname: 'Alice Lin',
        locale: 'en-US',
      };

      const { client, calls } = createMockApiClient(async (call) => {
        if (call.method === 'GET' && call.path === '/api/vipaa/v1/me/profile') {
          return { profile: fetchedProfile };
        }
        return { profile: updatedProfile };
      });
      setVipaaApiClient(client);

      const store = useStudySettingsStore();

      const loaded = await store.fetchProfile();
      expect(loaded).toEqual(fetchedProfile);
      expect(store.profile).toEqual(fetchedProfile);
      expect(store.loading).toBe(false);

      const saved = await store.updateProfile({ nickname: 'Alice Lin', locale: 'en-US' });
      expect(saved).toEqual(updatedProfile);
      expect(store.profile).toEqual(updatedProfile);
      expect(store.saving).toBe(false);
      expect(store.error).toBeNull();

      expect(calls).toEqual([
        {
          method: 'GET',
          path: '/api/vipaa/v1/me/profile',
          options: undefined,
        },
        {
          method: 'PATCH',
          path: '/api/vipaa/v1/me/profile',
          body: { nickname: 'Alice Lin', locale: 'en-US' },
          options: undefined,
        },
      ]);
    });

    it('captures error message and leaves settings unchanged on failure', async () => {
      const { client } = createMockApiClient(async () => {
        throw new Error('INVALID_LIMIT');
      });
      setVipaaApiClient(client);

      const store = useStudySettingsStore();
      await expect(
        store.saveSettings({ daily_new_limit: 999, daily_review_limit: 5 })
      ).rejects.toThrow('INVALID_LIMIT');

      expect(store.dailyNewLimit).toBe(10);
      expect(store.dailyReviewLimit).toBe(20);
      expect(store.error).toBe('INVALID_LIMIT');
      expect(store.saving).toBe(false);
    });
  });
});
