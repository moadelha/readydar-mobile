import { useCallback, useRef } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from 'expo-router';

/**
 * Loads a screen when it's opened, and again when the app comes back to the
 * front after a while. Without the second part, a phone left on Home
 * overnight still showed yesterday's arrivals in the morning.
 */
export function useFresh(load: () => unknown, olderThanMs = 60_000) {
  const latest = useRef(load);
  latest.current = load;
  useFocusEffect(
    useCallback(() => {
      let at = Date.now();
      load();
      const sub = AppState.addEventListener('change', (state) => {
        if (state !== 'active' || Date.now() - at < olderThanMs) return;
        at = Date.now();
        latest.current();
      });
      return () => sub.remove();
    }, [load, olderThanMs]),
  );
}

/** Loads a screen and keeps asking while it's the one on screen and the app is in front. */
export function usePolling(load: () => unknown, everyMs: number) {
  useFocusEffect(
    useCallback(() => {
      load();
      let timer: ReturnType<typeof setInterval> | null = setInterval(load, everyMs);
      const sub = AppState.addEventListener('change', (state) => {
        if (state === 'active') {
          if (timer) return;
          load();
          timer = setInterval(load, everyMs);
        } else if (timer) {
          clearInterval(timer);
          timer = null;
        }
      });
      return () => {
        if (timer) clearInterval(timer);
        sub.remove();
      };
    }, [load, everyMs]),
  );
}
