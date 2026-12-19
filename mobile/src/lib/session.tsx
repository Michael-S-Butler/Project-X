import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, ApiError, setToken, tokenStore, type Me } from "./api";

interface SessionState {
  ready: boolean;
  token: string | null;
  me: Me | null;
  signIn: (token: string) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
}

const Ctx = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setTok] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);

  const loadMe = useCallback(async () => {
    try {
      setMe(await api.me());
    } catch (err) {
      // The enrollment is gone (deleted or never finished): start over.
      if (err instanceof ApiError && err.status === 401) {
        await tokenStore.set(null);
        setToken(null);
        setTok(null);
        setMe(null);
      }
    }
  }, []);

  useEffect(() => {
    (async () => {
      const t = await tokenStore.get();
      if (t) {
        setToken(t);
        setTok(t);
        await loadMe();
      }
      setReady(true);
    })();
  }, [loadMe]);

  const value = useMemo<SessionState>(
    () => ({
      ready,
      token,
      me,
      signIn: async (t: string) => {
        await tokenStore.set(t);
        setToken(t);
        setTok(t);
        await loadMe();
      },
      signOut: async () => {
        await tokenStore.set(null);
        setToken(null);
        setTok(null);
        setMe(null);
      },
      refresh: loadMe,
    }),
    [ready, token, me, loadMe],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}
