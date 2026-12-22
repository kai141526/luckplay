import { useMemo, useRef, type PointerEvent } from 'react';
import { resolvePackTemplate } from './catalog';
import { getProceduralFoilUrl } from './proceduralCanvas';
import type { PackCoverLayer, PackCoverViewProps } from './types';

export function PackCoverView({
  config,
  className = '',
  editable = false,
  selectedLayerIdx,
  onSelectLayer,
  onChangeLayers,
}: PackCoverViewProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const resolved = useMemo(() => resolvePackTemplate(config.templateCode), [config.templateCode]);

  const bgUrl = useMemo(() => {
    if (resolved.isCustomMedia && config.customMediaUrl?.trim()) {
      return config.customMediaUrl.trim();
    }
    if (resolved.template.category === 'PROCEDURAL') {
      return getProceduralFoilUrl(resolved.template, 'full');
    }
    return resolved.template.coverUrl;
  }, [config.customMediaUrl, resolved]);

  const sortedLayers = useMemo(
    () =>
      (config.layers ?? [])
        .slice(0, 3)
        .map((layer, origIdx) => ({ layer, origIdx }))
        .sort((a, b) => (a.layer.z ?? a.origIdx + 1) - (b.layer.z ?? b.origIdx + 1)),
    [config.layers],
  );

  function handleLayerPointerDown(origIdx: number, e: PointerEvent<HTMLDivElement>) {
    if (!editable || !onChangeLayers || !stageRef.current) return;
    e.preventDefault();
    onSelectLayer?.(origIdx);

    const stageRect = stageRef.current.getBoundingClientRect();
    if (!stageRect.width || !stageRect.height) return;

    const currentLayers = (config.layers ?? []).slice(0, 3);
    const startLayer = currentLayers[origIdx];
    if (!startLayer) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const baseX = startLayer.x;
    const baseY = startLayer.y;

    const onMove = (ev: globalThis.PointerEvent) => {
      const dxPct = ((ev.clientX - startX) / stageRect.width) * 100;
      const dyPct = ((ev.clientY - startY) / stageRect.height) * 100;
      const next: PackCoverLayer[] = currentLayers.map((ly, i) =>
        i === origIdx
          ? {
              ...ly,
              x: Math.round(Math.max(5, Math.min(95, baseX + dxPct)) * 10) / 10,
              y: Math.round(Math.max(5, Math.min(95, baseY + dyPct)) * 10) / 10,
            }
          : ly,
      );
      onChangeLayers(next);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  }

  return (
    <div
      className={`lp-pack-cover${resolved.template.category === '3D_STUDIO' || resolved.isCustomMedia ? ' is-photo-cover' : ''} ${className}`.trim()}
      data-template-code={resolved.template.code}
      data-template-fallback={resolved.isFallback ? '1' : '0'}
    >
      <div className="lp-pack-inner">
        {bgUrl ? (
          <img className="lp-pack-base-img" src={bgUrl} alt={config.title || resolved.template.name} draggable={false} />
        ) : (
          <div className="lp-pack-fallback-fill" />
        )}

        {config.showTitleOnCover && config.title && (
          <div className={`lp-pack-title-lockup${resolved.template.lightInk ? ' is-dark-ink' : ''}`}>
            <span>{config.title}</span>
          </div>
        )}

        <div ref={stageRef} className="lp-pack-layers-stage" data-editable={editable ? '1' : '0'}>
          {sortedLayers.map(({ layer, origIdx }) => {
            const isSelected = editable && selectedLayerIdx === origIdx;
            return (
              <div
                key={`${layer.skuId ?? 'layer'}-${origIdx}`}
                className={`lp-pack-layer${editable ? ' is-draggable' : ''}${isSelected ? ' is-selected' : ''}`}
                style={{
                  left: `${layer.x}%`,
                  top: `${layer.y}%`,
                  zIndex: layer.z ?? origIdx + 1,
                  transform: `translate(-50%, -50%) rotate(${layer.rot ?? 0}deg) scale(${layer.scale ?? 1})`,
                }}
                onPointerDown={(e) => handleLayerPointerDown(origIdx, e)}
              >
                <img src={layer.img} alt="" draggable={false} />
              </div>
            );
          })}
        </div>

        <div className="lp-pack-sheen" aria-hidden="true" />
      </div>
    </div>
  );
}
