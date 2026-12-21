let anchorServerMs: number | null = null;
let anchorPerfMs = 0;

export function syncServerTime(serverTimeMs: number): void {
  if (!Number.isFinite(serverTimeMs) || serverTimeMs <= 0) {
    return;
  }
  anchorServerMs = Math.trunc(serverTimeMs);
  anchorPerfMs = performance.now();
}

export function serverNowMs(): number {
  if (anchorServerMs === null) {
    return Date.now();
  }
  return Math.trunc(anchorServerMs + (performance.now() - anchorPerfMs));
}
