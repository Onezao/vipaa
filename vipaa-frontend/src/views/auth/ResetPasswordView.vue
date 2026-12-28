<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import {
  buildResetPasswordPayload,
  buildSendCodePayload,
  resolveCaptchaImageSrc,
} from '@/utils/authPayload';

interface ApiErrorPayload {
  code?: unknown;
  errorCode?: unknown;
  message?: unknown;
  error?: {
    code?: unknown;
    message?: unknown;
  };
}

interface CaptchaResponsePayload {
  id?: unknown;
  data?: unknown;
}

const CODE_RESEND_SECONDS = 120;
const MIN_PASSWORD_LENGTH = 8;
const CODE_PATTERN = /^\d{6}$/;

const router = useRouter();
const { t } = useI18n();

const account = ref('');
const verificationCode = ref('');
const newPassword = ref('');
const showPassword = ref(false);

const needsCaptcha = ref(false);
const captchaText = ref('');
const captchaId = ref('');
const captchaImageUrl = ref('');

const countdown = ref(0);
const sendingCode = ref(false);
const submitting = ref(false);
const errorMessage = ref('');
const infoMessage = ref('');

let countdownTimer: ReturnType<typeof setInterval> | null = null;

const sendButtonLabel = computed(() =>
  countdown.value > 0
    ? t('auth.resendCodeCountdown', { seconds: countdown.value })
    : t('auth.sendCode')
);

const canSendCode = computed(
  () => !sendingCode.value && countdown.value === 0 && account.value.trim().length > 0
);

const canSubmit = computed(
  () =>
    !submitting.value &&
    account.value.trim().length > 0 &&
    CODE_PATTERN.test(verificationCode.value.trim()) &&
    newPassword.value.length >= MIN_PASSWORD_LENGTH
);

function clearCountdownTimer(): void {
  if (countdownTimer !== null) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function startCountdown(): void {
  clearCountdownTimer();
  countdown.value = CODE_RESEND_SECONDS;
  countdownTimer = setInterval(() => {
    if (countdown.value <= 1) {
      countdown.value = 0;
      clearCountdownTimer();
      return;
    }
    countdown.value -= 1;
  }, 1000);
}

function extractMessage(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== 'object') {
    return fallback;
  }
  const record = payload as ApiErrorPayload;
  if (typeof record.message === 'string' && record.message.length > 0) {
    return record.message;
  }
  if (record.error && typeof record.error.message === 'string' && record.error.message.length > 0) {
    return record.error.message;
  }
  return fallback;
}

function extractCode(payload: unknown): string {
  if (!payload || typeof payload !== 'object') {
    return '';
  }
  const record = payload as ApiErrorPayload;
  if (typeof record.code === 'string') {
    return record.code;
  }
  if (typeof record.errorCode === 'string') {
    return record.errorCode;
  }
  if (record.error && typeof record.error.code === 'string') {
    return record.error.code;
  }
  return '';
}

async function fetchCaptchaChallenge(): Promise<void> {
  try {
    const response = await fetch('/api/auth/v1/captcha', {
      method: 'GET',
      credentials: 'same-origin',
      headers: {
        'X-Requested-With': 'vipaa-pwa',
      },
    });
    if (!response.ok) {
      return;
    }
    const payload = (await response.json()) as CaptchaResponsePayload;
    if (typeof payload.id === 'string' && payload.id.length > 0) {
      captchaId.value = payload.id;
    }
    if (typeof payload.data === 'string' && payload.data.length > 0) {
      captchaImageUrl.value = resolveCaptchaImageSrc(payload.data);
    }
  } catch {
    // Keep existing UI state; user can tap refresh to retry.
  }
}

async function handleCaptchaRequired(payload: unknown): Promise<void> {
  const code = extractCode(payload);
  if (code === 'CAPTCHA_REQUIRED' || code === 'CAPTCHA_INVALID' || code === 'INVALID_CAPTCHA') {
    needsCaptcha.value = true;
    captchaText.value = '';
    await fetchCaptchaChallenge();
  }
}

