'use client';

import { useEffect, useState } from 'react';
import { getAuth, isAvailable, type AccountUser, type AuthModule } from './adapter';

/** The signed-in player (null for a guest), whether accounts are available here, and lib/auth itself. */
export function useAccount() {
  const [state, setState] = useState<{ ready: boolean; available: boolean; user: AccountUser | null; auth: AuthModule | null }>({ ready: false, available: false, user: null, auth: null });
  useEffect(() => {
    let live = true;
    let off: (() => void) | undefined;
    void getAuth().then(async (auth) => {
      if (!live) return;
      if (!auth || !isAvailable(auth)) return setState({ ready: true, available: false, user: null, auth });
      const user = await auth.getUser().catch(() => null);
      if (!live) return;
      setState({ ready: true, available: true, user, auth });
      off = auth.onAuthChange((_e, u) => live && setState((s) => ({ ...s, user: u })));
    });
    return () => {
      live = false;
      off?.();
    };
  }, []);
  return state;
}
