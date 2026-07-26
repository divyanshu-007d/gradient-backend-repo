'use client';

import type { EventName, IngestEvent } from '@gradient/schema';
import { type GradientInstance, init } from '@gradient/sdk';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * Provider. Boots the SDK in `external` render mode, which means the SDK
 * captures and resolves but never touches the DOM — React owns rendering.
 */

interface GradientContextValue {
  instance: GradientInstance | null;
  track: (name: EventName, extra?: Partial<IngestEvent>) => void;
}

const GradientContext = createContext<GradientContextValue>({
  instance: null,
  // Before boot, tracking is a no-op rather than an error. A missing provider
  // must never break the host page.
  track: () => undefined,
});

export interface GradientProviderProps {
  apiKey: string;
  apiOrigin: string;
  debug?: boolean;
  children: ReactNode;
}

export function GradientProvider({ apiKey, apiOrigin, debug, children }: GradientProviderProps) {
  const [instance, setInstance] = useState<GradientInstance | null>(null);
  const booted = useRef(false);

  useEffect(() => {
    if (booted.current) return;
    booted.current = true;

    let live: GradientInstance | null = null;
    let cancelled = false;

    init({ key: apiKey, apiOrigin, renderMode: 'external', debug: debug ?? false })
      .then((created) => {
        live = created;
        if (cancelled) {
          created.destroy();
          return;
        }
        // Same handle the script-tag path exposes. Makes the running instance
        // inspectable from the console, which is how you check what actually
        // resolved rather than what you expected to resolve.
        (window as unknown as { __gradient?: unknown }).__gradient = created;
        setInstance(created);
      })
      .catch((err) => {
        console.error('[gradient] provider init failed; app is unaffected', err);
      });

    return () => {
      cancelled = true;
      live?.destroy();
    };
  }, [apiKey, apiOrigin, debug]);

  return (
    <GradientContext.Provider
      value={{
        instance,
        track: (name, extra) => instance?.track(name, extra),
      }}
    >
      {children}
    </GradientContext.Provider>
  );
}

export function useGradient(): GradientContextValue {
  return useContext(GradientContext);
}
