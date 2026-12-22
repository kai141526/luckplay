package s2s

import (
	"context"
	"time"

	"github.com/redis/go-redis/v9"
)

// RedisNonceStore stores S2S replay nonces in RAM-only Redis for multi-instance Zone 3 deployments (§5.9).
type RedisNonceStore struct {
	client *redis.Client
	prefix string
}

func NewRedisNonceStore(client *redis.Client, prefix string) *RedisNonceStore {
	if prefix == "" {
		prefix = "lp:nonce:"
	}
	return &RedisNonceStore{client: client, prefix: prefix}
}

func (s *RedisNonceStore) CheckAndMark(ctx context.Context, scope, nonce string, ttl time.Duration) (bool, error) {
	if ttl <= 0 {
		ttl = DefaultWindow
	}
	return s.client.SetNX(ctx, s.prefix+scope+":"+nonce, "1", ttl).Result()
}
