package notify

import (
	"context"
	"fmt"
	"os"
	"regexp"
	"strings"
	"sync"
	"time"
)

const probeTimeout = 3 * time.Second

var (
	reEmail       = regexp.MustCompile(`(?i)[a-z0-9._%+\-]+@[a-z0-9.\-]+\.[a-z]{2,}`)
	reBearerToken = regexp.MustCompile(`(?i)(bearer\s+[a-z0-9\-._~+/]+=*|token=[a-z0-9\-._~+/]{12,})`)
	reRawPhone    = regexp.MustCompile(`(\+[0-9]{1,3}[\s\-]?[0-9]{7,12}|\b0[689][0-9]{8}\b)`)
)

type Service struct {
	mu           sync.RWMutex
	liveAdapters map[string]ChannelAdapter
	envLookup    func(string) string
	clock        func() time.Time
	seq          uint64
}

func NewService(envLookup func(string) string, clock func() time.Time) *Service {
	if envLookup == nil {
		envLookup = os.Getenv
	}
	if clock == nil {
		clock = func() time.Time { return time.Now().UTC() }
	}
	return &Service{
		liveAdapters: make(map[string]ChannelAdapter),
		envLookup:    envLookup,
		clock:        clock,
	}
}

func (s *Service) RegisterLiveAdapter(adapter ChannelAdapter) {
	if adapter == nil {
		return
	}
	code := strings.ToUpper(strings.TrimSpace(adapter.ChannelCode()))
	if code == "" {
		return
	}
	s.mu.Lock()
	s.liveAdapters[code] = adapter
	s.mu.Unlock()
}

func (s *Service) missingEnvVars(required []string) []string {
	missing := make([]string, 0)
	for _, k := range required {
		if strings.TrimSpace(s.envLookup(k)) == "" {
			missing = append(missing, k)
		}
	}
	return missing
}

// Probe validates channel environment configuration and live connectivity (bounded 3s timeout).
// NEVER returns any secret value — only missing env var names and sanitized failure reason.
func (s *Service) Probe(ctx context.Context, channelCode string, req ProbeRequest) (ProbeResponse, error) {
	code := strings.ToUpper(strings.TrimSpace(channelCode))
	required, ok := RequiredEnvVars(code)
	if !ok {
		return ProbeResponse{}, ErrUnknownChannel
	}
	mode := strings.ToUpper(strings.TrimSpace(req.AdapterMode))
	if mode == "" {
		mode = ModeReserved
	}
	if mode != ModeReserved && mode != ModeMockSandbox && mode != ModeLive {
		return ProbeResponse{}, fmt.Errorf("%w: unsupported adapter_mode %q", ErrInvalidRequest, req.AdapterMode)
	}

	nowStr := s.clock().UTC().Format(time.RFC3339)
	missing := s.missingEnvVars(required)
	resp := ProbeResponse{
		ChannelCode:     code,
		AdapterMode:     mode,
		RequiredEnvVars: required,
		MissingEnvVars:  missing,
		CheckedAtUTC:    nowStr,
	}

	switch mode {
	case ModeMockSandbox:
		resp.OK = true
		resp.HealthStatus = HealthReady
		return resp, nil

	case ModeReserved:
		if len(missing) > 0 {
			resp.OK = false
			resp.HealthStatus = HealthUnavailable
			resp.Reason = fmt.Sprintf("缺少 Zone 3 环境变量: %s（如需先联调演练请切换为 MOCK_SANDBOX 模式）", strings.Join(missing, ", "))
			return resp, nil
		}
		resp.OK = false
		resp.HealthStatus = HealthUnavailable
		resp.Reason = "当前处于 RESERVED 预留模式，请切换为 LIVE 或 MOCK_SANDBOX 后启用"
		return resp, nil

	case ModeLive:
		if len(missing) > 0 {
			resp.OK = false
			resp.HealthStatus = HealthUnavailable
			resp.Reason = fmt.Sprintf("缺少 Zone 3 环境变量: %s", strings.Join(missing, ", "))
			return resp, nil
		}
		s.mu.RLock()
		adapter := s.liveAdapters[code]
		s.mu.RUnlock()
		if adapter == nil {
			resp.OK = false
			resp.HealthStatus = HealthUnavailable
			resp.Reason = fmt.Sprintf("Zone 3 尚未挂载 %s 实网适配器（待 S9 切流接入，当前可切 MOCK_SANDBOX 演练）", code)
			return resp, nil
		}
		pctx, cancel := context.WithTimeout(ctx, probeTimeout)
		defer cancel()
		if err := adapter.Probe(pctx, s.envLookup); err != nil {
			resp.OK = false
			resp.HealthStatus = HealthUnavailable
			resp.Reason = sanitizeReason(fmt.Sprintf("%s 连通性探活失败: %v", code, err))
			return resp, nil
		}
		resp.OK = true
		resp.HealthStatus = HealthReady
		return resp, nil
	}

	return resp, nil
}