async function handleRefreshCaptcha(): Promise<void> {
  captchaText.value = '';
  errorMessage.value = '';
  await fetchCaptchaChallenge();
}

function handleCodeInput(event: Event): void {
  const target = event.target as HTMLInputElement;
  verificationCode.value = target.value.replace(/\D/g, '').slice(0, 6);
}

async function handleSendCode(): Promise<void> {
  errorMessage.value = '';
  infoMessage.value = '';

  const trimmedAccount = account.value.trim();
  if (!trimmedAccount) {
    errorMessage.value = t('auth.errorAccountRequired');
    return;
  }

  sendingCode.value = true;
  try {
    const response = await fetch('/api/auth/v1/send-code', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'vipaa-pwa',
      },
      body: JSON.stringify(
        buildSendCodePayload({
          account: trimmedAccount,
          scenario: 'forgot_password',
          captchaId: needsCaptcha.value ? captchaId.value : undefined,
          captchaText: needsCaptcha.value ? captchaText.value : undefined,
        })
      ),
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      await handleCaptchaRequired(payload);
      errorMessage.value = extractMessage(payload, t('auth.errorRequestFailed'));
      return;
    }

    infoMessage.value = t('auth.codeSentSuccess');
    startCountdown();
  } catch {
    errorMessage.value = t('auth.errorNetwork');
  } finally {
    sendingCode.value = false;
  }
}

async function handleSubmit(): Promise<void> {
  errorMessage.value = '';
  infoMessage.value = '';

  const trimmedAccount = account.value.trim();
  const trimmedCode = verificationCode.value.trim();

  if (!trimmedAccount) {
    errorMessage.value = t('auth.errorAccountRequired');
    return;
  }
  if (!CODE_PATTERN.test(trimmedCode)) {
    errorMessage.value = t('auth.errorCodeInvalid');
    return;
  }
  if (newPassword.value.length < MIN_PASSWORD_LENGTH) {
    errorMessage.value = t('auth.errorPasswordTooShort');
    return;
  }

  submitting.value = true;
  try {
    const response = await fetch('/api/auth/v1/reset-password', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'vipaa-pwa',
      },
      body: JSON.stringify(
        buildResetPasswordPayload({
          account: trimmedAccount,
          code: trimmedCode,
          newPassword: newPassword.value,
        })
      ),
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      await handleCaptchaRequired(payload);
      errorMessage.value = extractMessage(payload, t('auth.errorRequestFailed'));
      return;
    }

    infoMessage.value = t('auth.resetSuccess');
    await router.replace('/auth/login');
  } catch {
    errorMessage.value = t('auth.errorNetwork');
  } finally {
    submitting.value = false;
  }
}

onBeforeUnmount(() => {
  clearCountdownTimer();
});
</script>

