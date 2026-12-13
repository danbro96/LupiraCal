import { createAuthStore } from '@danbro96/lupira-expo-oidc/authStore';
import { logDebug, detach, reportOnce } from '@danbro96/lupira-expo-diagnostics/log';
import { setSentryUser } from '@danbro96/lupira-expo-diagnostics/sentryUser';
import { DEFAULT_API_URL, DEFAULT_AUTH_MODE } from '../config';
import { oidc } from '../data/auth/oidc';
import { resetBridge } from '../sync/bridge';
import { engine, notifications } from '../sync/engine';
import { queryClient } from '../sync/queryClient';

export const useAuth = createAuthStore({
  keyPrefix: 'lupira.calendar',
  defaultApiUrl: DEFAULT_API_URL,
  defaultAuthMode: DEFAULT_AUTH_MODE,
  oidc,
  log: logDebug,
  onAccountChange: async () => {
    await notifications.cancelAll();
    await engine.wipe();
    queryClient.clear();
    await resetBridge();
  },
  // A throw here aborts sign-out, and a broken bridge must not keep the user signed in.
  beforeSignOut: async (reason) => {
    if (reason === 'expired') return;
    try {
      await resetBridge();
    } catch (e) {
      reportOnce(e, 'bridge');
    }
  },
});

useAuth.subscribe((s, prev) => {
  if (s.user?.sub !== prev.user?.sub) detach(setSentryUser(s.user?.sub ?? null), 'sentry:user');
});
