package httpapi

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"runtime/debug"
	"strconv"
	"strings"
	"time"

	"github.com/alohamat/open-chess/backend/internal/auth"
	"github.com/alohamat/open-chess/backend/internal/model"
	"github.com/alohamat/open-chess/backend/internal/store"
)

const (
	MaxSyncBatchSize      = 100
	DefaultMatchPageLimit = 100
	MaxMatchPageLimit     = 100
	maxRequestBodyBytes   = 2 << 20
	RefreshCookieName     = "open_chess_refresh"
	RefreshCookiePath     = "/api/auth"
	defaultRefreshTTL     = 30 * 24 * time.Hour
	readyPingTimeout      = 3 * time.Second
)

var errTrailingJSON = errors.New("trailing JSON content")

type contextKey string

const (
	userIDKey    contextKey = "userID"
	requestIDKey contextKey = "requestID"
)

type Options struct {
	CORSOrigins      []string
	Logger           *slog.Logger
	TrustProxy       bool
	TrustedProxyHops int
	CookieSecure     bool
	CookieSameSite   string
	RefreshTTL       time.Duration
	AuthRateLimit    *RateLimitConfig
	Now              func() time.Time
}

type Server struct {
	store            store.Store
	tokens           *auth.TokenManager
	corsOrigins      map[string]bool
	logger           *slog.Logger
	trustProxy       bool
	trustedProxyHops int
	cookieSecure     bool
	cookieSameSite   string
	refreshTTL       time.Duration
	now              func() time.Time
	loginIPLimiter   *slidingWindowLimiter
	loginAccLimiter  *slidingWindowLimiter
	regIPLimiter     *slidingWindowLimiter
	refreshIPLimiter *slidingWindowLimiter
	writeUserLimiter *slidingWindowLimiter
}

func NewHandler(st store.Store, tokens *auth.TokenManager, corsOrigins []string) http.Handler {
	return NewHandlerWithOptions(st, tokens, Options{
		CORSOrigins: corsOrigins,
	})
}

