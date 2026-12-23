package oracle

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Service struct {
	mu        sync.RWMutex
	providers map[string]SourceProvider
	pub       QuotePublisher
	devMock   bool
	clock     func() time.Time
}

func NewService(devMock bool, pub QuotePublisher, clock func() time.Time) *Service {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	if pub == nil {
		pub = NewMemoryPublisher()
	}
	s := &Service{
		providers: make(map[string]SourceProvider, len(AllCanonicalSources)),
		pub:       pub,
		devMock:   devMock,
		clock:     clock,
	}
	// Register all 5 canonical sources: MockReplay when devMock=true, strict UnauthorizedStub otherwise (zero outbound calls).
	for _, code := range AllCanonicalSources {
		if devMock {
			s.providers[code] = NewMockReplayProvider(code, clock)
		} else {
			s.providers[code] = NewUnauthorizedStubProvider(code)
		}
	}
	return s
}

// RegisterProvider allows plugging in a live SourceProvider (e.g. PriceCharting/Collectr/Renaiss/Yuyu-tei/SNKRDUNK)
// without touching Zone 2 or any downstream component.
func (s *Service) RegisterProvider(p SourceProvider) {
	if p == nil {
		return
	}
	code := NormalizeSourceCode(p.SourceCode())
	if !IsValidSourceCode(code) {
		return
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.providers[code] = p
}

func (s *Service) ListSources() []SourceStatusDTO {
	s.mu.RLock()
	defer s.mu.RUnlock()
	codes := make([]string, 0, len(s.providers))
	for c := range s.providers {
		codes = append(codes, c)
	}
	sort.Strings(codes)
	out := make([]SourceStatusDTO, 0, len(codes))
	for _, c := range codes {
		p := s.providers[c]
		out = append(out, SourceStatusDTO{
			SourceCode: c,
			Mode:       p.Mode(),
			Authorized: p.IsAuthorized(),
			Subject:    SubjectForSource(c),
		})
	}
	return out
}

func isEligibleCardSKUType(t string) bool {
	u := strings.ToUpper(strings.TrimSpace(t))
	return u == "RAW_CARD" || u == "GRADED_CARD"
}

// FetchAndPublish executes source-isolated quote collection and publishes each source batch
// onto the dedicated LUCKPLAY_ORACLE_QUOTES stream (oracle.quote.v1.<source_code>).
func (s *Service) FetchAndPublish(ctx context.Context, req FetchBatchRequest) (FetchBatchResponse, error) {
	batchNo := strings.TrimSpace(req.BatchNo)
	if batchNo == "" {
		batchNo = fmt.Sprintf("ORC%s", s.clock().UTC().Format("20060102150405"))
	}
	scope := NormalizeSourceCode(req.SourceScope)
	if scope == "" {
		scope = "ALL"
	}

	resp := FetchBatchResponse{
		BatchNo:       batchNo,
		StreamName:    StreamOracleQuotes,
		Quotes:        make([]RawQuote, 0),
		FailedSources: make(map[string]string),
	}

	// Offline replay override path (allowed only in devMock mode or test harness)
	if len(req.ReplayOverrides) > 0 {
		if !s.devMock {
			return FetchBatchResponse{}, ErrSourceNotAuthorized
		}
		bySrc := make(map[string][]RawQuote)
		for _, q := range req.ReplayOverrides {
			src := NormalizeSourceCode(q.SourceCode)
			if scope != "ALL" && src != scope {
				continue
			}
			q.SourceCode = src
			if q.ObservedAtUTC == "" {
				q.ObservedAtUTC = s.clock().UTC().Format(time.RFC3339Nano)
			}
			bySrc[src] = append(bySrc[src], q)
			resp.Quotes = append(resp.Quotes, q)
		}
		for src, qs := range bySrc {
			if req.PublishToNATS && s.pub != nil {
				if err := s.pub.PublishSourceBatch(ctx, QuoteBatchMessage{
					BatchNo:        batchNo,
					SourceCode:     src,
					ProviderMode:   ModeMockReplay,
					Quotes:         qs,
					PublishedAtUTC: s.clock().UTC().Format(time.RFC3339Nano),
				}); err != nil {
					resp.FailedSources[src] = "publish_failed: " + err.Error()
					continue
				}
				resp.PublishedCount += len(qs)
			}
		}
		return resp, nil
	}

	var targetSources []string
	if scope == "ALL" {
		s.mu.RLock()
		for c := range s.providers {
			targetSources = append(targetSources, c)
		}
		s.mu.RUnlock()
		sort.Strings(targetSources)
	} else {
		if !IsValidSourceCode(scope) {
			return FetchBatchResponse{}, ErrUnknownSource
		}
		targetSources = []string{scope}
	}

	nowStr := s.clock().UTC().Format(time.RFC3339Nano)
	for _, src := range targetSources {
		s.mu.RLock()
		prov, ok := s.providers[src]
		s.mu.RUnlock()
		if !ok {
			resp.FailedSources[src] = ErrUnknownSource.Error()
			continue
		}

		// Filter strictly to card SKUs — standard/sealed products NEVER trigger oracle fetches.
		rawItems := req.ItemsBySource[src]
		eligible := make([]FetchItem, 0, len(rawItems))
		for _, it := range rawItems {
			if !isEligibleCardSKUType(it.SKUType) {
				resp.SkippedNonCard++
				continue
			}
			eligible = append(eligible, it)
		}
		if len(eligible) == 0 {
			continue
		}

		// Fault-isolated per-source execution: unauthorized or failing source never aborts other sources.
		if !prov.IsAuthorized() {
			resp.FailedSources[src] = ErrSourceNotAuthorized.Error()
			continue
		}
		quotes, err := prov.FetchBatch(ctx, eligible)
		if err != nil {
			resp.FailedSources[src] = err.Error()
			if req.PublishToNATS && s.pub != nil {
				_ = s.pub.PublishSourceBatch(ctx, QuoteBatchMessage{
					BatchNo:        batchNo,
					SourceCode:     src,
					ProviderMode:   prov.Mode(),
					SourceError:    err.Error(),
					PublishedAtUTC: nowStr,
				})
			}
			continue
		}

		for i := range quotes {
			quotes[i].SourceCode = src
			if quotes[i].ObservedAtUTC == "" {
				quotes[i].ObservedAtUTC = nowStr
			}
		}
		resp.Quotes = append(resp.Quotes, quotes...)

		if req.PublishToNATS && s.pub != nil {
			if err := s.pub.PublishSourceBatch(ctx, QuoteBatchMessage{
				BatchNo:        batchNo,
				SourceCode:     src,
				ProviderMode:   prov.Mode(),
				Quotes:         quotes,
				PublishedAtUTC: nowStr,
			}); err != nil {
				resp.FailedSources[src] = "publish_failed: " + err.Error()
				continue
			}
			resp.PublishedCount += len(quotes)
		}
	}

	return resp, nil
}

// Handler exposes internal S2S endpoints on :18712 only (never mounted on public :18711).
type Handler struct {
	svc   *Service
	clock func() time.Time
}

func NewHandler(svc *Service, clock func() time.Time) *Handler {
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Handler{svc: svc, clock: clock}
}

func (h *Handler) writeJSON(w http.ResponseWriter, status int, code, msg string, data any) {
	nowMs := h.clock().UTC().UnixMilli()
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("X-Server-Time-Ms", strconv.FormatInt(nowMs, 10))
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"code":           code,
		"message":        msg,
		"server_time_ms": nowMs,
		"data":           data,
	})
}

