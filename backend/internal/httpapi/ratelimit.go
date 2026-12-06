package httpapi

import (
	"math"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const maxRateLimiterKeys = 10000

type RateLimitConfig struct {
	LoginIPMax      int
	LoginAccountMax int
	RegisterIPMax   int
	RefreshIPMax    int
	WriteUserMax    int
	Window          time.Duration
}

func DefaultRateLimitConfig() RateLimitConfig {
	return RateLimitConfig{
		LoginIPMax:      20,
		LoginAccountMax: 10,
		RegisterIPMax:   10,
		RefreshIPMax:    30,
		WriteUserMax:    60,
		Window:          time.Minute,
	}
}

type slidingWindowLimiter struct {
	mu          sync.Mutex
	maxRequests int
	window      time.Duration
	now         func() time.Time
	buckets     map[string][]time.Time
	lastCleanup time.Time
}

func newSlidingWindowLimiter(maxRequests int, window time.Duration, nowFn func() time.Time) *slidingWindowLimiter {
	if nowFn == nil {
		nowFn = time.Now
	}
	return &slidingWindowLimiter{
		maxRequests: maxRequests,
		window:      window,
		now:         nowFn,
		buckets:     make(map[string][]time.Time),
		lastCleanup: nowFn(),
	}
}

func (l *slidingWindowLimiter) allow(key string) (bool, time.Duration) {
	if l == nil || l.maxRequests <= 0 || l.window <= 0 {
		return true, 0
	}

	l.mu.Lock()
	defer l.mu.Unlock()

	now := l.now()
	cutoff := now.Add(-l.window)

	if now.Sub(l.lastCleanup) >= l.window || len(l.buckets) >= maxRateLimiterKeys {
		l.pruneExpiredLocked(cutoff)
		l.lastCleanup = now
	}

	timestamps := l.buckets[key]
	pruned := timestamps[:0]
	for _, ts := range timestamps {
		if ts.After(cutoff) {
			pruned = append(pruned, ts)
		}
	}

	if len(pruned) >= l.maxRequests {
		l.buckets[key] = pruned
		retryAfter := l.window - now.Sub(pruned[0])
		if retryAfter < time.Second {
			retryAfter = time.Second
		}
		return false, retryAfter
	}

	if _, exists := l.buckets[key]; !exists && len(l.buckets) >= maxRateLimiterKeys {
		l.evictOldestLocked()
	}

	l.buckets[key] = append(pruned, now)
	return true, 0
}

func (l *slidingWindowLimiter) pruneExpiredLocked(cutoff time.Time) {
	for k, timestamps := range l.buckets {
		if len(timestamps) == 0 || !timestamps[len(timestamps)-1].After(cutoff) {
			delete(l.buckets, k)
		}
	}
}

func (l *slidingWindowLimiter) evictOldestLocked() {
	var oldestKey string
	var oldestTime time.Time
	first := true
	for k, timestamps := range l.buckets {
		if len(timestamps) == 0 {
			delete(l.buckets, k)
			return
		}
		last := timestamps[len(timestamps)-1]
		if first || last.Before(oldestTime) {
			oldestKey = k
			oldestTime = last
			first = false
		}
	}
	if !first {
		delete(l.buckets, oldestKey)
	}
}

// clientIP extracts the client IP address. When trustProxy is enabled, it picks
// the rightmost untrusted hop from X-Forwarded-For using trustedProxyHops (default 1),
// preventing clients from spoofing the leftmost X-Forwarded-For entry.
func clientIP(r *http.Request, trustProxy bool, trustedProxyHops int) string {
	if trustProxy {
		if trustedProxyHops < 1 {
			trustedProxyHops = 1
		}
		var forwardedIPs []string
		for _, headerVal := range r.Header.Values("X-Forwarded-For") {
			for _, part := range strings.Split(headerVal, ",") {
				candidate := strings.TrimSpace(part)
				if candidate == "" {
					continue
				}
				if ip := net.ParseIP(candidate); ip != nil {
					forwardedIPs = append(forwardedIPs, ip.String())
				}
			}
		}
		if len(forwardedIPs) > 0 {
			idx := len(forwardedIPs) - trustedProxyHops
			if idx < 0 {
				idx = 0
			}
			return forwardedIPs[idx]
		}
		if xri := strings.TrimSpace(r.Header.Get("X-Real-IP")); xri != "" {
			if ip := net.ParseIP(xri); ip != nil {
				return ip.String()
			}
		}
	}

	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err == nil && host != "" {
		return host
	}
	return strings.TrimSpace(r.RemoteAddr)
}

func writeRateLimitError(w http.ResponseWriter, retryAfter time.Duration) {
	seconds := int(math.Ceil(retryAfter.Seconds()))
	if seconds < 1 {
		seconds = 1
	}
	w.Header().Set("Retry-After", strconv.Itoa(seconds))
	writeError(w, http.StatusTooManyRequests, "Muitas tentativas. Aguarde um momento e tente novamente.")
}
