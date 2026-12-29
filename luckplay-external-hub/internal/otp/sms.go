package otp

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"
)

var errSMSUnavailable = errors.New("sms channel unavailable")
var errSMSUnknown = errors.New("sms outcome unknown")
var errSMSRejected = errors.New("sms rejected")
var otpDigits = regexp.MustCompile("^[0-9]{6}$")
var senderName = regexp.MustCompile("^[a-zA-Z0-9]{1,20}$")

// SMSConfig lives only in the Hub process. Never log this struct.
type SMSConfig struct {
	Provider, BaseURL, AccessKey, AccessSecret, AppKey, SourceAddress string
	Enabled                                                           bool
}

type channelRouter struct{ fallback, sms Sender }

func (r channelRouter) Send(ctx context.Context, req SendRequest) (SendResult, error) {
	if req.AdminTest && (req.Channel != ChannelPhoneSMSOTP || req.Code != "") {
		return SendResult{}, ErrInvalidCode
	}
	if strings.EqualFold(strings.TrimSpace(req.Channel), ChannelPhoneSMSOTP) {
		if r.sms == nil {
			return SendResult{}, errSMSUnavailable
		}
		if req.AdminTest {
			if _, mock := r.sms.(*MockSender); mock {
				// Simulated probes never create a retrievable login/verification code.
				return SendResult{Provider: "MOCK", Channel: ChannelPhoneSMSOTP, AcceptedAtUTC: time.Now().UTC().Format(time.RFC3339)}, nil
			}
		}
		return r.sms.Send(ctx, req)
	}
	if r.fallback == nil {
		return SendResult{}, ErrUnsupportedChannel
	}
	return r.fallback.Send(ctx, req)
}

func NewRouter(cfg SMSConfig, dev bool, mock *MockSender, now func() time.Time) Sender {
	r := channelRouter{}
	if dev {
		r.fallback = mock
	}
	switch strings.ToUpper(strings.TrimSpace(cfg.Provider)) {
	case "", "MOCK":
		if dev {
			r.sms = mock
		}
	case "UEASYTEL":
		if cfg.Enabled && !dev {
			r.sms = &ueasySMS{cfg, now, &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
		}
	}
	return r
}

type ueasySMS struct {
	cfg    SMSConfig
	now    func() time.Time
	client *http.Client
}

var internationalCode = regexp.MustCompile(`^\+[1-9][0-9]{0,2}$`)

const testContent = "Luckplay SMS delivery test. No action required."

func (u *ueasySMS) Send(ctx context.Context, req SendRequest) (SendResult, error) {
	c := u.cfg
	base, err := url.Parse(c.BaseURL)
	if err != nil || base.Scheme != "https" || base.Hostname() == "" || base.User != nil || base.RawQuery != "" || base.Fragment != "" || (base.Path != "" && base.Path != "/") {
		return SendResult{}, errSMSUnavailable
	}
	phone := NormalizeDestination(ChannelPhoneSMSOTP, req.Destination)
	if req.TimeoutMS != 0 {
		if req.TimeoutMS < 1000 || req.TimeoutMS > 5000 {
			return SendResult{}, errSMSUnavailable
		}
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, time.Duration(req.TimeoutMS)*time.Millisecond)
		defer cancel()
	}
	if req.SenderID != "" {
		if !senderName.MatchString(req.SenderID) {
			return SendResult{}, errSMSUnavailable
		}
		copySender := *u
		copySender.cfg.SourceAddress = req.SenderID
		u = &copySender
	}
	// Core authorizes the calling code before quota reservation. The S2S
	// signature binds this decision to the exact number and test mode.
	if req.SiteCode == "" || !internationalCode.MatchString(req.CallingCode) || !isValidE164Phone(phone) || !strings.HasPrefix(phone, req.CallingCode) {
		return SendResult{}, ErrInvalidDestination
	}
	if req.AdminTest {
		if req.Code != "" {
			return SendResult{}, ErrInvalidCode
		}
		return u.submit(ctx, base, phone, testContent)
	}
	if !otpDigits.MatchString(req.Code) {
		return SendResult{}, ErrInvalidCode
	}
	return u.submit(ctx, base, phone, "Your Luckplay verification code is "+req.Code+". Do not share this code.")
}

// SendLocalProbe is only called from the standalone operator tool. No caller
// supplied content or authentication code is accepted on this plaintext path.
func SendLocalProbe(ctx context.Context, cfg SMSConfig, phone string) error {
	if cfg.BaseURL != "http://api.ueasytel.com" {
		return errSMSUnavailable
	}
	if !isValidE164Phone(phone) || !strings.HasPrefix(phone, "+66") {
		return ErrInvalidDestination
	}
	base, err := url.Parse(cfg.BaseURL)
	if err != nil {
		return errSMSUnavailable
	}
	u := ueasySMS{cfg, time.Now, &http.Client{Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
	_, err = u.submit(ctx, base, phone, testContent)
	return err
}

func (u *ueasySMS) submit(ctx context.Context, base *url.URL, phone, content string) (SendResult, error) {
	c := u.cfg
	if strings.TrimSpace(c.AccessKey) == "" || strings.TrimSpace(c.AccessSecret) == "" || strings.TrimSpace(c.AppKey) == "" || (c.SourceAddress != "" && !senderName.MatchString(c.SourceAddress)) {
		return SendResult{}, errSMSUnavailable
	}
	body, err := json.Marshal(struct {
		AppKey  string `json:"appKey"`
		Phone   string `json:"phone"`
		Content string `json:"content"`
		Source  string `json:"sourceAddress,omitempty"`
	}{c.AppKey, phone[1:], content, c.SourceAddress})
	if err != nil {
		return SendResult{}, errSMSUnavailable
	}
	base.Path = "/api/sms/mtsend_v2"
	post, err := http.NewRequestWithContext(ctx, http.MethodPost, base.String(), bytes.NewReader(body))
	if err != nil {
		return SendResult{}, errSMSUnavailable
	}
	ts := strconv.FormatInt(u.now().UnixMilli(), 10)
	// V2 specifies bizType=3. Sign exactly the serialized bytes used by the request.
	digest := sha256.Sum256([]byte("accessKey=" + c.AccessKey + "&action=mtsend&bizType=3&ts=" + ts + "&body=" + string(body) + "&accessSecret=" + c.AccessSecret))
	post.Header.Set("Content-Type", "application/json")
	post.Header.Set("accessKey", c.AccessKey)
	post.Header.Set("ts", ts)
	post.Header.Set("action", "mtsend")
	post.Header.Set("bizType", "3")
	post.Header.Set("algorithm", "sha256")
	post.Header.Set("sign", hex.EncodeToString(digest[:]))
	resp, err := u.client.Do(post)
	if err != nil {
		return SendResult{}, errSMSUnknown
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return SendResult{}, errSMSUnknown
	}
	data, err := io.ReadAll(io.LimitReader(resp.Body, 16385))
	var result struct {
		Code string `json:"code"`
		ID   string `json:"messageid"`
	}
	if err != nil || len(data) > 16384 || json.Unmarshal(data, &result) != nil || result.Code == "" {
		return SendResult{}, errSMSUnknown
	}
	if result.Code != "0" {
		return SendResult{}, errSMSRejected
	}
	if len(result.ID) == 0 || len(result.ID) > 128 {
		return SendResult{}, errSMSUnknown
	}
	return SendResult{Provider: "UEASYTEL", Channel: ChannelPhoneSMSOTP, MessageID: result.ID, AcceptedAtUTC: u.now().UTC().Format(time.RFC3339Nano)}, nil
}
