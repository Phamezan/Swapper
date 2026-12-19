import { useEffect, useState } from "react";
import { retryEpoch, retryImageUrl, scheduleRetry, subscribeRetry } from "./retry";

/** Re-renders on every online/backoff retry generation. */
export function useRetryTick() {
  const [tick, setTick] = useState(retryEpoch);
  useEffect(() => {
    setTick(retryEpoch());
    return subscribeRetry(() => setTick(retryEpoch()));
  }, []);
  return tick;
}

type Failure = { urls: string[]; epoch: number };

/** Picks the first candidate URL that has not failed this generation, reloads
 *  it with a cache-bust after a retry, and schedules backoff on error. */
export function useRetryableSource(candidates: readonly (string | null | undefined)[]) {
  const epoch = useRetryTick();
  const [failure, setFailure] = useState<Failure | null>(null);
  const failedNow = failure && failure.epoch === epoch ? failure.urls : [];
  const raw = candidates.find((url): url is string => Boolean(url) && !failedNow.includes(url!)) ?? null;
  const retried = failure !== null;
  const src = raw ? retryImageUrl(raw, epoch, retried) : null;
  const onError = () => {
    if (!raw) return;
    setFailure(current => {
      const urls = current && current.epoch === epoch ? current.urls : [];
      return { urls: urls.includes(raw) ? urls : [...urls, raw], epoch };
    });
    scheduleRetry();
  };
  return { src, key: raw ? `${raw}#${retried ? epoch : 0}` : "", onError, failed: raw === null };
}