func (h *Handler) HandleInternalListSources(w http.ResponseWriter, _ *http.Request) {
	h.writeJSON(w, http.StatusOK, "OK", "", map[string]any{
		"stream_name": StreamOracleQuotes,
		"sources":     h.svc.ListSources(),
	})
}

func (h *Handler) HandleInternalFetch(w http.ResponseWriter, r *http.Request) {
	var req FetchBatchRequest
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&req); err != nil {
		h.writeJSON(w, http.StatusBadRequest, "INVALID_JSON", err.Error(), nil)
		return
	}
	res, err := h.svc.FetchAndPublish(r.Context(), req)
	if err != nil {
		switch {
		case errors.Is(err, ErrSourceNotAuthorized):
			h.writeJSON(w, http.StatusForbidden, "SOURCE_NOT_AUTHORIZED", err.Error(), nil)
		case errors.Is(err, ErrUnknownSource), errors.Is(err, ErrInvalidRequest):
			h.writeJSON(w, http.StatusBadRequest, "INVALID_REQUEST", err.Error(), nil)
		default:
			h.writeJSON(w, http.StatusInternalServerError, "ORACLE_FETCH_FAILED", err.Error(), nil)
		}
		return
	}
	h.writeJSON(w, http.StatusOK, "OK", "", res)
}
