package idgen

import (
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

const (
	// Custom epoch: 2026-01-01T00:00:00Z in UTC milliseconds (41 bits -> ~69 years).
	EpochMs int64 = 1767225600000

	NodeBits     uint8 = 10
	SequenceBits uint8 = 12

	MaxNodeID   int64 = (1 << NodeBits) - 1     // 1023
	MaxSequence int64 = (1 << SequenceBits) - 1 // 4095

	TimeShift uint8 = NodeBits + SequenceBits // 22
	NodeShift uint8 = SequenceBits            // 12

	// MaxRollbackWaitMs bounds tolerated slight NTP clock skew before failing closed.
	MaxRollbackWaitMs int64 = 50
)

var (
	ErrInvalidNodeID = errors.New("idgen: SNOWFLAKE_NODE_ID must be between 0 and 1023")
	ErrClockRollback = errors.New("idgen: system clock rolled back beyond 50ms safety threshold")
)

// Generator produces strictly monotonic 64-bit Snowflake IDs safe for concurrent multi-goroutine use.
type Generator struct {
	mu       sync.Mutex
	nodeID   int64
	lastMs   int64
	sequence int64
	nowMs    func() int64
	sleep    func(time.Duration)
}

// NewGenerator constructs a Snowflake ID generator for nodeID in [0, 1023].
func NewGenerator(nodeID int64) (*Generator, error) {
	if nodeID < 0 || nodeID > MaxNodeID {
		return nil, fmt.Errorf("%w: got %d", ErrInvalidNodeID, nodeID)
	}
	return &Generator{
		nodeID: nodeID,
		lastMs: -1,
		nowMs:  func() int64 { return time.Now().UTC().UnixMilli() },
		sleep:  time.Sleep,
	}, nil
}

// NewGeneratorFromEnv reads SNOWFLAKE_NODE_ID (default 1 for single-node local dev).
func NewGeneratorFromEnv() (*Generator, error) {
	raw := strings.TrimSpace(os.Getenv("SNOWFLAKE_NODE_ID"))
	if raw == "" {
		return NewGenerator(1)
	}
	nodeID, err := strconv.ParseInt(raw, 10, 64)
	if err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidNodeID, err)
	}
	return NewGenerator(nodeID)
}

// NextID generates the next unique Snowflake ID with clock-rollback protection.
func (g *Generator) NextID() (ID, error) {
	g.mu.Lock()
	defer g.mu.Unlock()

	now := g.nowMs()
	if now < EpochMs {
		return 0, ErrClockRollback
	}

	if now < g.lastMs {
		drift := g.lastMs - now
		if drift > MaxRollbackWaitMs {
			return 0, fmt.Errorf("%w: drift=%dms", ErrClockRollback, drift)
		}
		// Wait briefly for slight clock skew <= 50ms to catch up.
		deadline := g.lastMs
		for attempts := 0; attempts < int(MaxRollbackWaitMs)+5 && now < deadline; attempts++ {
			g.sleep(time.Millisecond)
			now = g.nowMs()
		}
		if now < deadline {
			return 0, fmt.Errorf("%w: clock did not recover from %dms drift", ErrClockRollback, drift)
		}
	}

	if now == g.lastMs {
		g.sequence = (g.sequence + 1) & MaxSequence
		if g.sequence == 0 {
			for attempts := 0; now <= g.lastMs; attempts++ {
				if g.lastMs-now > MaxRollbackWaitMs || attempts > int(MaxRollbackWaitMs)+5 {
					return 0, fmt.Errorf("%w: clock stalled or rolled back during sequence wait", ErrClockRollback)
				}
				g.sleep(time.Millisecond)
				now = g.nowMs()
			}
		}
	} else {
		g.sequence = 0
	}

	g.lastMs = now
	raw := ((now - EpochMs) << TimeShift) | (g.nodeID << NodeShift) | g.sequence
	return ID(raw), nil
}
