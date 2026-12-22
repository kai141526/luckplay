package margin

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"strconv"
)

const (
	// FairnessAlgoID identifies the unbiased 53-bit rejection sampling algorithm shared with Web offline verification.
	FairnessAlgoID = "HMAC-SHA256-53bit-u21hi-u32lo-rejection-1e8"
	// FairnessRejectLimit = floor(2^53 / 100,000,000) * 100,000,000, eliminating modulo bias over [1..100,000,000].
	FairnessRejectLimit uint64 = 9_007_199_200_000_000
)

var (
	ErrInvalidFairnessSeed = errors.New("margin: server_seed, client_seed must be non-empty and nonce >= 0")
	ErrTicketOutOfRange    = errors.New("margin: ticket outside [1, 100000000]")
)

func extractU53(sum []byte) uint64 {
	hi := binary.BigEndian.Uint32(sum[0:4])
	lo := binary.BigEndian.Uint32(sum[4:8])
	return (uint64(hi>>11) << 32) | uint64(lo)
}

// DeriveProvablyFairTicket deterministically computes an unbiased 1-based ticket in [1..100,000,000]
// using HMAC-SHA256-53bit-u21hi-u32lo-rejection-1e8, matching offline Web verification byte-for-byte.
func DeriveProvablyFairTicket(serverSeed, clientSeed string, nonce int64) (ticket int64, hmacHex string, err error) {
	if serverSeed == "" || clientSeed == "" || nonce < 0 {
		return 0, "", ErrInvalidFairnessSeed
	}
	base := clientSeed + ":" + strconv.FormatInt(nonce, 10)
	for ctr := 0; ; ctr++ {
		msg := base
		if ctr > 0 {
			msg = base + ":" + strconv.Itoa(ctr)
		}
		mac := hmac.New(sha256.New, []byte(serverSeed))
		_, _ = mac.Write([]byte(msg))
		sum := mac.Sum(nil)
		v53 := extractU53(sum)
		if v53 < FairnessRejectLimit {
			ticket = int64(v53%uint64(TotalWeightScale)) + 1
			return ticket, hex.EncodeToString(sum), nil
		}
	}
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