// Dispatch delivers one sanitized alert notification via Zone 3.
// Enforces Zero-PII & Zero-Auth-Token checks before any external transmission.
func (s *Service) Dispatch(ctx context.Context, req DispatchRequest) (DispatchResponse, error) {
	code := strings.ToUpper(strings.TrimSpace(req.ChannelCode))
	required, ok := RequiredEnvVars(code)
	if !ok {
		return DispatchResponse{}, ErrUnknownChannel
	}
	if strings.TrimSpace(req.Title) == "" || strings.TrimSpace(req.Body) == "" {
		return DispatchResponse{}, fmt.Errorf("%w: title and body are required", ErrInvalidRequest)
	}
	if containsForbiddenSensitiveData(req.Title) || containsForbiddenSensitiveData(req.Body) || containsForbiddenSensitiveData(req.DeepLinkURL) {
		return DispatchResponse{}, ErrPIIDetected
	}

	mode := strings.ToUpper(strings.TrimSpace(req.AdapterMode))
	if mode == "" {
		mode = ModeMockSandbox
	}
	now := s.clock().UTC()
	preview := formatSanitizedPreview(req)

	switch mode {
	case ModeMockSandbox:
		s.mu.Lock()
		s.seq++
		seq := s.seq
		s.mu.Unlock()
		return DispatchResponse{
			ChannelCode:   code,
			AdapterMode:   mode,
			Status:        DispatchMockSent,
			ProviderMsgID: fmt.Sprintf("mock-%s-%d-%d", strings.ToLower(code), now.Unix(), seq),
			PreviewText:   preview,
			SentAtUTC:     now.Format(time.RFC3339),
		}, nil

	case ModeReserved:
		missing := s.missingEnvVars(required)
		reason := "通道处于 RESERVED 预留模式，未执行外推"
		if len(missing) > 0 {
			reason = fmt.Sprintf("缺少 Zone 3 环境变量: %s", strings.Join(missing, ", "))
		}
		return DispatchResponse{
			ChannelCode:        code,
			AdapterMode:        mode,
			Status:             DispatchFailed,
			PreviewText:        preview,
			ErrorSummary:       reason,
			ChannelUnavailable: true,
		}, nil

	case ModeLive:
		missing := s.missingEnvVars(required)
		if len(missing) > 0 {
			return DispatchResponse{
				ChannelCode:        code,
				AdapterMode:        mode,
				Status:             DispatchFailed,
				PreviewText:        preview,
				ErrorSummary:       fmt.Sprintf("缺少 Zone 3 环境变量: %s", strings.Join(missing, ", ")),
				ChannelUnavailable: true,
			}, nil
		}
		s.mu.RLock()
		adapter := s.liveAdapters[code]
		s.mu.RUnlock()
		if adapter == nil {
			return DispatchResponse{
				ChannelCode:        code,
				AdapterMode:        mode,
				Status:             DispatchFailed,
				PreviewText:        preview,
				ErrorSummary:       fmt.Sprintf("Zone 3 尚未挂载 %s 实网适配器", code),
				ChannelUnavailable: true,
			}, nil
		}
		sctx, cancel := context.WithTimeout(ctx, 5*time.Second)
		defer cancel()
		msgID, err := adapter.Send(sctx, req, s.envLookup)
		if err != nil {
			return DispatchResponse{
				ChannelCode:        code,
				AdapterMode:        mode,
				Status:             DispatchFailed,
				PreviewText:        preview,
				ErrorSummary:       sanitizeReason(err.Error()),
				ChannelUnavailable: true,
			}, nil
		}
		return DispatchResponse{
			ChannelCode:   code,
			AdapterMode:   mode,
			Status:        DispatchSent,
			ProviderMsgID: msgID,
			PreviewText:   preview,
			SentAtUTC:     now.Format(time.RFC3339),
		}, nil

	default:
		return DispatchResponse{}, fmt.Errorf("%w: unsupported adapter_mode %q", ErrInvalidRequest, req.AdapterMode)
	}
}

func formatSanitizedPreview(req DispatchRequest) string {
	site := strings.ToUpper(strings.TrimSpace(req.SiteCode))
	if site == "" {
		site = "GLOBAL"
	}
	sev := strings.ToUpper(strings.TrimSpace(req.Severity))
	if sev == "" {
		sev = "WARN"
	}
	var b strings.Builder
	fmt.Fprintf(&b, "[%s · %s] %s\n%s", sev, site, strings.TrimSpace(req.Title), strings.TrimSpace(req.Body))
	if ref := strings.TrimSpace(req.RefID); ref != "" {
		fmt.Fprintf(&b, "\nRef: %s", ref)
	}
	if link := strings.TrimSpace(req.DeepLinkURL); link != "" {
		fmt.Fprintf(&b, "\nAdmin: %s", link)
	}
	return b.String()
}

func containsForbiddenSensitiveData(s string) bool {
	if strings.TrimSpace(s) == "" {
		return false
	}
	return reEmail.MatchString(s) || reBearerToken.MatchString(s) || reRawPhone.MatchString(s)
}

func sanitizeReason(s string) string {
	clean := strings.TrimSpace(s)
	clean = reBearerToken.ReplaceAllString(clean, "[REDACTED_TOKEN]")
	clean = reEmail.ReplaceAllString(clean, "[REDACTED_EMAIL]")
	if len(clean) > 450 {
		clean = clean[:450]
	}
	return clean
}
