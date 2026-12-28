<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AppDialog from '@/components/ui/AppDialog.vue';
import {
  useCreatorStore,
  type CreatorCodeItem,
  type SubscriptionCodeType,
} from '@/stores/creator.store';

const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const creatorStore = useCreatorStore();

const groupId = computed(() => String(route.params.groupId ?? ''));
const codeType = ref<SubscriptionCodeType>('SINGLE_USE');
const maxUses = ref(10);
const revokeTarget = ref<CreatorCodeItem | null>(null);
const errorMessage = ref('');

const codes = computed(() =>
  creatorStore.activeGroupCodes.filter((item) => item.task_group_id === groupId.value)
);

function getStatusLabel(status: CreatorCodeItem['status']): string {
  if (status === 'ACTIVE') return t('create.codeStatusActive');
  if (status === 'EXHAUSTED') return t('create.codeStatusExhausted');
  if (status === 'EXPIRED') return t('create.codeStatusExpired');
  return t('create.codeStatusRevoked');
}

function getStatusClass(status: CreatorCodeItem['status']): string {
  if (status === 'ACTIVE') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'REVOKED') return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-slate-100 text-slate-600 border-slate-200';
}

async function loadCodes(): Promise<void> {
  if (!groupId.value) {
    return;
  }
  errorMessage.value = '';
  try {
    await creatorStore.fetchCodes(groupId.value);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('create.loadFailed');
  }
}

async function handleCreateCode(): Promise<void> {
  if (!groupId.value) {
    return;
  }
  errorMessage.value = '';
  try {
    await creatorStore.createCode(groupId.value, {
      code_type: codeType.value,
      max_uses: codeType.value === 'LIMITED_SHARED' ? maxUses.value : 1,
    });
    await creatorStore.fetchCodes(groupId.value);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('create.loadFailed');
  }
}

async function confirmRevoke(): Promise<void> {
  if (!revokeTarget.value || !groupId.value) {
    return;
  }
  errorMessage.value = '';
  try {
    await creatorStore.revokeCode(groupId.value, revokeTarget.value.id);
    revokeTarget.value = null;
    await creatorStore.fetchCodes(groupId.value);
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('create.loadFailed');
    revokeTarget.value = null;
  }
}

onMounted(() => {
  void loadCodes();
});
</script>

<template>
  <div class="space-y-4">
    <!-- Quick back link -->
    <div class="flex items-center justify-between gap-2">
      <button
        type="button"
        class="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        @click="router.push({ name: 'creator-group-tasks', params: { groupId } })"
      >
        {{ t('create.backToTasks') }}
      </button>
    </div>

    <!-- Create code card -->
    <section class="space-y-3 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <h2 class="text-sm font-semibold text-slate-900">{{ t('create.createCode') }}</h2>

      <form class="space-y-3" @submit.prevent="handleCreateCode">
        <div class="space-y-1.5">
          <span class="block text-xs font-medium text-slate-600">{{ t('create.codeTypeLabel') }}</span>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              class="inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition"
              :class="
                codeType === 'SINGLE_USE'
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              "
              @click="codeType = 'SINGLE_USE'"
            >
              {{ t('create.codeTypeSingle') }}
            </button>
            <button
              type="button"
              class="inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition"
              :class="
                codeType === 'LIMITED_SHARED'
                  ? 'border-indigo-600 bg-indigo-50 text-indigo-700'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
              "
              @click="codeType = 'LIMITED_SHARED'"
            >
              {{ t('create.codeTypeLimited') }}
            </button>
          </div>
        </div>

        <div v-if="codeType === 'LIMITED_SHARED'" class="space-y-1.5">
          <label class="block text-xs font-medium text-slate-600">
            {{ t('create.maxUsesLabel') }}
          </label>
          <input
            v-model.number="maxUses"
            type="number"
            min="2"
            max="500"
            class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 tabular-nums focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <button
          type="submit"
          :disabled="creatorStore.loading"
          class="inline-flex h-9 w-full items-center justify-center rounded-xl bg-indigo-600 text-xs font-semibold text-white transition hover:bg-indigo-700 disabled:opacity-50"
        >
          {{ t('create.createCode') }}
        </button>
      </form>
    </section>

    <p
      v-if="errorMessage"
      class="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
      role="alert"
    >
      {{ errorMessage }}
    </p>

    <!-- Codes list -->
    <section
      v-if="codes.length === 0"
      class="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center shadow-sm"
    >
      <p class="text-xs text-slate-500">{{ t('create.emptyCodes') }}</p>
    </section>

    <ul v-else class="space-y-2.5">
      <li
        v-for="item in codes"
        :key="item.id"
        class="rounded-2xl border border-slate-200/80 bg-white p-3.5 shadow-sm"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <p class="font-mono text-sm font-semibold tracking-wider text-slate-900">
              {{ item.code }}
            </p>
            <p class="mt-0.5 text-xs text-slate-500 tabular-nums">
              {{
                item.max_uses !== null
                  ? t('create.codeUsedLabel', { used: item.used_count, max: item.max_uses })
                  : t('create.codeUsedUnlimited', { used: item.used_count })
              }}
            </p>
          </div>

          <span
            class="inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[11px] font-medium"
            :class="getStatusClass(item.status)"
          >
            {{ getStatusLabel(item.status) }}
          </span>
        </div>

        <div
          v-if="item.status === 'ACTIVE'"
          class="mt-3 flex justify-end border-t border-slate-100 pt-2.5"
        >
          <button
            type="button"
            class="inline-flex h-7 items-center rounded-lg border border-rose-200 bg-white px-2.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
            @click="revokeTarget = item"
          >
            {{ t('create.revokeCode') }}
          </button>
        </div>
      </li>
    </ul>

    <!-- Revoke dialog -->
    <AppDialog
      :open="revokeTarget !== null"
      :title="t('create.revokeCodeTitle')"
      @close="revokeTarget = null"
    >
      <p class="text-sm text-slate-600">{{ t('create.revokeCodeDesc') }}</p>
      <template #footer>
        <button
          type="button"
          class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          @click="revokeTarget = null"
        >
          {{ t('me.cancelAction') }}
        </button>
        <button
          type="button"
          class="inline-flex h-9 items-center rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700"
          @click="confirmRevoke"
        >
          {{ t('create.revokeCodeConfirm') }}
        </button>
      </template>
    </AppDialog>
  </div>
</template>
