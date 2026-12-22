import { useEffect, useRef } from 'react';
import { resolveUnboxContainer } from './registry';
import { getTierKey, getTierTiming, sampleUnboxTimeline } from './timeline';
import type { UnboxController, UnboxStageGLProps } from './types';

function detectReducedMotion(explicit?: boolean): boolean {
  if (explicit !== undefined) return explicit;
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Single-instance WebGL2 unboxing stage shared by Web reveal theater & Admin "Preview 3D Unbox" modal.
 * Strictly releases GPU resources and invokes WEBGL_lose_context on unmount.
 */
export function UnboxStageGL({
  containerType = 'FOIL_POUCH',
  packConfig,
  tier = 0,
  timeSec,
  autoPlay = true,
  reducedMotion,
  className = '',
  onFrame,
  onComplete,
}: UnboxStageGLProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<UnboxController | null>(null);
  const onFrameRef = useRef(onFrame);
  const onCompleteRef = useRef(onComplete);
  onFrameRef.current = onFrame;
  onCompleteRef.current = onComplete;

  const configKey = JSON.stringify({
    templateCode: packConfig.templateCode,
    customMediaUrl: packConfig.customMediaUrl ?? '',
    layers: packConfig.layers ?? [],
  });

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const descriptor = resolveUnboxContainer(containerType);
    if (!descriptor.mount) return;

    const controller = descriptor.mount(el, { packConfig });
    controllerRef.current = controller;

    return () => {
      controller.destroy();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    };
    // Re-mount cleanly when container type or pack cover config changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [containerType, configKey]);

  useEffect(() => {
    const controller = controllerRef.current;
    if (!controller) return;
    const reduced = detectReducedMotion(reducedMotion);

    if (timeSec !== undefined) {
      const frame = sampleUnboxTimeline(timeSec, tier, reduced);
      controller.renderFrame(frame);
      onFrameRef.current?.(frame);
      return;
    }

    if (!autoPlay) {
      const frame = sampleUnboxTimeline(0.6, tier, reduced);
      controller.renderFrame(frame);
      onFrameRef.current?.(frame);
      return;
    }

    const totalLen = getTierTiming(getTierKey(tier)).length;
    let rafId = 0;
    let startTs = 0;
    let finished = false;

    const tick = (ts: number) => {
      if (!startTs) startTs = ts;
      const elapsed = Math.min(totalLen, (ts - startTs) / 1000);
      const frame = sampleUnboxTimeline(elapsed, tier, reduced);
      controller.renderFrame(frame);
      onFrameRef.current?.(frame);
      if (elapsed >= totalLen) {
        if (!finished) {
          finished = true;
          onCompleteRef.current?.();
        }
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [autoPlay, containerType, configKey, reducedMotion, tier, timeSec]);

  return (
    <div
      ref={hostRef}
      className={`lp-unbox-stage ${className}`.trim()}
      data-container-type={containerType}
      style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: '#030508' }}
    />
  );
}
