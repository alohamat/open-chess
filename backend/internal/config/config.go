package config

import (
	"errors"
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

const (
	DefaultDevJWTSecret          = "open-chess-dev-secret-change-in-production"
	examplePlaceholderJWTSecret  = "troque-este-segredo-em-producao"
	MinProductionJWTSecretLength = 32
	defaultJWTTTL                = 15 * time.Minute
	defaultRefreshTTL            = 30 * 24 * time.Hour
	defaultTrustedProxyHops      = 1
)

type Config struct {
	AppEnv           string
	Port             string
	StorageDriver    string
	MongoURI         string
	MongoDB          string
	JWTSecret        string
	JWTTTL           time.Duration
	RefreshTTL       time.Duration
	CORSOrigins      []string
	TrustProxy       bool
	TrustedProxyHops int
	CookieSecure     bool
	CookieSameSite   string
}

func isLocalDevEnv(env string) bool {
	switch strings.ToLower(strings.TrimSpace(env)) {
	case "development", "dev", "local", "test":
		return true
	default:
		return false
	}
}

func (c Config) IsProduction() bool {
	return !isLocalDevEnv(c.AppEnv)
}

func (c Config) Validate() error {
	if c.JWTTTL <= 0 {
		return errors.New("JWT_TTL deve ser uma duração positiva")
	}
	if c.RefreshTTL <= 0 {
		return errors.New("REFRESH_TTL deve ser uma duração positiva")
	}
	if c.TrustedProxyHops < 1 {
		return errors.New("TRUSTED_PROXY_HOPS deve ser um inteiro maior ou igual a 1")
	}
	for _, origin := range c.CORSOrigins {
		if strings.TrimSpace(origin) == "*" {
			return errors.New("CORS_ORIGINS não pode usar wildcard '*' com autenticação baseada em cookies")
		}
	}
	switch strings.ToLower(strings.TrimSpace(c.CookieSameSite)) {
	case "", "auto", "lax", "none", "strict":
	default:
		return fmt.Errorf("COOKIE_SAME_SITE inválido (%q): informe auto, lax, none ou strict", c.CookieSameSite)
	}

	if c.IsProduction() {
		secret := strings.TrimSpace(c.JWTSecret)
		if secret == "" {
			return errors.New("JWT_SECRET é obrigatório fora do ambiente local de desenvolvimento")
		}
		if secret == DefaultDevJWTSecret || secret == examplePlaceholderJWTSecret {
			return errors.New("JWT_SECRET não pode usar o segredo padrão de desenvolvimento fora do ambiente local")
		}
		if len(secret) < MinProductionJWTSecretLength {
			return fmt.Errorf("JWT_SECRET deve ter pelo menos %d caracteres fora do ambiente local", MinProductionJWTSecretLength)
		}
	}
	return nil
}

func (c Config) RedactedMongoURI() string {
	parsed, err := url.Parse(c.MongoURI)
	if err != nil {
		return "<invalid-mongo-uri>"
	}
	return parsed.Redacted()
}

func FromEnv() (Config, error) {
	appEnv := strings.ToLower(strings.TrimSpace(os.Getenv("APP_ENV")))
	if appEnv == "" {
		appEnv = "development"
	}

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
	if jwtSecret == "" && isLocalDevEnv(appEnv) {
		jwtSecret = DefaultDevJWTSecret
	}

	jwtTTL := defaultJWTTTL
	if rawTTL := strings.TrimSpace(os.Getenv("JWT_TTL")); rawTTL != "" {
		parsedTTL, err := time.ParseDuration(rawTTL)
		if err != nil || parsedTTL <= 0 {
			return Config{}, fmt.Errorf("JWT_TTL inválido (%q): informe uma duração Go positiva (ex: 15m)", rawTTL)
		}
		jwtTTL = parsedTTL
	}

	refreshTTL := defaultRefreshTTL
	if rawRefreshTTL := strings.TrimSpace(os.Getenv("REFRESH_TTL")); rawRefreshTTL != "" {
		parsedTTL, err := time.ParseDuration(rawRefreshTTL)
		if err != nil || parsedTTL <= 0 {
			return Config{}, fmt.Errorf("REFRESH_TTL inválido (%q): informe uma duração Go positiva (ex: 720h)", rawRefreshTTL)
		}
		refreshTTL = parsedTTL
	}

	trustProxy := false
	if rawTrustProxy := strings.TrimSpace(os.Getenv("TRUST_PROXY")); rawTrustProxy != "" {
		parsedBool, err := strconv.ParseBool(rawTrustProxy)
		if err != nil {
			return Config{}, fmt.Errorf("TRUST_PROXY inválido (%q): informe true ou false", rawTrustProxy)
		}
		trustProxy = parsedBool
	}

	trustedProxyHops := defaultTrustedProxyHops
	if rawHops := strings.TrimSpace(os.Getenv("TRUSTED_PROXY_HOPS")); rawHops != "" {
		parsedHops, err := strconv.Atoi(rawHops)
		if err != nil || parsedHops < 1 {
			return Config{}, fmt.Errorf("TRUSTED_PROXY_HOPS inválido (%q): informe um inteiro maior ou igual a 1", rawHops)
		}
		trustedProxyHops = parsedHops
	}

	cookieSecure := !isLocalDevEnv(appEnv)
	if rawCookieSecure := strings.TrimSpace(os.Getenv("COOKIE_SECURE")); rawCookieSecure != "" {
		parsedBool, err := strconv.ParseBool(rawCookieSecure)
		if err != nil {
			return Config{}, fmt.Errorf("COOKIE_SECURE inválido (%q): informe true ou false", rawCookieSecure)
		}
		cookieSecure = parsedBool
	}

	cookieSameSite := "auto"
	if rawSameSite := strings.ToLower(strings.TrimSpace(os.Getenv("COOKIE_SAME_SITE"))); rawSameSite != "" {
		switch rawSameSite {
		case "auto", "lax", "none", "strict":
			cookieSameSite = rawSameSite
		default:
			return Config{}, fmt.Errorf("COOKIE_SAME_SITE inválido (%q): informe auto, lax, none ou strict", rawSameSite)
		}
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

	cfg := Config{
		AppEnv:           appEnv,
		Port:             port,
		StorageDriver:    storageDriver,
		MongoURI:         mongoURI,
		MongoDB:          mongoDB,
		JWTSecret:        jwtSecret,
		JWTTTL:           jwtTTL,
		RefreshTTL:       refreshTTL,
		CORSOrigins:      origins,
		TrustProxy:       trustProxy,
		TrustedProxyHops: trustedProxyHops,
		CookieSecure:     cookieSecure,
		CookieSameSite:   cookieSameSite,
	}

	if err := cfg.Validate(); err != nil {
		return Config{}, err
	}
	return cfg, nil
}
