import { useEffect, useRef, useState } from "react";
import {
  createRetryGate, MAX_RETRIES, retryDelayMs, retryImageUrl, subscribeOnlineRetry,
} from "./retry";

/** Per-request bounded retry: schedules its own backoff, stops after success,
 *  and wakes once on the browser `online` event if still failing. */
export function useRetry(keepRetrying = false) {
  const gate = useRef(createRetryGate());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const unsubscribe = subscribeOnlineRetry(() => {
      if (!gate.current.online()) return;
      if (timer.current !== undefined) clearTimeout(timer.current);
      timer.current = undefined;
      setTick(value => value + 1);
    });
    return () => {
      unsubscribe();
      if (timer.current !== undefined) clearTimeout(timer.current);
      timer.current = undefined;
      gate.current.reset();
    };
  }, []);

  const retry = (key = "") => {
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
    const attempt = gate.current.failure();
    if (attempt === null && !keepRetrying) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      setTick(value => value + 1);
    }, retryDelayMs(attempt ?? MAX_RETRIES - 1, key));
  };

  const settled = () => {
    gate.current.reset();
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
  };

  return { tick, retry, settled };
}

type Failure = { urls: string[]; round: number };

/** Picks the first candidate URL that has not failed this round, reloads it
 *  with a cache-bust on each bounded retry, and forgets retry state on load. */
export function useRetryableSource(candidates: readonly (string | null | undefined)[]) {
  const gate = useRef(createRetryGate());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const mounted = useRef(false);
  const [round, setRound] = useState(0);
  const [failure, setFailure] = useState<Failure | null>(null);
  const failedNow = failure && failure.round === round ? failure.urls : [];
  const raw = candidates.find((url): url is string => Boolean(url) && !failedNow.includes(url!)) ?? null;
  const retried = round > 0;
  const src = raw ? retryImageUrl(raw, round, retried) : null;

  useEffect(() => {
    mounted.current = true;
    const unsubscribe = subscribeOnlineRetry(() => {
      if (!gate.current.online()) return;
      if (timer.current !== undefined) clearTimeout(timer.current);
      timer.current = undefined;
      setFailure(null);
      setRound(value => value + 1);
    });
    return () => {
      mounted.current = false;
      unsubscribe();
      if (timer.current !== undefined) clearTimeout(timer.current);
      timer.current = undefined;
      gate.current.reset();
    };
  }, []);

  const onError = () => {
    if (!raw) return;
    setFailure(current => {
      const urls = current && current.round === round ? current.urls : [];
      return { urls: urls.includes(raw) ? urls : [...urls, raw], round };
    });
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
    const attempt = gate.current.failure();
    if (attempt === null) return;
    timer.current = setTimeout(() => {
      timer.current = undefined;
      if (!mounted.current) return;
      setFailure(null);
      setRound(value => value + 1);
    }, retryDelayMs(attempt, raw));
  };

  const onLoad = () => {
    gate.current.reset();
    if (timer.current !== undefined) {
      clearTimeout(timer.current);
      timer.current = undefined;
    }
  };

  return { src, key: raw ? `${raw}#${round}` : "", onError, onLoad, failed: raw === null };
}