func NewHandlerWithOptions(st store.Store, tokens *auth.TokenManager, opts Options) http.Handler {
	allowed := make(map[string]bool, len(opts.CORSOrigins))
	for _, o := range opts.CORSOrigins {
		trimmed := strings.TrimSpace(o)
		if trimmed == "" || trimmed == "*" {
			continue
		}
		allowed[trimmed] = true
	}

	logger := opts.Logger
	if logger == nil {
		logger = slog.Default()
	}

	nowFn := opts.Now
	if nowFn == nil {
		nowFn = time.Now
	}

	hops := opts.TrustedProxyHops
	if hops < 1 {
		hops = 1
	}

	refreshTTL := opts.RefreshTTL
	if refreshTTL <= 0 {
		refreshTTL = defaultRefreshTTL
	}

	rlCfg := DefaultRateLimitConfig()
	if opts.AuthRateLimit != nil {
		rlCfg = *opts.AuthRateLimit
	}

	s := &Server{
		store:            st,
		tokens:           tokens,
		corsOrigins:      allowed,
		logger:           logger,
		trustProxy:       opts.TrustProxy,
		trustedProxyHops: hops,
		cookieSecure:     opts.CookieSecure,
		cookieSameSite:   strings.ToLower(strings.TrimSpace(opts.CookieSameSite)),
		refreshTTL:       refreshTTL,
		now:              nowFn,
		loginIPLimiter:   newSlidingWindowLimiter(rlCfg.LoginIPMax, rlCfg.Window, nowFn),
		loginAccLimiter:  newSlidingWindowLimiter(rlCfg.LoginAccountMax, rlCfg.Window, nowFn),
		regIPLimiter:     newSlidingWindowLimiter(rlCfg.RegisterIPMax, rlCfg.Window, nowFn),
		refreshIPLimiter: newSlidingWindowLimiter(rlCfg.RefreshIPMax, rlCfg.Window, nowFn),
		writeUserLimiter: newSlidingWindowLimiter(rlCfg.WriteUserMax, rlCfg.Window, nowFn),
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/ready", s.handleReady)
	mux.HandleFunc("POST /api/auth/register", s.handleRegister)
	mux.HandleFunc("POST /api/auth/login", s.handleLogin)
	mux.HandleFunc("POST /api/auth/refresh", s.handleRefresh)
	mux.HandleFunc("POST /api/auth/logout", s.handleLogout)
	mux.HandleFunc("GET /api/me", s.requireAuth(s.handleMe))
	mux.HandleFunc("PATCH /api/me/password", s.requireAuth(s.requireUserWriteLimit(s.handleChangePassword)))
	mux.HandleFunc("DELETE /api/me", s.requireAuth(s.requireUserWriteLimit(s.handleDeleteMe)))
	mux.HandleFunc("GET /api/matches", s.requireAuth(s.handleListMatches))
	mux.HandleFunc("POST /api/matches", s.requireAuth(s.requireUserWriteLimit(s.handleCreateMatch)))
	mux.HandleFunc("POST /api/matches/sync", s.requireAuth(s.requireUserWriteLimit(s.handleSyncMatches)))
	mux.HandleFunc("PATCH /api/matches/{id}/accuracy", s.requireAuth(s.requireUserWriteLimit(s.handleUpdateAccuracy)))
	mux.HandleFunc("DELETE /api/matches/{id}", s.requireAuth(s.requireUserWriteLimit(s.handleDeleteMatch)))
	mux.HandleFunc("DELETE /api/matches", s.requireAuth(s.requireUserWriteLimit(s.handleClearMatches)))

	return s.withRequestLogging(s.withSecurityHeaders(s.withRecovery(s.withCORS(mux))))
}

type responseTracker struct {
	http.ResponseWriter
	wroteHeader bool
	status      int
}

func (rt *responseTracker) WriteHeader(code int) {
	if !rt.wroteHeader {
		rt.status = code
		rt.wroteHeader = true
	}
	rt.ResponseWriter.WriteHeader(code)
}

func (rt *responseTracker) Write(b []byte) (int, error) {
	if !rt.wroteHeader {
		rt.status = http.StatusOK
		rt.wroteHeader = true
	}
	return rt.ResponseWriter.Write(b)
}

func (rt *responseTracker) Unwrap() http.ResponseWriter {
	return rt.ResponseWriter
}

func sanitizeRequestID(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) == 0 || len(trimmed) > 64 {
		return ""
	}
	for _, ch := range trimmed {
		isValid := (ch >= 'a' && ch <= 'z') ||
			(ch >= 'A' && ch <= 'Z') ||
			(ch >= '0' && ch <= '9') ||
			ch == '-' || ch == '_' || ch == '.'
		if !isValid {
			return ""
		}
	}
	return trimmed
}

func generateRequestID() string {
	var b [12]byte
	if _, err := rand.Read(b[:]); err != nil {
		return strconv.FormatInt(time.Now().UnixNano(), 16)
	}
	return hex.EncodeToString(b[:])
}

func currentRequestID(r *http.Request) string {
	val, _ := r.Context().Value(requestIDKey).(string)
	return val
}

func (s *Server) withRequestLogging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reqID := sanitizeRequestID(r.Header.Get("X-Request-Id"))
		if reqID == "" {
			reqID = generateRequestID()
		}
		ctx := context.WithValue(r.Context(), requestIDKey, reqID)
		r = r.WithContext(ctx)
		w.Header().Set("X-Request-Id", reqID)

		tracker := &responseTracker{ResponseWriter: w, status: http.StatusOK}
		start := time.Now()
		next.ServeHTTP(tracker, r)
		durationMs := time.Since(start).Milliseconds()

		s.logger.InfoContext(
			ctx,
			"http request",
			"requestId", reqID,
			"method", r.Method,
			"path", r.URL.Path,
			"status", tracker.status,
			"durationMs", durationMs,
		)
	})
}

func (s *Server) logInternalError(r *http.Request, msg string, err error) {
	s.logger.ErrorContext(
		r.Context(),
		msg,
		"requestId", currentRequestID(r),
		"method", r.Method,
		"path", r.URL.Path,
		"error", err,
	)
}

