// Monotonic server-time synchronization anchored to X-Server-Time-Ms (Architecture §5.2).
// All client countdowns and write-request signatures derive timestamps from serverNowMs()
// so tampering with local device clock cannot skew timers or fail ±60s signature verification.

let anchorServerMs: number | null = null;
let anchorPerfMs = 0;

export function syncServerTime(serverTimeMs: number): void {
  if (!Number.isFinite(serverTimeMs) || serverTimeMs <= 0) {
    return;
  }
  anchorServerMs = Math.trunc(serverTimeMs);
  anchorPerfMs = performance.now();
}

export function syncServerTimeFromResponse(res: Response): void {
  const headerVal = res.headers.get('X-Server-Time-Ms');
  if (!headerVal) {
    return;
  }
  const parsed = Number(headerVal);
  if (Number.isFinite(parsed) && parsed > 0) {
    syncServerTime(parsed);
  }
}

export function serverNowMs(): number {
  if (anchorServerMs === null) {
    return Date.now();
  }
  return Math.trunc(anchorServerMs + (performance.now() - anchorPerfMs));
}
