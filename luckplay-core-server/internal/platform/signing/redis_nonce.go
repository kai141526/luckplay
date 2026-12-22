package signing

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net/http"
	"strconv"
	"time"

	"github.com/redis/go-redis/v9"
)

// RedisNonceStore stores replay-protection nonces in RAM-only Redis (§5.9 multi-instance stateless).
type RedisNonceStore struct {
	client *redis.Client
	prefix string
}

func NewRedisNonceStore(client *redis.Client, prefix string) *RedisNonceStore {
	if prefix == "" {
		prefix = "lp:core:nonce:"
	}
	return &RedisNonceStore{client: client, prefix: prefix}
}

func (s *RedisNonceStore) CheckAndMark(ctx context.Context, scope, nonce string, ttl time.Duration) (bool, error) {
	if ttl <= 0 {
		ttl = DefaultClientWindow
	}
	return s.client.SetNX(ctx, s.prefix+scope+":"+nonce, "1", ttl).Result()
}

// SignS2SRequest attaches X-Key-Id, X-Timestamp-Ms, X-Nonce, and X-Signature headers
// for outbound one-way Zone 2 -> Zone 3/4 internal calls (§5.3 & §5.10).
func SignS2SRequest(req *http.Request, keyID string, secret []byte, rawBody []byte, now time.Time) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		b = [16]byte{}
	}
	nonce := hex.EncodeToString(b[:])
	tsMs := strconv.FormatInt(now.UTC().UnixMilli(), 10)
	sig := ComputeSignature(secret, req.Method, req.URL.Path, tsMs, nonce, rawBody)

	req.Header.Set(HeaderKeyID, keyID)
	req.Header.Set(HeaderTimestampMs, tsMs)
	req.Header.Set(HeaderNonce, nonce)
	req.Header.Set(HeaderSignature, sig)
}