<template>
  <div class="mx-auto w-full max-w-md space-y-5 py-4">
    <section class="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm">
      <div class="mb-6 flex flex-col items-center text-center">
        <div
          class="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-indigo-600 text-white shadow-sm"
          aria-hidden="true"
        >
          <svg
            class="h-6 w-6"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <rect width="18" height="11" x="3" y="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </svg>
        </div>
        <h1 class="text-xl font-semibold tracking-tight text-slate-900">
          {{ t('auth.resetTitle') }}
        </h1>
        <p class="mt-1 text-sm text-slate-500">
          {{ t('auth.resetSubtitle') }}
        </p>
      </div>

      <div
        v-if="errorMessage"
        role="alert"
        class="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
      >
        {{ errorMessage }}
      </div>

      <div
        v-if="infoMessage"
        role="status"
        class="mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-700"
      >
        {{ infoMessage }}
      </div>

      <form class="space-y-4" novalidate @submit.prevent="handleSubmit">
        <div class="space-y-1.5">
          <label for="reset-account" class="block text-xs font-medium text-slate-700">
            {{ t('auth.accountLabel') }}
          </label>
          <input
            id="reset-account"
            v-model="account"
            type="text"
            autocomplete="username"
            :placeholder="t('auth.accountPlaceholder')"
            class="h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-500 transition-colors focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>

        <div class="space-y-1.5">
          <label for="reset-code" class="block text-xs font-medium text-slate-700">
            {{ t('auth.codeLabel') }}
          </label>
          <div class="flex items-center gap-2">
            <input
              id="reset-code"
              :value="verificationCode"
              type="text"
              inputmode="numeric"
              maxlength="6"
              autocomplete="one-time-code"
              :placeholder="t('auth.codePlaceholder')"
              class="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-sm tracking-widest text-slate-900 tabular-nums placeholder:tracking-normal placeholder:text-slate-500 transition-colors focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              @input="handleCodeInput"
            />
            <button
              type="button"
              :disabled="!canSendCode"
              class="flex h-10 shrink-0 items-center justify-center rounded-xl border border-indigo-200 bg-indigo-50 px-3.5 text-xs font-semibold text-indigo-700 transition-colors hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:cursor-not-allowed disabled:opacity-60 tabular-nums"
              @click="handleSendCode"
            >
              {{ sendButtonLabel }}
            </button>
          </div>
        </div>

        <div class="space-y-1.5">
          <label for="reset-password" class="block text-xs font-medium text-slate-700">
            {{ t('auth.newPasswordLabel') }}
          </label>
          <div class="relative">
            <input
              id="reset-password"
              v-model="newPassword"
              :type="showPassword ? 'text' : 'password'"
              minlength="8"
              autocomplete="new-password"
              :placeholder="t('auth.newPasswordPlaceholder')"
              class="h-10 w-full rounded-xl border border-slate-200 bg-white pl-3.5 pr-10 text-sm text-slate-900 placeholder:text-slate-500 transition-colors focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <button
              type="button"
              class="absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              :aria-label="showPassword ? t('auth.hidePassword') : t('auth.showPassword')"
              @click="showPassword = !showPassword"
            >
              <svg
                v-if="showPassword"
                class="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
                <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
                <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
                <path d="m2 2 20 20" />
              </svg>
              <svg
                v-else
                class="h-4 w-4"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            </button>
          </div>
          <p class="text-[11px] text-slate-500">{{ t('auth.passwordMinHint') }}</p>
        </div>

        <div v-if="needsCaptcha" class="space-y-1.5">
          <label for="reset-captcha" class="block text-xs font-medium text-slate-700">
            {{ t('auth.captchaLabel') }}
          </label>
          <div class="flex items-center gap-2">
            <input
              id="reset-captcha"
              v-model="captchaText"
              type="text"
              autocomplete="off"
              :placeholder="t('auth.captchaPlaceholder')"
              class="h-10 min-w-0 flex-1 rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-500 transition-colors focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
            />
            <button
              type="button"
              class="flex h-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-slate-200 bg-slate-50 px-2.5 text-xs font-medium text-slate-600 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              :aria-label="t('auth.captchaRefresh')"
              @click="handleRefreshCaptcha"
            >
              <img
                v-if="captchaImageUrl"
                :src="captchaImageUrl"
                :alt="t('auth.captchaLabel')"
                class="h-8 w-24 object-contain"
              />
              <span v-else>{{ t('auth.captchaRefresh') }}</span>
            </button>
          </div>
        </div>

        <button
          type="submit"
          :disabled="!canSubmit"
          class="flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {{ submitting ? t('auth.submitting') : t('auth.resetSubmit') }}
        </button>
      </form>

      <div class="mt-5 border-t border-slate-100 pt-4 text-center text-xs text-slate-600">
        <RouterLink
          to="/auth/login"
          class="font-medium text-indigo-600 hover:text-indigo-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          {{ t('auth.backToLogin') }}
        </RouterLink>
      </div>
    </section>
  </div>
</template>
