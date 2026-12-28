<!-- /** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */ -->
<script setup lang="ts">
import { computed, ref } from 'vue';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { getVipaaAuthSession } from '@/stores/apiClient';
import { buildLoginPayload, resolveCaptchaImageSrc } from '@/utils/authPayload';

interface ApiErrorPayload {
  code?: unknown;
  errorCode?: unknown;
  message?: unknown;
  needsCaptcha?: unknown;
  captchaImageUrl?: unknown;
  captchaId?: unknown;
  error?: {
    code?: unknown;
    message?: unknown;
  };
  data?: {
    needsCaptcha?: unknown;
    captchaImageUrl?: unknown;
    captchaId?: unknown;
  };
}

interface LoginSuccessPayload {
  access_token?: unknown;
  accessToken?: unknown;
  data?: {
    access_token?: unknown;
    accessToken?: unknown;
  };
}

const route = useRoute();
const router = useRouter();
const { t } = useI18n();

const account = ref('');
const password = ref('');
const showPassword = ref(false);
const rememberMe = ref(true);
const needsCaptcha = ref(false);
const captchaCode = ref('');
const captchaId = ref('');
const captchaImageUrl = ref('');
const submitting = ref(false);
const errorMessage = ref('');

const canSubmit = computed(() => {
  if (submitting.value) {
    return false;
  }
  if (!account.value.trim() || !password.value) {
    return false;
  }
  if (needsCaptcha.value && !captchaCode.value.trim()) {
    return false;
  }
  return true;
});

function resolveSafeRedirect(): string {
  const redirectParam = route.query.redirect;
  if (
    typeof redirectParam === 'string' &&
    redirectParam.startsWith('/') &&
    !redirectParam.startsWith('//')
  ) {
    return redirectParam;
  }
  return '/home';
}

function extractMessage(payload: ApiErrorPayload | null, fallback: string): string {
  if (!payload) {
    return fallback;
  }
  if (typeof payload.message === 'string' && payload.message.length > 0) {
    return payload.message;
  }
  if (payload.error && typeof payload.error.message === 'string' && payload.error.message.length > 0) {
    return payload.error.message;
  }
  return fallback;
}

function extractCode(payload: ApiErrorPayload | null): string {
  if (!payload) {
    return '';
  }
  if (typeof payload.code === 'string') {
    return payload.code;
  }
  if (typeof payload.errorCode === 'string') {
    return payload.errorCode;
  }
  if (payload.error && typeof payload.error.code === 'string') {
    return payload.error.code;
  }
  return '';
}

function extractAccessToken(payload: LoginSuccessPayload | null): string | null {
  if (!payload) {
    return null;
  }
  if (typeof payload.access_token === 'string' && payload.access_token.length > 0) {
    return payload.access_token;
  }
  if (typeof payload.accessToken === 'string' && payload.accessToken.length > 0) {
    return payload.accessToken;
  }
  if (payload.data) {
    if (typeof payload.data.access_token === 'string' && payload.data.access_token.length > 0) {
      return payload.data.access_token;
    }
    if (typeof payload.data.accessToken === 'string' && payload.data.accessToken.length > 0) {
      return payload.data.accessToken;
    }
  }
  return null;
}

interface CaptchaResponsePayload {
  id?: unknown;
  data?: unknown;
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

async function applyCaptchaPayload(payload: ApiErrorPayload | null): Promise<void> {
  if (!payload) {
    return;
  }
  const code = extractCode(payload);
  const flagged =
    code === 'CAPTCHA_REQUIRED' ||
    code === 'CAPTCHA_INVALID' ||
    code === 'INVALID_CAPTCHA' ||
    payload.needsCaptcha === true ||
    payload.data?.needsCaptcha === true;
  if (flagged) {
    needsCaptcha.value = true;
  }
  const imageCandidate = payload.captchaImageUrl ?? payload.data?.captchaImageUrl;
  if (typeof imageCandidate === 'string' && imageCandidate.length > 0) {
    captchaImageUrl.value = resolveCaptchaImageSrc(imageCandidate);
  }
  const idCandidate = payload.captchaId ?? payload.data?.captchaId;
  if (typeof idCandidate === 'string' && idCandidate.length > 0) {
    captchaId.value = idCandidate;
  }
  const isInvalidCaptcha = code === 'CAPTCHA_INVALID' || code === 'INVALID_CAPTCHA';
  if (flagged && (!captchaImageUrl.value || isInvalidCaptcha)) {
    captchaCode.value = '';
    await fetchCaptchaChallenge();
  }
}

async function handleRefreshCaptcha(): Promise<void> {
  captchaCode.value = '';
  errorMessage.value = '';
  await fetchCaptchaChallenge();
}

async function handleSubmit(): Promise<void> {
  errorMessage.value = '';

  const trimmedAccount = account.value.trim();
  if (!trimmedAccount) {
    errorMessage.value = t('auth.errorAccountRequired');
    return;
  }
  if (!password.value) {
    errorMessage.value = t('auth.errorPasswordRequired');
    return;
  }
  if (needsCaptcha.value && !captchaCode.value.trim()) {
    errorMessage.value = t('auth.errorCaptchaRequired');
    return;
  }

  submitting.value = true;
  try {
    const requestBody = buildLoginPayload({
      account: trimmedAccount,
      password: password.value,
      rememberMe: rememberMe.value,
      captchaText: needsCaptcha.value ? captchaCode.value : undefined,
      captchaId: needsCaptcha.value ? captchaId.value : undefined,
    });

    const response = await fetch('/api/auth/v1/token?grant_type=password', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'vipaa-pwa',
      },
      body: JSON.stringify(requestBody),
    });

