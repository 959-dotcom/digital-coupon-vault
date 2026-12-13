'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useSessionReady } from '@/components/app-shell';
import { useAuth } from '@/lib/auth-store';
import { copy } from '@/lib/copy';
import type { LoginResponse } from '@/lib/types';

export default function HubContinuePage() {
  const ready = useSessionReady();
  const setSession = useAuth((state) => state.setSession);
  const router = useRouter();

  useEffect(() => {
    if (!ready) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch('/api/auth/hub/session', { cache: 'no-store', credentials: 'same-origin' });
        if (!response.ok) {
          throw new Error('hub');
        }
        const session = (await response.json()) as LoginResponse;
        if (cancelled) {
          return;
        }
        if (!session?.accessToken || !session.user) {
          router.replace('/login?error=hub');
          return;
        }
        setSession(session.accessToken, session.user);
        try {
          await fetch('/api/auth/hub/session', { method: 'POST', cache: 'no-store', credentials: 'same-origin' });
        } catch {
          // The bridge cookie expires on its own. The session is already stored.
        }
        if (!cancelled) {
          router.replace('/catalog');
        }
      } catch {
        if (!cancelled) {
          router.replace('/login?error=hub');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [ready, router, setSession]);

  return <p className="px-5 py-16 text-center text-sm text-ink/60">{copy.states.loading}</p>;
}
