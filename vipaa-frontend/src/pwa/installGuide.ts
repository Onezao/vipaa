/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type InstallEnvironment =
  | 'INSTALLED'
  | 'NATIVE_PROMPT'
  | 'WECHAT'
  | 'IOS_SAFARI'
  | 'SAMSUNG_INTERNET'
  | 'GENERIC';

export interface DetectInstallEnvironmentParams {
  userAgent: string;
  isStandalone: boolean;
  hasBeforeInstallPrompt: boolean;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface InstallGuideManagerOptions {
  localStorage?: StorageLike | null;
  sessionStorage?: StorageLike | null;
  isStandalone?: () => boolean;
  now?: () => number;
}

export const INSTALL_BANNER_SUPPRESSION_MS = 168 * 3600 * 1000;
export const INSTALL_BANNER_SUPPRESSED_UNTIL_KEY = 'vipaa_install_banner_suppressed_until';
export const WECHAT_BANNER_DISMISSED_KEY = 'vipaa_wechat_banner_dismissed';

const WECHAT_UA_REGEX = /MicroMessenger/i;
const SAMSUNG_UA_REGEX = /SamsungBrowser/i;
const IOS_DEVICE_UA_REGEX = /iPhone|iPad|iPod/i;
const IOS_SAFARI_TOKEN_REGEX = /Safari/i;
const IOS_ALT_BROWSER_REGEX = /CriOS|FxiOS|EdgiOS|OPiOS|MicroMessenger/i;

function getDefaultLocalStorage(): StorageLike | null {
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function getDefaultSessionStorage(): StorageLike | null {
  try {
    if (typeof globalThis.sessionStorage !== 'undefined') {
      return globalThis.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function defaultIsStandalone(): boolean {
  try {
    if (typeof globalThis.window === 'undefined') {
      return false;
    }
    const nav = globalThis.navigator as Navigator & { standalone?: boolean };
    if (nav.standalone === true) {
      return true;
    }
    if (typeof globalThis.window.matchMedia === 'function') {
      return globalThis.window.matchMedia('(display-mode: standalone)').matches;
    }
  } catch {
    return false;
  }
  return false;
}

function safeGetItem(storage: StorageLike | null, key: string): string | null {
  if (!storage) {
    return null;
  }
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetItem(storage: StorageLike | null, key: string, value: string): void {
  if (!storage) {
    return;
  }
  try {
    storage.setItem(key, value);
  } catch {
    // Ignore storage quota or privacy-mode errors.
  }
}

export function detectInstallEnvironment(
  params: DetectInstallEnvironmentParams
): InstallEnvironment {
  if (params.isStandalone) {
    return 'INSTALLED';
  }
  if (params.hasBeforeInstallPrompt) {
    return 'NATIVE_PROMPT';
  }

  const ua = params.userAgent;
  if (WECHAT_UA_REGEX.test(ua)) {
    return 'WECHAT';
  }
  if (
    IOS_DEVICE_UA_REGEX.test(ua) &&
    IOS_SAFARI_TOKEN_REGEX.test(ua) &&
    !IOS_ALT_BROWSER_REGEX.test(ua)
  ) {
    return 'IOS_SAFARI';
  }
  if (SAMSUNG_UA_REGEX.test(ua)) {
    return 'SAMSUNG_INTERNET';
  }
  return 'GENERIC';
}

export class InstallGuideManager {
  private readonly localStorage: StorageLike | null;
  private readonly sessionStorage: StorageLike | null;
  private readonly isStandaloneFn: () => boolean;
  private readonly nowFn: () => number;

  constructor(options: InstallGuideManagerOptions = {}) {
    this.localStorage =
      options.localStorage === undefined ? getDefaultLocalStorage() : options.localStorage;
    this.sessionStorage =
      options.sessionStorage === undefined
        ? getDefaultSessionStorage()
        : options.sessionStorage;
    this.isStandaloneFn = options.isStandalone ?? defaultIsStandalone;
    this.nowFn = options.now ?? (() => Date.now());
  }

  public detectInstallEnvironment(
    params: DetectInstallEnvironmentParams
  ): InstallEnvironment {
    return detectInstallEnvironment(params);
  }

  public shouldShowProfileInstallBanner(now?: number): boolean {
    if (this.isStandaloneFn()) {
      return false;
    }

    const currentTime = now ?? this.nowFn();
    const rawUntil = safeGetItem(this.localStorage, INSTALL_BANNER_SUPPRESSED_UNTIL_KEY);
    if (rawUntil !== null) {
      const suppressedUntil = Number(rawUntil);
      if (Number.isFinite(suppressedUntil) && currentTime < suppressedUntil) {
        return false;
      }
    }

    return true;
  }

  public suppressInstallBanner(now?: number): void {
    const currentTime = now ?? this.nowFn();
    const suppressedUntil = currentTime + INSTALL_BANNER_SUPPRESSION_MS;
    safeSetItem(this.localStorage, INSTALL_BANNER_SUPPRESSED_UNTIL_KEY, String(suppressedUntil));
  }

  public shouldShowWeChatTopBanner(userAgent: string): boolean {
    if (!WECHAT_UA_REGEX.test(userAgent)) {
      return false;
    }
    return safeGetItem(this.sessionStorage, WECHAT_BANNER_DISMISSED_KEY) !== '1';
  }

  public dismissWeChatTopBanner(): void {
    safeSetItem(this.sessionStorage, WECHAT_BANNER_DISMISSED_KEY, '1');
  }
}
