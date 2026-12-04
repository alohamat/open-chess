package config

import (
	"os"
	"strings"
	"time"
)

type Config struct {
	Port          string
	StorageDriver string
	MongoURI      string
	MongoDB       string
	JWTSecret     string
	JWTTTL        time.Duration
	CORSOrigins   []string
}

func FromEnv() Config {
	port := strings.TrimSpace(os.Getenv("PORT"))
	if port == "" {
		port = "8080"
	}

	storageDriver := strings.ToLower(strings.TrimSpace(os.Getenv("STORAGE_DRIVER")))
	if storageDriver == "" {
		storageDriver = "mongo"
	}

	mongoURI := strings.TrimSpace(os.Getenv("MONGO_URI"))
	if mongoURI == "" {
		mongoURI = "mongodb://localhost:27017"
	}

	mongoDB := strings.TrimSpace(os.Getenv("MONGO_DB"))
	if mongoDB == "" {
		mongoDB = "open_chess"
	}

	jwtSecret := strings.TrimSpace(os.Getenv("JWT_SECRET"))
	if jwtSecret == "" {
		jwtSecret = "open-chess-dev-secret-change-in-production"
	}

	corsRaw := strings.TrimSpace(os.Getenv("CORS_ORIGINS"))
	if corsRaw == "" {
		corsRaw = "http://localhost:5173,http://127.0.0.1:5173"
	}
	var origins []string
	for _, part := range strings.Split(corsRaw, ",") {
		trimmed := strings.TrimSpace(part)
		if trimmed != "" {
			origins = append(origins, trimmed)
		}
	}

	return Config{
		Port:          port,
		StorageDriver: storageDriver,
		MongoURI:      mongoURI,
		MongoDB:       mongoDB,
		JWTSecret:     jwtSecret,
		JWTTTL:        30 * 24 * time.Hour,
		CORSOrigins:   origins,
	}
}
