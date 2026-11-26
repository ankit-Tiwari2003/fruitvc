import { useEffect, useRef, useState } from "react";

const STORAGE_KEY = "fruitvc.keepScreenOn";

function readPreference(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export interface UseWakeLockResult {
  /** Does this browser have the Screen Wake Lock API at all? */
  supported: boolean;
  /** The user's choice (remembered between visits). */
  wanted: boolean;
  setWanted: (wanted: boolean) => void;
  /** True while the browser is actually holding the screen awake right now. */
  active: boolean;
}

/**
 * Keeps the screen from sleeping while the user wants it to.
 *
 * Limit worth knowing: browsers release a wake lock whenever the page is hidden
 * (switching apps, locking the phone), so this only keeps the screen on while
 * FruitVC is in front. We re-request it as soon as the page is visible again.
 */
export function useWakeLock(): UseWakeLockResult {
  const supported = typeof navigator !== "undefined" && "wakeLock" in navigator;
  const [wanted, setWanted] = useState<boolean>(readPreference);
  const [active, setActive] = useState(false);
  const sentinelRef = useRef<WakeLockSentinel | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, wanted ? "1" : "0");
    } catch {
      // storage unavailable (private mode): the choice just isn't remembered
    }
  }, [wanted]);

  useEffect(() => {
    if (!supported || !wanted) return;
    let cancelled = false;

    const acquire = async () => {
      if (document.visibilityState !== "visible" || sentinelRef.current) return;
      try {
        const sentinel = await navigator.wakeLock.request("screen");
        if (cancelled) {
          void sentinel.release().catch(() => undefined);
          return;
        }
        sentinelRef.current = sentinel;
        setActive(true);
        // The browser can release it on its own (page hidden, battery saver).
        sentinel.addEventListener("release", () => {
          if (sentinelRef.current === sentinel) sentinelRef.current = null;
          if (!cancelled) setActive(false);
        });
      } catch {
        // Refused (e.g. battery saver). We'll try again next time the page becomes visible.
        setActive(false);
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void acquire();
    };

    void acquire();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibilityChange);
      const sentinel = sentinelRef.current;
      sentinelRef.current = null;
      if (sentinel) void sentinel.release().catch(() => undefined);
      setActive(false);
    };
  }, [supported, wanted]);

  return { supported, wanted, setWanted, active };
}
