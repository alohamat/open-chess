package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"runtime/debug"
	"strings"
	"time"

	"github.com/alohamat/open-chess/backend/internal/auth"
	"github.com/alohamat/open-chess/backend/internal/model"
	"github.com/alohamat/open-chess/backend/internal/store"
)

const (
	MaxSyncBatchSize    = 100
	maxRequestBodyBytes = 2 << 20
)

var errTrailingJSON = errors.New("trailing JSON content")

type contextKey string

const userIDKey contextKey = "userID"

type Options struct {
	CORSOrigins   []string
	Logger        *slog.Logger
	TrustProxy    bool
	AuthRateLimit *RateLimitConfig
	Now           func() time.Time
}

type Server struct {
	store           store.Store
	tokens          *auth.TokenManager
	corsOrigins     map[string]bool
	allowAll        bool
	logger          *slog.Logger
	trustProxy      bool
	loginIPLimiter  *slidingWindowLimiter
	loginAccLimiter *slidingWindowLimiter
	regIPLimiter    *slidingWindowLimiter
}

func NewHandler(st store.Store, tokens *auth.TokenManager, corsOrigins []string) http.Handler {
	return NewHandlerWithOptions(st, tokens, Options{
		CORSOrigins: corsOrigins,
	})
}

func NewHandlerWithOptions(st store.Store, tokens *auth.TokenManager, opts Options) http.Handler {
	allowed := make(map[string]bool, len(opts.CORSOrigins))
	allowAll := false
	for _, o := range opts.CORSOrigins {
		if o == "*" {
			allowAll = true
		} else if o != "" {
			allowed[o] = true
		}
	}

	logger := opts.Logger
	if logger == nil {
		logger = slog.Default()
	}

	rlCfg := DefaultRateLimitConfig()
	if opts.AuthRateLimit != nil {
		rlCfg = *opts.AuthRateLimit
	}

	s := &Server{
		store:           st,
		tokens:          tokens,
		corsOrigins:     allowed,
		allowAll:        allowAll,
		logger:          logger,
		trustProxy:      opts.TrustProxy,
		loginIPLimiter:  newSlidingWindowLimiter(rlCfg.LoginIPMax, rlCfg.Window, opts.Now),
		loginAccLimiter: newSlidingWindowLimiter(rlCfg.LoginAccountMax, rlCfg.Window, opts.Now),
		regIPLimiter:    newSlidingWindowLimiter(rlCfg.RegisterIPMax, rlCfg.Window, opts.Now),
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("POST /api/auth/register", s.handleRegister)
	mux.HandleFunc("POST /api/auth/login", s.handleLogin)
	mux.HandleFunc("GET /api/me", s.requireAuth(s.handleMe))
	mux.HandleFunc("GET /api/matches", s.requireAuth(s.handleListMatches))
	mux.HandleFunc("POST /api/matches", s.requireAuth(s.handleCreateMatch))
	mux.HandleFunc("POST /api/matches/sync", s.requireAuth(s.handleSyncMatches))
	mux.HandleFunc("PATCH /api/matches/{id}/accuracy", s.requireAuth(s.handleUpdateAccuracy))
	mux.HandleFunc("DELETE /api/matches/{id}", s.requireAuth(s.handleDeleteMatch))
	mux.HandleFunc("DELETE /api/matches", s.requireAuth(s.handleClearMatches))

	return s.withSecurityHeaders(s.withRecovery(s.withCORS(mux)))
}

type responseTracker struct {
	http.ResponseWriter
	wroteHeader bool
}

func (rt *responseTracker) WriteHeader(code int) {
	rt.wroteHeader = true
	rt.ResponseWriter.WriteHeader(code)
}

func (rt *responseTracker) Write(b []byte) (int, error) {
	rt.wroteHeader = true
	return rt.ResponseWriter.Write(b)
}

func (rt *responseTracker) Unwrap() http.ResponseWriter {
	return rt.ResponseWriter
}

func (s *Server) logInternalError(r *http.Request, msg string, err error) {
	s.logger.ErrorContext(
		r.Context(),
		msg,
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
		tracker := &responseTracker{ResponseWriter: w}
		defer func() {
			if rec := recover(); rec != nil {
				s.logger.ErrorContext(
					r.Context(),
					"http handler panic recovered",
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
		origin := r.Header.Get("Origin")
		if origin != "" && (s.allowAll || s.corsOrigins[origin]) {
			if s.allowAll {
				w.Header().Set("Access-Control-Allow-Origin", "*")
			} else {
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Vary", "Origin")
			}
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
		ctx := context.WithValue(r.Context(), userIDKey, claims.UserID)
		next(w, r.WithContext(ctx))
	}
}

func currentUserID(r *http.Request) string {
	val, _ := r.Context().Value(userIDKey).(string)
	return val
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r, s.trustProxy)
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
	token, err := s.tokens.IssueToken(user.ID, user.Username)
	if err != nil {
		s.logInternalError(r, "falha ao emitir token no cadastro", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível iniciar a sessão.")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"token": token,
		"user":  user,
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	ip := clientIP(r, s.trustProxy)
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
	token, err := s.tokens.IssueToken(user.ID, user.Username)
	if err != nil {
		s.logInternalError(r, "falha ao emitir token no login", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível iniciar a sessão.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"token": token,
		"user":  user,
	})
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

func (s *Server) handleListMatches(w http.ResponseWriter, r *http.Request) {
	matches, st, err := s.store.ListMatches(r.Context(), currentUserID(r), 100)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao listar partidas", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível carregar as partidas.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"matches": matches,
		"stats":   st,
	})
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
	list, st, err := s.store.SyncMatches(r.Context(), uid, converted)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeError(w, http.StatusUnauthorized, "Conta não encontrada.")
			return
		}
		s.logInternalError(r, "falha ao sincronizar partidas", err)
		writeError(w, http.StatusInternalServerError, "Não foi possível sincronizar as partidas.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"matches": list,
		"stats":   st,
	})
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
