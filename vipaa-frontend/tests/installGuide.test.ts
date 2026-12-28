/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { detectInstallEnvironment } from '@/pwa/installGuide';

describe('detectInstallEnvironment', () => {
  it('detects installed, native prompt, WeChat, iOS Safari, Samsung Internet, and generic browsers', () => {
    expect(
      detectInstallEnvironment({
        userAgent: 'Mozilla/5.0',
        isStandalone: true,
        hasBeforeInstallPrompt: true,
      })
    ).toBe('INSTALLED');

    expect(
      detectInstallEnvironment({
        userAgent: 'Mozilla/5.0',
        isStandalone: false,
        hasBeforeInstallPrompt: true,
      })
    ).toBe('NATIVE_PROMPT');

    expect(
      detectInstallEnvironment({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) MicroMessenger/8.0',
        isStandalone: false,
        hasBeforeInstallPrompt: false,
      })
    ).toBe('WECHAT');

    expect(
      detectInstallEnvironment({
        userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
        isStandalone: false,
        hasBeforeInstallPrompt: false,
      })
    ).toBe('IOS_SAFARI');

    expect(
      detectInstallEnvironment({
        userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S918B) SamsungBrowser/25.0',
        isStandalone: false,
        hasBeforeInstallPrompt: false,
      })
    ).toBe('SAMSUNG_INTERNET');

    expect(
      detectInstallEnvironment({
        userAgent: 'Mozilla/5.0 (Linux; Android 14) Chrome/125.0',
        isStandalone: false,
        hasBeforeInstallPrompt: false,
      })
    ).toBe('GENERIC');
  });
});