func (s *Server) withSecurityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

func (s *Server) withRecovery(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		tracker := &responseTracker{ResponseWriter: w, status: http.StatusOK}
		defer func() {
			if rec := recover(); rec != nil {
				s.logger.ErrorContext(
					r.Context(),
					"http handler panic recovered",
					"requestId", currentRequestID(r),
					"method", r.Method,
					"path", r.URL.Path,
					"panic", fmt.Sprint(rec),
					"stack", string(debug.Stack()),
				)
				if !tracker.wroteHeader {
					writeError(tracker, http.StatusInternalServerError, "Erro interno do servidor.")
				}
			}
		}()
		next.ServeHTTP(tracker, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxRequestBodyBytes)
	dec := json.NewDecoder(r.Body)
	if err := dec.Decode(dst); err != nil {
		return err
	}
	var extra any
	if err := dec.Decode(&extra); !errors.Is(err, io.EOF) {
		if err == nil {
			return errTrailingJSON
		}
		return err
	}
	return nil
}

func writeDecodeError(w http.ResponseWriter, err error, badRequestMsg string) {
	var maxBytesErr *http.MaxBytesError
	if errors.As(err, &maxBytesErr) {
		writeError(w, http.StatusRequestEntityTooLarge, "Corpo da requisição excede o tamanho máximo permitido.")
		return
	}
	writeError(w, http.StatusBadRequest, badRequestMsg)
}

func (s *Server) withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Add("Vary", "Origin")
		origin := strings.TrimSpace(r.Header.Get("Origin"))
		if origin != "" && s.corsOrigins[origin] {
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Credentials", "true")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requestScheme(r *http.Request) string {
	if s.trustProxy {
		if proto := strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")); proto != "" {
			if idx := strings.Index(proto, ","); idx != -1 {
				proto = strings.TrimSpace(proto[:idx])
			}
			if strings.EqualFold(proto, "https") {
				return "https"
			}
			if strings.EqualFold(proto, "http") {
				return "http"
			}
		}
	}
	if r.TLS != nil {
		return "https"
	}
	return "http"
}

func (s *Server) isAllowedOrigin(r *http.Request, origin string) bool {
	trimmed := strings.TrimSpace(origin)
	if trimmed == "" || strings.EqualFold(trimmed, "null") {
		return false
	}
	if s.corsOrigins[trimmed] {
		return true
	}
	parsed, err := url.Parse(trimmed)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return false
	}
	return strings.EqualFold(parsed.Host, r.Host) && strings.EqualFold(parsed.Scheme, s.requestScheme(r))
}

func (s *Server) verifyCookieCSRF(r *http.Request) bool {
	secFetchSite := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")))
	origin := strings.TrimSpace(r.Header.Get("Origin"))

	if secFetchSite == "cross-site" {
		return origin != "" && s.corsOrigins[origin]
	}

	if origin != "" {
		return s.isAllowedOrigin(r, origin)
	}

	if referer := strings.TrimSpace(r.Header.Get("Referer")); referer != "" {
		parsed, err := url.Parse(referer)
		if err != nil || parsed.Scheme == "" || parsed.Host == "" {
			return false
		}
		refOrigin := strings.ToLower(parsed.Scheme) + "://" + parsed.Host
		return s.isAllowedOrigin(r, refOrigin)
	}

	return false
}

func (s *Server) shouldUseSecureCookie(r *http.Request) bool {
	if s.cookieSecure {
		return true
	}
	return s.requestScheme(r) == "https"
}

