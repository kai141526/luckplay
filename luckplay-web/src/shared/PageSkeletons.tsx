/**
 * Page-matched Velvet Glass Shimmer Skeletons.
 * Mirrors the exact layout geometry of Lobby, Pack Detail, Vault, and Orders
 * so cold initial loads never collapse into generic text or mismatched empty blocks.
 */

export function PackGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="lp-pack-grid" aria-busy="true" aria-label="Loading packs">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="lp-pack-card lp-skel-pack-card">
          <div className="lp-skel lp-skel-pack-cover" />
          <div className="lp-skel-pack-body">
            <div className="lp-skel-chip-row">
              <span className="lp-skel lp-skel-chip" style={{ width: 58 }} />
              <span className="lp-skel lp-skel-chip" style={{ width: 66 }} />
            </div>
            <div className="lp-skel lp-skel-line" style={{ width: '82%', height: 18 }} />
            <div className="lp-skel lp-skel-line" style={{ width: '48%', height: 22 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function LobbyPageSkeleton() {
  return (
    <div className="lp-lobby-page" aria-busy="true" aria-label="Loading lobby">
      <div className="lp-lobby-layout">
        <div className="lp-lobby-main">
          {/* Hero Carousel Skeleton */}
          <div className="lp-skel lp-skel-hero" />

          {/* Featured Packs Section Skeleton */}
          <section className="lp-home-sec">
            <div className="lp-sec-head lp-packs-head">
              <div className="lp-skel lp-skel-line" style={{ width: 170, height: 26 }} />
              <div className="lp-packs-head-tools">
                <div className="lp-skel lp-skel-pill" style={{ width: 112, height: 36 }} />
                <div className="lp-skel lp-skel-pill" style={{ width: 120, height: 36 }} />
              </div>
            </div>

            <div className="lp-filter-bar">
              <div className="lp-filter-chips">
                {[64, 78, 86, 72].map((w, idx) => (
                  <span key={idx} className="lp-skel lp-skel-pill" style={{ width: w, height: 34 }} />
                ))}
              </div>
              <div className="lp-filter-chips">
                {[62, 76, 72].map((w, idx) => (
                  <span key={idx} className="lp-skel lp-skel-pill" style={{ width: w, height: 34 }} />
                ))}
              </div>
            </div>

            <PackGridSkeleton count={4} />
          </section>
        </div>

        {/* Sticky Right Rail Skeleton: Top 24H Trophy + Live Pulls */}
        <div className="lp-lobby-rail">
          <section className="lp-top-hits-rail lp-skel-rail-card">
            <div className="lp-trophy-head">
              <div className="lp-skel lp-skel-line" style={{ width: 116, height: 18 }} />
              <div style={{ display: 'flex', gap: 6 }}>
                <span className="lp-skel lp-skel-chip" style={{ width: 32, height: 24 }} />
                <span className="lp-skel lp-skel-chip" style={{ width: 32, height: 24 }} />
                <span className="lp-skel lp-skel-chip" style={{ width: 32, height: 24 }} />
              </div>
            </div>
            <div className="lp-skel-trophy-body">
              <div className="lp-skel lp-skel-trophy-slab" />
              <div className="lp-skel-chip-row" style={{ justifyContent: 'center' }}>
                <span className="lp-skel lp-skel-chip" style={{ width: 42 }} />
                <span className="lp-skel lp-skel-chip" style={{ width: 64 }} />
                <span className="lp-skel lp-skel-chip" style={{ width: 78 }} />
              </div>
              <div className="lp-skel lp-skel-line" style={{ width: '76%', height: 16 }} />
              <div className="lp-skel lp-skel-line" style={{ width: '44%', height: 22 }} />
              <div className="lp-skel lp-skel-pill" style={{ width: '100%', height: 38 }} />
            </div>
          </section>

          <aside className="lp-live-rail lp-skel-rail-card">
            <div className="lp-live-rail-head">
              <div className="lp-skel lp-skel-line" style={{ width: 108, height: 18 }} />
              <span className="lp-skel lp-skel-chip" style={{ width: 54 }} />
            </div>
            <div className="lp-live-list">
              {[0, 1, 2, 3].map((k) => (
                <div key={k} className="lp-live-row lp-skel-live-row">
                  <div className="lp-skel lp-skel-live-thumb" />
                  <div className="lp-live-meta" style={{ gap: 7 }}>
                    <div className="lp-skel-chip-row">
                      <span className="lp-skel lp-skel-chip" style={{ width: 52 }} />
                      <span className="lp-skel lp-skel-chip" style={{ width: 68 }} />
                    </div>
                    <div className="lp-skel lp-skel-line" style={{ width: '88%', height: 14 }} />
                    <div className="lp-skel lp-skel-line" style={{ width: '56%', height: 14 }} />
                  </div>
                </div>
              ))}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}

export function PackDetailSkeleton() {
  return (
    <div className="lp-pack-detail-page" aria-busy="true" aria-label="Loading pack details">
      {/* 1. Top Cinema Stage Skeleton */}
      <section className="lp-cinema-stage lp-skel-cinema">
        <div className="lp-stage-header">
          <div className="lp-skel lp-skel-pill" style={{ width: 112, height: 34 }} />
          <div className="lp-skel lp-skel-line" style={{ width: 240, height: 30, margin: '0 auto' }} />
          <div className="lp-stage-top-spacer" aria-hidden="true" />
        </div>

        <div className="lp-stage-meta">
          <span className="lp-skel lp-skel-chip" style={{ width: 72, height: 24 }} />
          <span className="lp-skel lp-skel-chip" style={{ width: 56, height: 24 }} />
          <span className="lp-skel lp-skel-chip" style={{ width: 124, height: 24 }} />
        </div>

        <div className="lp-skel-stage-arena">
          <div className="lp-skel lp-skel-stage-pack" />
        </div>

        <div className="lp-stage-controls">
          <div className="lp-skel lp-skel-pill" style={{ width: 280, height: 42 }} />
          <div className="lp-skel lp-skel-pill" style={{ width: 240, height: 46 }} />
          <div className="lp-skel lp-skel-pill" style={{ width: 150, height: 46 }} />
        </div>
      </section>

      {/* 2. Bottom 6-Col Potential Hits Grid Skeleton */}
      <section className="lp-contents-section">
        <div className="lp-contents-head">
          <div className="lp-contents-title-grp">
            <div className="lp-skel" style={{ width: 32, height: 42, borderRadius: 6 }} />
            <div className="lp-skel lp-skel-line" style={{ width: 156, height: 24 }} />
            <span className="lp-skel lp-skel-chip" style={{ width: 40, height: 24 }} />
          </div>
          <div className="lp-skel lp-skel-pill" style={{ width: 126, height: 36 }} />
        </div>

        <div className="lp-contents-grid">
          {Array.from({ length: 6 }, (_, idx) => (
            <div key={idx} className="lp-pool-tile lp-skel-pool-tile">
              <div className="lp-pool-labels">
                <span className="lp-skel lp-skel-chip" style={{ width: 52, height: 20 }} />
                <span className="lp-skel lp-skel-chip" style={{ width: 56, height: 20 }} />
              </div>
              <div className="lp-pool-art-wrap">
                <div className="lp-skel lp-skel-pool-card" />
              </div>
              <div className="lp-skel lp-skel-line" style={{ width: '86%', height: 15 }} />
              <div className="lp-skel lp-skel-line" style={{ width: '56%', height: 18 }} />
              <div className="lp-skel-chip-row">
                <span className="lp-skel lp-skel-chip" style={{ width: 50 }} />
                <span className="lp-skel lp-skel-chip" style={{ width: 46 }} />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

export function VaultGridSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div className="lp-vault-grid" aria-busy="true" aria-label="Loading vault items">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="lp-vault-card lp-skel-vault-card">
          <div className="lp-vault-card-top">
            <div className="lp-skel-chip-row">
              <span className="lp-skel lp-skel-chip" style={{ width: 50 }} />
              <span className="lp-skel lp-skel-chip" style={{ width: 60 }} />
            </div>
            <span className="lp-skel" style={{ width: 20, height: 20, borderRadius: 5 }} />
          </div>
          <div className="lp-skel lp-skel-vault-art" />
          <div className="lp-vault-card-body" style={{ gap: 8 }}>
            <div className="lp-skel lp-skel-line" style={{ width: '84%', height: 16 }} />
            <div className="lp-vault-card-prices">
              <div className="lp-skel lp-skel-line" style={{ width: 76, height: 22 }} />
              <div className="lp-skel lp-skel-line" style={{ width: 76, height: 22 }} />
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
              <div className="lp-skel lp-skel-pill" style={{ flex: 1, height: 34 }} />
              <div className="lp-skel lp-skel-pill" style={{ flex: 1, height: 34 }} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function VaultPageSkeleton() {
  return (
    <div className="lp-vault-page" aria-busy="true" aria-label="Loading vault">
      <div className="lp-vault-head">
        <div style={{ display: 'grid', gap: 8 }}>
          <span className="lp-skel lp-skel-chip" style={{ width: 74 }} />
          <div className="lp-skel lp-skel-line" style={{ width: 200, height: 30 }} />
          <div className="lp-skel lp-skel-line" style={{ width: 320, height: 16 }} />
        </div>
        <div className="lp-vault-head-actions">
          {[104, 96, 108, 96].map((w, i) => (
            <div key={i} className="lp-skel lp-skel-pill" style={{ width: w, height: 38 }} />
          ))}
        </div>
      </div>

      <div className="lp-vault-kpis">
        {[0, 1, 2].map((k) => (
          <div key={k} className="lp-kpi-card">
            <div className="lp-skel lp-skel-line" style={{ width: 88, height: 13 }} />
            <div className="lp-skel lp-skel-line" style={{ width: 118, height: 26, marginTop: 6 }} />
          </div>
        ))}
      </div>

      <div className="lp-vault-toolbar">
        <div className="lp-filter-chips">
          <span className="lp-skel lp-skel-pill" style={{ width: 84, height: 34 }} />
          <span className="lp-skel lp-skel-pill" style={{ width: 72, height: 34 }} />
        </div>
        <div className="lp-vault-controls">
          {[108, 108, 104, 152].map((w, i) => (
            <span key={i} className="lp-skel lp-skel-pill" style={{ width: w, height: 36 }} />
          ))}
        </div>
      </div>

      <VaultGridSkeleton count={4} />
    </div>
  );
}

export function OrdersListSkeleton({ count = 4 }: { count?: number }) {
  return (
    <div style={{ display: 'grid', gap: 12 }} aria-busy="true" aria-label="Loading orders">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="lp-card lp-skel-order-row">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div style={{ display: 'grid', gap: 8, flex: 1 }}>
              <div className="lp-skel-chip-row">
                <span className="lp-skel lp-skel-chip" style={{ width: 72 }} />
                <span className="lp-skel lp-skel-line" style={{ width: 180, height: 16 }} />
              </div>
              <div className="lp-skel lp-skel-line" style={{ width: '58%', height: 14 }} />
            </div>
            <div style={{ display: 'grid', gap: 8, justifyItems: 'end' }}>
              <div className="lp-skel lp-skel-line" style={{ width: 92, height: 22 }} />
              <div className="lp-skel lp-skel-pill" style={{ width: 86, height: 30 }} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
