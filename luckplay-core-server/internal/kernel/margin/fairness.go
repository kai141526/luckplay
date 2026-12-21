package margin

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"strconv"
)

var (
	ErrInvalidFairnessSeed = errors.New("margin: server_seed, client_seed must be non-empty and nonce >= 0")
	ErrTicketOutOfRange    = errors.New("margin: ticket outside [1, 100000000]")
)

// DeriveProvablyFairTicket deterministically computes a 1-based ticket in [1..100,000,000]
// from HMAC-SHA256(server_seed, client_seed + ":" + nonce), matching offline Web verification.
func DeriveProvablyFairTicket(serverSeed, clientSeed string, nonce int64) (ticket int64, hmacHex string, err error) {
	if serverSeed == "" || clientSeed == "" || nonce < 0 {
		return 0, "", ErrInvalidFairnessSeed
	}
	mac := hmac.New(sha256.New, []byte(serverSeed))
	_, _ = mac.Write([]byte(clientSeed + ":" + strconv.FormatInt(nonce, 10)))
	sum := mac.Sum(nil)
	rawU64 := binary.BigEndian.Uint64(sum[:8])
	ticket = int64(rawU64%uint64(TotalWeightScale)) + 1
	return ticket, hex.EncodeToString(sum), nil
}

// ResolveTicketWinner maps a 1-based ticket in [1..100,000,000] to the owning CompiledPoolItem.
func ResolveTicketWinner(pool CompiledPoolVersion, ticket int64) (CompiledPoolItem, error) {
	if ticket < 1 || ticket > TotalWeightScale {
		return CompiledPoolItem{}, ErrTicketOutOfRange
	}
	for _, it := range pool.Items {
		if ticket >= it.TicketRangeStart && ticket <= it.TicketRangeEnd {
			return it, nil
		}
	}
	return CompiledPoolItem{}, ErrWeightSumMismatch
}
