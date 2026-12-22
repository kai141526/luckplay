import { useMemo, useState } from 'react';
import { resolveSlabVariant } from './agencies';
import { renderBackLabelSvg, renderFrontLabelSvg } from './labelSvg';
import { computeSlabRegionVars, getPsaPaperAssetUrl, getSlabPlateAssetUrl } from './sheets';
import type { SlabCardViewProps } from './types';

export function SlabCardView(props: SlabCardViewProps) {
  const {
    frontImageUrl,
    backImageUrl,
    alt = '',
    className = '',
    size = 'grid',
    showBack: controlledBack,
    onToggleBack,
    allowFlip = true,
    renderMode,
    gradeEntity,
    gradeScore,
    gradeLabel,
    gradeSub,
    conditionType,
    title,
    year,
    series,
    printing,
  } = props;

  const [internalBack, setInternalBack] = useState(false);
  const hasBack = Boolean(backImageUrl && backImageUrl.trim());
  const isBack = hasBack && (controlledBack !== undefined ? controlledBack : internalBack);

  const resolved = useMemo(
    () =>
      resolveSlabVariant({
        renderMode,
        gradeEntity,
        gradeScore,
        gradeLabel,
        gradeSub,
        conditionType,
      }),
    [renderMode, gradeEntity, gradeScore, gradeLabel, gradeSub, conditionType],
  );

  const displayInput = useMemo(
    () => ({ title, year, series, printing }),
    [title, year, series, printing],
  );

  const labelMarkup = useMemo(() => {
    if (resolved.mode !== 'AUTO_SLAB') return '';
    return isBack
      ? renderBackLabelSvg(displayInput, resolved)
      : renderFrontLabelSvg(displayInput, resolved);
  }, [displayInput, isBack, resolved]);

  function handleFlip() {
    if (!hasBack) return;
    const next = !isBack;
    if (controlledBack === undefined) setInternalBack(next);
    onToggleBack?.(next);
  }

  const activeImage = isBack && backImageUrl ? backImageUrl : frontImageUrl;

  if (resolved.mode === 'DIRECT_PHOTO') {
    return (
      <div
        className={`lp-slab-root lp-direct-photo lp-sz-${size} ${className}`.trim()}
        data-render-mode="DIRECT_PHOTO"
      >
        <img className="lp-direct-img" src={activeImage} alt={alt || title || ''} draggable={false} />
        {hasBack && allowFlip && (
          <button
            type="button"
            className="lp-slab-flip-btn"
            onClick={handleFlip}
            aria-label={isBack ? 'Show front' : 'Show back'}
            title={isBack ? 'Show front' : 'Show back'}
          >
            ↻
          </button>
        )}
      </div>
    );
  }

  // AUTO_SLAB mode: either photographic 12-variant holder OR neutral gray acrylic fallback
  const variant = resolved.variant;
  const regionStyle = variant ? computeSlabRegionVars(variant, isBack) : undefined;
  const plateUrl = variant ? getSlabPlateAssetUrl(variant, isBack) : '';
  const showPsaPaper = variant === 'psa' && !isBack;

  return (
    <div
      className={`lp-slab-root lp-case lp-sz-${size}${variant ? ' is-photo-slab' : ' is-neutral-slab'}${isBack ? ' is-back' : ''} ${className}`.trim()}
      data-render-mode="AUTO_SLAB"
      data-holder={resolved.entity || 'NEUTRAL'}
      data-photo={variant ?? 'neutral'}
      data-neutral-fallback={resolved.isNeutralFallback ? '1' : '0'}
      style={regionStyle}
    >
      <div className="lp-glass">
        <div className="lp-window">
          <img className="lp-card-art" src={activeImage} alt={alt || title || ''} draggable={false} />
        </div>
        {plateUrl && (
          <img className="lp-photo" src={plateUrl} alt="" aria-hidden="true" draggable={false} />
        )}
        <div className="lp-label">
          {showPsaPaper && (
            <img className="lp-psa-paper" src={getPsaPaperAssetUrl()} alt="" aria-hidden="true" draggable={false} />
          )}
          <div className="lp-label-svg-host" dangerouslySetInnerHTML={{ __html: labelMarkup }} />
        </div>
        <div className="lp-specular" aria-hidden="true" />
      </div>
      {hasBack && allowFlip && (
        <button
          type="button"
          className="lp-slab-flip-btn"
          onClick={handleFlip}
          aria-label={isBack ? 'Show front' : 'Show back'}
          title={isBack ? 'Show front' : 'Show back'}
        >
          ↻
        </button>
      )}
    </div>
  );
}
