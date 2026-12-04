package main

import (
	"context"
	"errors"
	"log"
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

func main() {
	cfg := config.FromEnv()

	var (
		dataStore store.Store
		closeFn   func()
	)

	if cfg.StorageDriver == "memory" {
		log.Printf("iniciando backend com STORAGE_DRIVER=memory (apenas desenvolvimento/testes)")
		dataStore = store.NewMemoryStore()
		closeFn = func() {}
	} else {
		ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
		mongoStore, err := store.NewMongoStore(ctx, cfg.MongoURI, cfg.MongoDB)
		cancel()
		if err != nil {
			log.Fatalf("falha ao conectar ao MongoDB (%s): %v", cfg.MongoURI, err)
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
	handler := httpapi.NewHandler(dataStore, tokens, cfg.CORSOrigins)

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
		log.Printf("open-chess backend ouvindo em :%s (driver=%s)", cfg.Port, cfg.StorageDriver)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("erro no servidor HTTP: %v", err)
		}
	}()

	<-stop
	shutdownCtx, shutdownCancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer shutdownCancel()
	_ = srv.Shutdown(shutdownCtx)
}