func (s *Server) isCrossSiteCookieRequest(r *http.Request) (crossSite bool, httpsOrigin bool) {
	secFetchSite := strings.ToLower(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")))
	origin := strings.TrimSpace(r.Header.Get("Origin"))
	if origin != "" && s.corsOrigins[origin] {
		parsed, err := url.Parse(origin)
		if err == nil && parsed.Host != "" {
			if strings.EqualFold(parsed.Scheme, "https") {
				httpsOrigin = true
			}
			if !strings.EqualFold(parsed.Host, r.Host) {
				crossSite = true
			}
		}
	}
	if secFetchSite == "cross-site" {
		crossSite = true
	}
	return crossSite, httpsOrigin
}

func (s *Server) refreshCookiePolicy(r *http.Request) (secure bool, sameSite http.SameSite) {
	secure = s.shouldUseSecureCookie(r)
	switch s.cookieSameSite {
	case "strict":
		return secure, http.SameSiteStrictMode
	case "lax":
		return secure, http.SameSiteLaxMode
	case "none":
		return true, http.SameSiteNoneMode
	default:
		crossSite, httpsOrigin := s.isCrossSiteCookieRequest(r)
		if crossSite && (secure || httpsOrigin) {
			return true, http.SameSiteNoneMode
		}
		return secure, http.SameSiteLaxMode
	}
}

func (s *Server) setRefreshCookie(w http.ResponseWriter, r *http.Request, rawToken string, expiresAt time.Time) {
	maxAge := int(expiresAt.Sub(s.now()).Seconds())
	if maxAge < 1 {
		maxAge = int(s.refreshTTL.Seconds())
	}
	secure, sameSite := s.refreshCookiePolicy(r)
	http.SetCookie(w, &http.Cookie{
		Name:     RefreshCookieName,
		Value:    rawToken,
		Path:     RefreshCookiePath,
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
		MaxAge:   maxAge,
		Expires:  expiresAt.UTC(),
	})
}

func (s *Server) clearRefreshCookie(w http.ResponseWriter, r *http.Request) {
	secure, sameSite := s.refreshCookiePolicy(r)
	http.SetCookie(w, &http.Cookie{
		Name:     RefreshCookieName,
		Value:    "",
		Path:     RefreshCookiePath,
		HttpOnly: true,
		Secure:   secure,
		SameSite: sameSite,
		MaxAge:   -1,
		Expires:  time.Unix(0, 0).UTC(),
	})
}

func (s *Server) issueSession(ctx context.Context, w http.ResponseWriter, r *http.Request, user model.User) (string, error) {
	accessToken, err := s.tokens.IssueToken(user.ID, user.Username)
	if err != nil {
		return "", err
	}
	rawRefresh, err := auth.GenerateOpaqueToken()
	if err != nil {
		return "", err
	}
	familyID, err := auth.GenerateOpaqueToken()
	if err != nil {
		return "", err
	}
	now := s.now().UTC()
	expiresAt := now.Add(s.refreshTTL)
	rt := model.RefreshToken{
		UserID:    user.ID,
		TokenHash: auth.HashToken(rawRefresh),
		FamilyID:  familyID,
		ExpiresAt: expiresAt,
		CreatedAt: now,
	}
	if err := s.store.CreateRefreshToken(ctx, rt); err != nil {
		return "", err
	}
	s.setRefreshCookie(w, r, rawRefresh, expiresAt)
	return accessToken, nil
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		header := strings.TrimSpace(r.Header.Get("Authorization"))
		if !strings.HasPrefix(strings.ToLower(header), "bearer ") {
			writeError(w, http.StatusUnauthorized, "Autenticação necessária.")
			return
		}
		rawToken := strings.TrimSpace(header[7:])
		claims, err := s.tokens.ParseToken(rawToken)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "Sessão inválida ou expirada.")
			return
		}
		ctx := context.WithValue(r.Context(), userIDKey, claims.UserID())
		next(w, r.WithContext(ctx))
	}
}

func (s *Server) requireUserWriteLimit(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		uid := currentUserID(r)
		if allowed, retryAfter := s.writeUserLimiter.allow(uid); !allowed {
			writeRateLimitError(w, retryAfter)
			return
		}
		next(w, r)
	}
}

