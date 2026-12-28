<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import AppDialog from '@/components/ui/AppDialog.vue';
import { AUTH_TOKEN_STORAGE_KEY } from '@/router/guard';
import { useStudySettingsStore } from '@/stores/studySettings.store';

const router = useRouter();
const { t } = useI18n();
const studySettingsStore = useStudySettingsStore();

const deleteDialogOpen = ref(false);
const confirmPassword = ref('');
const errorMessage = ref('');

function openDeleteDialog(): void {
  confirmPassword.value = '';
  errorMessage.value = '';
  deleteDialogOpen.value = true;
}

async function handleDeleteAccount(): Promise<void> {
  if (!confirmPassword.value) {
    errorMessage.value = t('auth.errorPasswordRequired');
    return;
  }
  errorMessage.value = '';
  try {
    await studySettingsStore.deleteAccount({ password: confirmPassword.value });
    deleteDialogOpen.value = false;
    try {
      globalThis.localStorage?.removeItem(AUTH_TOKEN_STORAGE_KEY);
    } catch {
      // Ignore storage access errors in restricted environments.
    }
    await router.push({ name: 'auth-login' });
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : t('errors.UNKNOWN');
  }
}
</script>

<template>
  <div class="space-y-4">
    <!-- Password change honest placeholder -->
    <section class="space-y-2 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <h2 class="text-sm font-semibold text-slate-900">{{ t('me.passwordSectionTitle') }}</h2>
      <p class="text-xs leading-relaxed text-slate-600">{{ t('me.passwordPlaceholderHint') }}</p>
      <button
        type="button"
        class="inline-flex h-8 items-center rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50"
        @click="router.push({ name: 'auth-reset-password' })"
      >
        {{ t('me.goResetPassword') }}
      </button>
    </section>

    <!-- Phone rebind honest placeholder -->
    <section class="space-y-2 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm">
      <h2 class="text-sm font-semibold text-slate-900">{{ t('me.rebindPhoneTitle') }}</h2>
      <p class="text-xs leading-relaxed text-slate-600">{{ t('me.rebindPhoneHint') }}</p>
    </section>

    <!-- Danger zone -->
    <section class="space-y-3 rounded-2xl border border-rose-200 bg-white p-4 shadow-sm">
      <h2 class="text-sm font-semibold text-rose-700">{{ t('me.dangerZoneTitle') }}</h2>
      <p class="text-xs leading-relaxed text-slate-600">{{ t('me.deleteAccountHint') }}</p>
      <button
        type="button"
        class="inline-flex h-9 w-full items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-xs font-semibold text-rose-700 transition hover:bg-rose-100"
        @click="openDeleteDialog"
      >
        {{ t('me.deleteAccount') }}
      </button>
    </section>

    <AppDialog
      :open="deleteDialogOpen"
      :title="t('me.deleteAccountDialogTitle')"
      @close="deleteDialogOpen = false"
    >
      <div class="space-y-3">
        <p class="text-xs leading-relaxed text-slate-600">
          {{ t('me.deleteAccountDialogDesc') }}
        </p>
        <div class="space-y-1.5">
          <label class="block text-xs font-semibold text-slate-700">
            {{ t('me.deleteAccountPasswordLabel') }}
          </label>
          <input
            v-model="confirmPassword"
            type="password"
            :placeholder="t('me.deleteAccountPasswordPlaceholder')"
            class="h-10 w-full rounded-xl border border-slate-300 bg-white px-3.5 text-sm text-slate-900 focus:border-rose-500 focus:outline-none focus:ring-2 focus:ring-rose-100"
          />
        </div>
        <p
          v-if="errorMessage"
          class="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
          role="alert"
        >
          {{ errorMessage }}
        </p>
      </div>

      <template #footer>
        <button
          type="button"
          class="inline-flex h-9 items-center rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          @click="deleteDialogOpen = false"
        >
          {{ t('me.cancelAction') }}
        </button>
        <button
          type="button"
          :disabled="studySettingsStore.saving"
          class="inline-flex h-9 items-center rounded-xl bg-rose-600 px-3.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
          @click="handleDeleteAccount"
        >
          {{ t('me.deleteAccountConfirm') }}
        </button>
      </template>
    </AppDialog>
  </div>
</template>