    let payload: unknown = null;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }

    if (!response.ok) {
      const errorPayload = payload && typeof payload === 'object' ? (payload as ApiErrorPayload) : null;
      await applyCaptchaPayload(errorPayload);
      errorMessage.value = extractMessage(errorPayload, t('auth.errorRequestFailed'));
      return;
    }

    const successPayload =
      payload && typeof payload === 'object' ? (payload as LoginSuccessPayload) : null;
    const accessToken = extractAccessToken(successPayload);
    if (!accessToken) {
      errorMessage.value = t('auth.errorRequestFailed');
      return;
    }

    getVipaaAuthSession().setAccessToken(accessToken);
    await router.replace(resolveSafeRedirect());
  } catch {
    errorMessage.value = t('auth.errorNetwork');
  } finally {
    submitting.value = false;
  }
}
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
            <path d="M12 6v12" />
            <path d="M4 19.5v-15A2.5 2.5 0 0 1 6.5 2H12v20H6.5a2.5 2.5 0 0 1 0-5H20" />
            <path d="M12 2h5.5A2.5 2.5 0 0 1 20 4.5v15a2.5 2.5 0 0 1-2.5 2.5H12" />
          </svg>
        </div>
        <h1 class="text-xl font-semibold tracking-tight text-slate-900">
          {{ t('auth.loginTitle') }}
        </h1>
        <p class="mt-1 text-sm text-slate-500">
          {{ t('auth.loginSubtitle') }}
        </p>
      </div>

      <div
        v-if="errorMessage"
        role="alert"
        class="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700"
      >
        {{ errorMessage }}
      </div>

      <form class="space-y-4" novalidate @submit.prevent="handleSubmit">
        <div class="space-y-1.5">
          <label for="login-account" class="block text-xs font-medium text-slate-700">
            {{ t('auth.accountLabel') }}
          </label>
          <input
            id="login-account"
            v-model="account"
            type="text"
            autocomplete="username"
            :placeholder="t('auth.accountPlaceholder')"
            class="h-10 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-500 transition-colors focus:border-indigo-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
          />
        </div>

        <div class="space-y-1.5">
          <label for="login-password" class="block text-xs font-medium text-slate-700">
            {{ t('auth.passwordLabel') }}
          </label>
          <div class="relative">
            <input
              id="login-password"
              v-model="password"
              :type="showPassword ? 'text' : 'password'"
              autocomplete="current-password"
              :placeholder="t('auth.passwordPlaceholder')"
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
        </div>

        <div v-if="needsCaptcha" class="space-y-1.5">
          <label for="login-captcha" class="block text-xs font-medium text-slate-700">
            {{ t('auth.captchaLabel') }}
          </label>
          <div class="flex items-center gap-2">
            <input
              id="login-captcha"
              v-model="captchaCode"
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

        <div class="flex items-center justify-between pt-0.5">
          <label class="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600">
            <input
              v-model="rememberMe"
              type="checkbox"
              class="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>{{ t('auth.rememberMe') }}</span>
          </label>
          <RouterLink
            to="/auth/reset-password"
            class="text-xs font-medium text-indigo-600 hover:text-indigo-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            {{ t('auth.forgotPassword') }}
          </RouterLink>
        </div>

        <button
          type="submit"
          :disabled="!canSubmit"
          class="flex h-10 w-full items-center justify-center rounded-xl bg-indigo-600 px-4 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {{ submitting ? t('auth.submitting') : t('auth.loginSubmit') }}
        </button>
      </form>

      <div class="mt-5 border-t border-slate-100 pt-4 text-center text-xs text-slate-600">
        <span>{{ t('auth.noAccount') }}</span>
        <RouterLink
          to="/auth/register"
          class="ml-1 font-medium text-indigo-600 hover:text-indigo-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
        >
          {{ t('auth.goToRegister') }}
        </RouterLink>
      </div>
    </section>
  </div>
</template>
