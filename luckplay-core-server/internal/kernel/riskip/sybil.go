package riskip

import (
	"errors"
	"sort"
	"strings"
	"sync"
	"time"
)

const DefaultSybilWindow = 24 * time.Hour

var ErrEmptySubjectID = errors.New("riskip: subject_id is required")

type observation struct {
	subjectID  string
	currHash   string
	prevHash   string
	observedAt time.Time
}

type SybilAssessment struct {
	SubjectID            string
	CorrelatedSubjects   []string
	DistinctSubjectCount int
	SybilFlagged         bool
}

// SybilCorrelator correlates accounts sharing the same client origin across salt rotations
// within a sliding 24h window using only Curr/Prev HMAC tokens (zero plaintext IP storage).
type SybilCorrelator struct {
	mu               sync.Mutex
	window           time.Duration
	subjectThreshold int
	observations     []observation
}

func NewSybilCorrelator(window time.Duration, subjectThreshold int) *SybilCorrelator {
	if window <= 0 {
		window = DefaultSybilWindow
	}
	if subjectThreshold < 2 {
		subjectThreshold = 2
	}
	return &SybilCorrelator{
		window:           window,
		subjectThreshold: subjectThreshold,
	}
}

func (c *SybilCorrelator) RecordAndEvaluate(subjectID string, info RiskInfo, nowUTC time.Time) (SybilAssessment, error) {
	sub := strings.TrimSpace(subjectID)
	if sub == "" {
		return SybilAssessment{}, ErrEmptySubjectID
	}
	if !isLowerHex64(info.CurrHash) || (info.PrevHash != "" && !isLowerHex64(info.PrevHash)) {
		return SybilAssessment{}, ErrInvalidRiskIPToken
	}
	nowNorm := nowUTC.UTC().Truncate(time.Microsecond)
	if nowNorm.IsZero() {
		nowNorm = time.Now().UTC().Truncate(time.Microsecond)
	}

	c.mu.Lock()
	defer c.mu.Unlock()

	c.pruneExpiredLocked(nowNorm)
	c.observations = append(c.observations, observation{
		subjectID:  sub,
		currHash:   info.CurrHash,
		prevHash:   info.PrevHash,
		observedAt: nowNorm,
	})

	matchedSet := map[string]bool{sub: true}
	for _, obs := range c.observations {
		if tokensOverlap(info.CurrHash, info.PrevHash, obs.currHash, obs.prevHash) {
			matchedSet[obs.subjectID] = true
		}
	}

	subjects := make([]string, 0, len(matchedSet))
	for s := range matchedSet {
		subjects = append(subjects, s)
	}
	sort.Strings(subjects)

	return SybilAssessment{
		SubjectID:            sub,
		CorrelatedSubjects:   subjects,
		DistinctSubjectCount: len(subjects),
		SybilFlagged:         len(subjects) >= c.subjectThreshold,
	}, nil
}

func (c *SybilCorrelator) pruneExpiredLocked(nowNorm time.Time) {
	cutoff := nowNorm.Add(-c.window)
	kept := c.observations[:0]
	for _, obs := range c.observations {
		if !obs.observedAt.Before(cutoff) {
			kept = append(kept, obs)
		}
	}
	c.observations = kept
}

func tokensOverlap(currA, prevA, currB, prevB string) bool {
	if currA == currB {
		return true
	}
	if prevB != "" && currA == prevB {
		return true
	}
	if prevA != "" && (prevA == currB || (prevB != "" && prevA == prevB)) {
		return true
	}
	return false
}
