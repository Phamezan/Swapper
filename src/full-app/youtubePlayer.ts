export const YOUTUBE_ORIGIN = 'https://www.youtube-nocookie.com';
export type PlayerInfo = { currentTime?: number; duration?: number; playerState?: number; muted?: boolean };

export function playerMessage(event: Pick<MessageEvent, 'source' | 'origin' | 'data'>, source: MessageEventSource | null): PlayerInfo | 'error' | null {
  if (!source || event.source !== source || ![YOUTUBE_ORIGIN, 'https://www.youtube.com'].includes(event.origin)) return null;
  let message;
  try { message = typeof event.data === 'string' ? JSON.parse(event.data) : event.data; } catch { return null; }
  if (message?.event === 'onError') return 'error';
  if (!message || !['infoDelivery', 'initialDelivery'].includes(message.event) || !message.info || typeof message.info !== 'object') return null;
  const info: PlayerInfo = {};
  for (const key of ['currentTime', 'duration'] as const) {
    const value = message.info[key];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) info[key] = value;
  }
  if ([-1, 0, 1, 2, 3, 5].includes(message.info.playerState)) info.playerState = message.info.playerState;
  if (typeof message.info.muted === 'boolean') info.muted = message.info.muted;
  return info;
}

/** YouTube's own controls (quality, captions, chapters); `fs=0` because fullscreen is ours, with the moment rail and sidebar. */
export function embedUrl(videoId: string, origin: string, segment?: { start?: number; end?: number; startSec?: number; endSec?: number }): string {
  const params = new URLSearchParams({ enablejsapi: '1', controls: '1', fs: '0', rel: '0', playsinline: '1', autoplay: '1', origin });
  const start = segment?.start ?? segment?.startSec, end = segment?.end ?? segment?.endSec;
  if (typeof start === 'number' && Number.isFinite(start) && start > 0) params.set('start', String(Math.floor(start)));
  if (typeof end === 'number' && Number.isFinite(end) && end > 0) params.set('end', String(Math.floor(end)));
  return `${YOUTUBE_ORIGIN}/embed/${videoId}?${params}`;
}

export type HandshakeTimers = {
  setInterval: (cb: () => void, ms?: number) => unknown;
  clearInterval: (id: any) => void;
  setTimeout: (cb: () => void, ms?: number) => unknown;
  clearTimeout: (id: any) => void;
};

/** Pings the player now and every `intervalMs` until `stop` (its first answer) or `timeoutMs`, which calls `onTimeout`. */
export function startHandshake(
  ping: () => void,
  onTimeout: () => void,
  intervalMs = 500,
  timeoutMs = 20000,
  timers: HandshakeTimers = globalThis,
): () => void {
  const timer = timers.setInterval(ping, intervalMs);
  const timeout = timers.setTimeout(() => { stop(); onTimeout(); }, timeoutMs);
  function stop() { timers.clearInterval(timer); timers.clearTimeout(timeout); }
  ping();
  return stop;
}