func currentUserID(r *http.Request) string {
	val, _ := r.Context().Value(userIDKey).(string)
	return val
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleReady(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), readyPingTimeout)
	defer cancel()

	if err := s.store.Ping(ctx); err != nil {
		s.logInternalError(r, "falha na verificação de prontidão do banco de dados", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"status": "unavailable",
			"error":  "Banco de dados indisponível.",
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r, s.trustProxy, s.trustedProxyHops)
	if allowed, retryAfter := s.regIPLimiter.allow(ip); !allowed {
		writeRateLimitError(w, retryAfter)
		return
	}

	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDecodeError(w, err, "Corpo da requisição inválido.")
		return
	}
	cleanUsername, err := model.ValidateCredentials(body.Username, body.Password)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	hash, err := auth.HashPassword(body.Password)
	if err != nil {
		s.logInternalError(r, "falha ao gerar hash da senha", err)
		writeError(w, http.StatusInternalServerError, "Erro ao processar senha.")
		return
	}
	user, err := s.store.CreateUser(r.Context(), cleanUsername, hash)
	if err != nil {
		if errors.Is(err, store.ErrUsernameTaken) {
			writeError(w, http.StatusConflict, "Este nome de usuário já está em uso.")
			return
		}
		s.logInternalError(r, "falha ao criar usuário", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível criar a conta.")
		return
	}
	token, err := s.issueSession(r.Context(), w, r, user)
	if err != nil {
		s.logInternalError(r, "falha ao emitir sessão no cadastro", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível iniciar a sessão.")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"token": token,
		"user":  user,
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r, s.trustProxy, s.trustedProxyHops)
	if allowed, retryAfter := s.loginIPLimiter.allow(ip); !allowed {
		writeRateLimitError(w, retryAfter)
		return
	}

	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDecodeError(w, err, "Corpo da requisição inválido.")
		return
	}

	accountKey := strings.ToLower(strings.TrimSpace(body.Username))
	if accountKey != "" {
		if allowed, retryAfter := s.loginAccLimiter.allow(accountKey); !allowed {
			writeRateLimitError(w, retryAfter)
			return
		}
	}

	user, err := s.store.GetUserByUsername(r.Context(), body.Username)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			_ = auth.CheckDummyPassword(body.Password)
			writeError(w, http.StatusUnauthorized, "Usuário ou senha incorretos.")
			return
		}
		s.logInternalError(r, "falha ao consultar usuário no login", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível autenticar no momento.")
		return
	}
	if err := auth.CheckPassword(user.PasswordHash, body.Password); err != nil {
		writeError(w, http.StatusUnauthorized, "Usuário ou senha incorretos.")
		return
	}
	token, err := s.issueSession(r.Context(), w, r, user)
	if err != nil {
		s.logInternalError(r, "falha ao emitir sessão no login", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível iniciar a sessão.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token,
		"user":  user,
	})
}

