import { AppState } from 'react-native';
import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { useRouter } from 'expo-router';
import {
  api,
  ApiError,
  AuthUser,
  StoredSession,
  readStoredSession,
  writeStoredSession,
  clearStoredSession,
  saveHeldSession,
  registerForceLogoutHandler,
  registerSessionRefreshHandler,
} from './api';
import { unregisterPush } from './push';

interface AuthContextValue {
  session: StoredSession | null;
  isLoading: boolean;
  /** 'CONFIRM_EMAIL' when the password is right but the address isn't confirmed yet. */
  login: (email: string, password: string) => Promise<'OK' | 'CONFIRM_EMAIL'>;
  /** Creates the host account. It can't sign in until its email is confirmed. */
  register: (payload: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    phone?: string;
    country?: string;
    acceptedTerms: boolean;
  }) => Promise<void>;
  logout: () => Promise<void>;
  updateSessionUser: (patch: Partial<AuthUser>) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Sign-in refused because the account isn't a host's; the login screen words it in the app's language. */
export const HOSTS_ONLY = 'HOSTS_ONLY';

/**
 * router.replace() only swaps the CURRENT screen — it leaves everything
 * already pushed underneath it (e.g. host/profile sitting on top of
 * (host-tabs)) still in the stack's back-history. Every place we change who's
 * logged in (login, logout, register, a forced session-expiry logout) needs
 * to clear that history first, or pressing back after switching accounts/
 * roles pops back into the PREVIOUS session's still-mounted screens — stale
 * data, and no re-check that the new session is even allowed to see them.
 */
function resetNavigationStack(router: ReturnType<typeof useRouter>) {
  if (router.canDismiss()) router.dismissAll();
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<StoredSession | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const router = useRouter();

  useEffect(() => {
    readStoredSession().then((stored) => {
      setSession(stored);
      setIsLoading(false);
    });
  }, []);

  /**
   * Is the account behind this phone's session still there? A deleted
   * account (a demo that was removed) keeps a valid access token for up to
   * 15 minutes, and the API then answers 404 "User not found" rather than
   * 401 — so nothing signed the app out, and Profile (with Log out) waited
   * forever for a user that no longer exists. Checked when the app opens
   * and each time it comes back to the front; a network error changes
   * nothing.
   */
  const sessionToken = session?.accessToken ?? null;
  useEffect(() => {
    if (!sessionToken) return;
    const check = () => {
      const token = sessionToken;
      api.users.getMe(token).catch(async (err) => {
        if (err instanceof ApiError && (err.status === 404 || err.status === 401 || err.status === 403)) {
          await clearStoredSession();
          setSession(null);
          resetNavigationStack(router);
          router.replace('/login');
        }
      });
    };
    check();
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      void saveHeldSession();
      check();
    });
    return () => sub.remove();
  }, [sessionToken, router]);

  useEffect(() => {
    registerForceLogoutHandler(() => {
      setSession(null);
      resetNavigationStack(router);
      router.replace('/login');
    });
  }, [router]);

  useEffect(() => {
    // A silent token refresh only changes React state when the user's own
    // details changed (a co-host's permissions, a name). A new token alone
    // doesn't: api.ts sends the newest token whatever a screen passes, and
    // a new `session` object made every open screen load all over again —
    // twice on each app open after 15 minutes.
    registerSessionRefreshHandler((next) => {
      setSession((prev) =>
        prev && prev.user.id === next.user.id && JSON.stringify(prev.user) === JSON.stringify(next.user) ? prev : next,
      );
    });
  }, []);

  const persist = useCallback(async (next: StoredSession) => {
    await writeStoredSession(next);
    setSession(next);
  }, []);

  const login = useCallback(
    async (email: string, password: string): Promise<'OK' | 'CONFIRM_EMAIL'> => {
      const res = await api.auth.login(email, password);
      if ('requiresEmailVerification' in res) return 'CONFIRM_EMAIL';
      // Any other answer without a session is an admin account's second factor.
      if (!('accessToken' in res)) throw new ApiError(403, HOSTS_ONLY);
      if (res.user.role !== 'HOST') {
        await api.auth.logout(res.refreshToken).catch(() => {});
        throw new ApiError(403, HOSTS_ONLY);
      }
      await persist(res);
      resetNavigationStack(router);
      router.replace('/(host-tabs)/dashboard');
      return 'OK';
    },
    [persist, router],
  );

  const register = useCallback(
    async (payload: {
      email: string;
      password: string;
      firstName: string;
      lastName: string;
      phone?: string;
      country?: string;
      acceptedTerms: boolean;
    }) => {
      await api.auth.register({ ...payload, role: 'HOST' });
    },
    [],
  );

  const logout = useCallback(async () => {
    if (session) {
      // Before the session goes: the API needs it to know whose phone this was.
      const tellServer = async () => {
        await unregisterPush(session.accessToken);
        // The stored pair: a silent refresh rotates it without touching `session`.
        const stored = await readStoredSession();
        await api.auth.logout((stored ?? session).refreshToken);
      };
      // Best-effort, and never a long wait on a bad connection: signed out here regardless.
      await Promise.race([tellServer().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 5000))]);
    }
    await clearStoredSession();
    setSession(null);
    resetNavigationStack(router);
    router.replace('/login');
  }, [session, router]);

  /** Patches fields on the current session's user without a full re-login. */
  const updateSessionUser = useCallback((patch: Partial<AuthUser>) => {
    setSession((prev) => (prev ? { ...prev, user: { ...prev.user, ...patch } } : prev));
    // Onto the stored pair, never the one in React state: a silent refresh
    // rotates the tokens without touching `session`, and writing the old
    // refresh token back signed the host out at the next refresh.
    void readStoredSession().then((stored) => {
      if (stored) return writeStoredSession({ ...stored, user: { ...stored.user, ...patch } });
    });
  }, []);

  return (
    <AuthContext.Provider value={{ session, isLoading, login, register, logout, updateSessionUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

export { ApiError };
export type { AuthUser };
