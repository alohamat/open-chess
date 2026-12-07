package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/alohamat/open-chess/backend/internal/auth"
	"github.com/alohamat/open-chess/backend/internal/config"
	"github.com/alohamat/open-chess/backend/internal/httpapi"
	"github.com/alohamat/open-chess/backend/internal/store"
)

func newLogger(isProduction bool) *slog.Logger {
	if isProduction {
		return slog.New(slog.NewJSONHandler(os.Stdout, nil))
	}
	return slog.New(slog.NewTextHandler(os.Stdout, nil))
}

func main() {
	cfg, err := config.FromEnv()
	if err != nil {
		slog.New(slog.NewJSONHandler(os.Stderr, nil)).Error("configuração inválida", "error", err)
		os.Exit(1)
	}

	logger := newLogger(cfg.IsProduction())
	slog.SetDefault(logger)

	var (
		dataStore store.Store
		closeFn   func()
	)

	if cfg.StorageDriver == "memory" {
		logger.Warn("iniciando backend com STORAGE_DRIVER=memory (apenas desenvolvimento/testes)")
		dataStore = store.NewMemoryStore()
		closeFn = func() {}
	} else {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		mongoStore, err := store.NewMongoStore(ctx, cfg.MongoURI, cfg.MongoDB)
		cancel()
		if err != nil {
			logger.Error("falha ao conectar ao MongoDB", "uri", cfg.RedactedMongoURI(), "error", err)
			os.Exit(1)
		}
		dataStore = mongoStore
		closeFn = func() {
			closeCtx, closeCancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer closeCancel()
			_ = mongoStore.Close(closeCtx)
		}
	}
	defer closeFn()

	tokens := auth.NewTokenManager(cfg.JWTSecret, cfg.JWTTTL)
	handler := httpapi.NewHandlerWithOptions(dataStore, tokens, httpapi.Options{
		CORSOrigins:      cfg.CORSOrigins,
		Logger:           logger,
		TrustProxy:       cfg.TrustProxy,
		TrustedProxyHops: cfg.TrustedProxyHops,
		CookieSecure:     cfg.CookieSecure,
		CookieSameSite:   cfg.CookieSameSite,
		RefreshTTL:       cfg.RefreshTTL,
	})

	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           handler,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt, syscall.SIGTERM)

	go func() {
		logger.Info("open-chess backend iniciado", "port", cfg.Port, "driver", cfg.StorageDriver, "env", cfg.AppEnv)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			logger.Error("erro no servidor HTTP", "error", err)
			os.Exit(1)
		}
	}()

	<-stop
	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Error("erro ao encerrar servidor HTTP", "error", err)
	}
}
