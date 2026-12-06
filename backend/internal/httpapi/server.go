package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/alohamat/open-chess/backend/internal/auth"
	"github.com/alohamat/open-chess/backend/internal/model"
	"github.com/alohamat/open-chess/backend/internal/store"
)

type contextKey string

const userIDKey contextKey = "userID"

type Server struct {
	store       store.Store
	tokens      *auth.TokenManager
	corsOrigins map[string]bool
	allowAll    bool
}

func NewHandler(st store.Store, tokens *auth.TokenManager, corsOrigins []string) http.Handler {
	allowed := make(map[string]bool, len(corsOrigins))
	allowAll := false
	for _, o := range corsOrigins {
		if o == "*" {
			allowAll = true
		} else if o != "" {
			allowed[o] = true
		}
	}

	s := &Server{
		store:       st,
		tokens:      tokens,
		corsOrigins: allowed,
		allowAll:    allowAll,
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

	return s.withCORS(mux)
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func decodeJSON(r *http.Request, dst any) error {
	dec := json.NewDecoder(http.MaxBytesReader(nil, r.Body, 2<<20))
	return dec.Decode(dst)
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
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "Corpo da requisição inválido.")
		return
	}
	cleanUsername, err := model.ValidateCredentials(body.Username, body.Password)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	hash, err := auth.HashPassword(body.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erro ao processar senha.")
		return
	}
	user, err := s.store.CreateUser(r.Context(), cleanUsername, hash)
	if err != nil {
		if errors.Is(err, store.ErrUsernameTaken) {
			writeError(w, http.StatusConflict, "Este nome de usuário já está em uso.")
			return
		}
		writeError(w, http.StatusInternalServerError, "Não foi possível criar a conta.")
		return
	}
	token, err := s.tokens.IssueToken(user.ID, user.Username)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Não foi possível iniciar a sessão.")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{
		"token": token,
		"user":  user,
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "Corpo da requisição inválido.")
		return
	}
	user, err := s.store.GetUserByUsername(r.Context(), body.Username)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "Usuário ou senha incorretos.")
		return
	}
	if err := auth.CheckPassword(user.PasswordHash, body.Password); err != nil {
		writeError(w, http.StatusUnauthorized, "Usuário ou senha incorretos.")
		return
	}
	token, err := s.tokens.IssueToken(user.ID, user.Username)
	if err != nil {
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
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "Dados da partida inválidos.")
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
	if err := decodeJSON(r, &body); err != nil {
		writeError(w, http.StatusBadRequest, "Lote de partidas inválido.")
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
	if err := decodeJSON(r, &acc); err != nil {
		writeError(w, http.StatusBadRequest, "Dados de precisão inválidos.")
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
		writeError(w, http.StatusInternalServerError, "Não foi possível limpar o histórico.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"stats": st})
}