func (s *Server) handleRefresh(w http.ResponseWriter, r *http.Request) {
	if !s.verifyCookieCSRF(r) {
		writeError(w, http.StatusForbidden, "Origem da requisição não permitida.")
		return
	}

	ip := clientIP(r, s.trustProxy, s.trustedProxyHops)
	if allowed, retryAfter := s.refreshIPLimiter.allow(ip); !allowed {
		writeRateLimitError(w, retryAfter)
		return
	}

	cookie, err := r.Cookie(RefreshCookieName)
	if err != nil || strings.TrimSpace(cookie.Value) == "" {
		s.clearRefreshCookie(w, r)
		writeError(w, http.StatusUnauthorized, "Sessão inválida ou expirada.")
		return
	}

	newRawRefresh, err := auth.GenerateOpaqueToken()
	if err != nil {
		s.logInternalError(r, "falha ao gerar refresh token", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível renovar a sessão.")
		return
	}

	now := s.now().UTC()
	expiresAt := now.Add(s.refreshTTL)
	rotated, err := s.store.RotateRefreshToken(
		r.Context(),
		auth.HashToken(cookie.Value),
		model.RefreshToken{
			TokenHash: auth.HashToken(newRawRefresh),
			ExpiresAt: expiresAt,
			CreatedAt: now,
		},
		now,
	)
	if err != nil {
		if errors.Is(err, store.ErrInvalidRefreshToken) {
			s.clearRefreshCookie(w, r)
			writeError(w, http.StatusUnauthorized, "Sessão inválida ou expirada.")
			return
		}
		s.logInternalError(r, "falha ao rotacionar refresh token", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível renovar a sessão.")
		return
	}

	user, err := s.store.GetUserByID(r.Context(), rotated.UserID)
	if err != nil {
		s.clearRefreshCookie(w, r)
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao carregar usuário na renovação de sessão", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível renovar a sessão.")
		return
	}

	accessToken, err := s.tokens.IssueToken(user.ID, user.Username)
	if err != nil {
		s.logInternalError(r, "falha ao emitir access token na renovação", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível renovar a sessão.")
		return
	}

	s.setRefreshCookie(w, r, newRawRefresh, expiresAt)
	writeJSON(w, http.StatusOK, map[string]any{
		"token": accessToken,
		"user":  user,
	})
}

func (s *Server) handleLogout(w http.ResponseWriter, r *http.Request) {
	if !s.verifyCookieCSRF(r) {
		writeError(w, http.StatusForbidden, "Origem da requisição não permitida.")
		return
	}

	if cookie, err := r.Cookie(RefreshCookieName); err == nil && strings.TrimSpace(cookie.Value) != "" {
		if err := s.store.RevokeRefreshToken(r.Context(), auth.HashToken(cookie.Value), s.now().UTC()); err != nil {
			s.logInternalError(r, "falha ao revogar refresh token no logout", err)
			writeError(w, http.StatusInternalServerError, "Não foi possível encerrar a sessão.")
			return
		}
	}

	s.clearRefreshCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	user, err := s.store.GetUserByID(r.Context(), currentUserID(r))
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao carregar perfil do usuário", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível carregar o perfil.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"user": user})
}

func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	var body struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDecodeError(w, err, "Corpo da requisição inválido.")
		return
	}
	if body.CurrentPassword == "" {
		writeError(w, http.StatusBadRequest, "Informe a senha atual.")
		return
	}
	if err := model.ValidatePassword(body.NewPassword); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	uid := currentUserID(r)
	user, err := s.store.GetUserByID(r.Context(), uid)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao consultar usuário na alteração de senha", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível alterar a senha.")
		return
	}
	if err := auth.CheckPassword(user.PasswordHash, body.CurrentPassword); err != nil {
		writeError(w, http.StatusForbidden, "Senha atual incorreta.")
		return
	}

	newHash, err := auth.HashPassword(body.NewPassword)
	if err != nil {
		s.logInternalError(r, "falha ao gerar hash da nova senha", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível alterar a senha.")
		return
	}
	if err := s.store.UpdateUserPassword(r.Context(), uid, newHash); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao atualizar senha no banco", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível alterar a senha.")
		return
	}
	if err := s.store.RevokeAllUserRefreshTokens(r.Context(), uid, s.now().UTC()); err != nil {
		s.logInternalError(r, "falha ao revogar sessões após alteração de senha", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível encerrar as sessões anteriores.")
		return
	}

	s.clearRefreshCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleDeleteMe(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Password string `json:"password"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDecodeError(w, err, "Informe sua senha atual para confirmar a exclusão da conta.")
		return
	}
	if body.Password == "" {
		writeError(w, http.StatusBadRequest, "Informe sua senha atual para confirmar a exclusão da conta.")
		return
	}

	uid := currentUserID(r)
	user, err := s.store.GetUserByID(r.Context(), uid)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao consultar usuário na exclusão de conta", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível excluir a conta.")
		return
	}
	if err := auth.CheckPassword(user.PasswordHash, body.Password); err != nil {
		writeError(w, http.StatusForbidden, "Senha atual incorreta.")
		return
	}

	if err := s.store.DeleteUser(r.Context(), uid); err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao excluir conta", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível excluir a conta.")
		return
	}

	s.clearRefreshCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func writeMatchPage(w http.ResponseWriter, page store.MatchPage) {
	var nextCursor *string
	if page.NextCursor != "" {
		c := page.NextCursor
		nextCursor = &c
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"matches":    page.Matches,
		"stats":      page.Stats,
		"nextCursor": nextCursor,
		"hasMore":    page.HasMore,
	})
}

func (s *Server) handleListMatches(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	limit := DefaultMatchPageLimit
	if rawLimit := strings.TrimSpace(q.Get("limit")); rawLimit != "" {
		parsedLimit, err := strconv.Atoi(rawLimit)
		if err != nil || parsedLimit < 1 || parsedLimit > MaxMatchPageLimit {
			writeError(w, http.StatusBadRequest, fmt.Sprintf("Parâmetro limit inválido (informe um número entre 1 e %d).", MaxMatchPageLimit))
			return
		}
		limit = parsedLimit
	}

	var before *model.MatchCursor
	rawCursor := strings.TrimSpace(q.Get("cursor"))
	if rawCursor == "" {
		rawCursor = strings.TrimSpace(q.Get("before"))
	}
	if rawCursor != "" {
		parsedCursor, err := model.DecodeMatchCursor(rawCursor)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		before = &parsedCursor
	}

	page, err := s.store.ListMatches(r.Context(), currentUserID(r), limit, before)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao listar partidas", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível carregar as partidas.")
		return
	}
	writeMatchPage(w, page)
}

func (s *Server) handleCreateMatch(w http.ResponseWriter, r *http.Request) {
	var in model.MatchInput
	if err := decodeJSON(w, r, &in); err != nil {
		writeDecodeError(w, err, "Dados da partida inválidos.")
		return
	}
	match, err := in.ToMatch(currentUserID(r))
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	saved, st, err := s.store.UpsertMatch(r.Context(), match)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao salvar partida", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível salvar a partida.")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"match": saved,
		"stats": st,
	})
}

func (s *Server) handleSyncMatches(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Matches []model.MatchInput `json:"matches"`
	}
	if err := decodeJSON(w, r, &body); err != nil {
		writeDecodeError(w, err, "Lote de partidas inválido.")
		return
	}
	if len(body.Matches) > MaxSyncBatchSize {
		writeError(w, http.StatusBadRequest, fmt.Sprintf("O lote de sincronização permite no máximo %d partidas por requisição.", MaxSyncBatchSize))
		return
	}
	uid := currentUserID(r)
	converted := make([]model.Match, 0, len(body.Matches))
	for _, in := range body.Matches {
		m, err := in.ToMatch(uid)
		if err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
		converted = append(converted, m)
	}
	page, err := s.store.SyncMatches(r.Context(), uid, converted)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao sincronizar partidas", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível sincronizar as partidas.")
		return
	}
	writeMatchPage(w, page)
}

func (s *Server) handleUpdateAccuracy(w http.ResponseWriter, r *http.Request) {
	matchID := strings.TrimSpace(r.PathValue("id"))
	if matchID == "" {
		writeError(w, http.StatusBadRequest, "Identificador da partida ausente.")
		return
	}
	var acc model.MatchAccuracy
	if err := decodeJSON(w, r, &acc); err != nil {
		writeDecodeError(w, err, "Dados de precisão inválidos.")
		return
	}
	if err := model.ValidateAccuracy(&acc); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	updated, st, err := s.store.UpdateMatchAccuracy(r.Context(), currentUserID(r), matchID, acc)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "Partida não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao atualizar precisão da partida", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível atualizar a precisão.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"match": updated,
		"stats": st,
	})
}

func (s *Server) handleDeleteMatch(w http.ResponseWriter, r *http.Request) {
	matchID := strings.TrimSpace(r.PathValue("id"))
	if matchID == "" {
		writeError(w, http.StatusBadRequest, "Identificador da partida ausente.")
		return
	}
	st, err := s.store.DeleteMatch(r.Context(), currentUserID(r), matchID)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusNotFound, "Partida não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao excluir partida", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível excluir a partida.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"stats": st})
}

func (s *Server) handleClearMatches(w http.ResponseWriter, r *http.Request) {
	st, err := s.store.ClearMatches(r.Context(), currentUserID(r))
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao limpar histórico de partidas", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível limpar o histórico.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"stats": st})
}
