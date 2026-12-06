package model

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"time"
)

type MatchMode string

const (
	ModeLocal  MatchMode = "local"
	ModeBot    MatchMode = "bot"
	ModeOnline MatchMode = "online"

	MaxPGNLength           = 65536
	MaxOpponentLabelLength = 120
	MaxPlayerNameLength    = 80
	MaxResultReasonLength  = 120
	MaxTimeControlLength   = 64
)

var usernameRegex = regexp.MustCompile(`^[a-zA-Z0-9_-]{3,24}$`)

type PlayerStats struct {
	TotalGames      int      `json:"totalGames" bson:"totalGames"`
	RatedGames      int      `json:"ratedGames" bson:"ratedGames"`
	Wins            int      `json:"wins" bson:"wins"`
	Draws           int      `json:"draws" bson:"draws"`
	Losses          int      `json:"losses" bson:"losses"`
	WinRate         float64  `json:"winRate" bson:"winRate"`
	AverageAccuracy *float64 `json:"averageAccuracy" bson:"averageAccuracy"`
	ReviewedGames   int      `json:"reviewedGames" bson:"reviewedGames"`
}

type User struct {
	ID           string      `json:"id"`
	Username     string      `json:"username"`
	PasswordHash string      `json:"-"`
	Stats        PlayerStats `json:"stats"`
	CreatedAt    time.Time   `json:"createdAt"`
	UpdatedAt    time.Time   `json:"updatedAt"`
}

type MatchAccuracy struct {
	White *float64 `json:"white" bson:"white"`
	Black *float64 `json:"black" bson:"black"`
}

type Match struct {
	ID            string         `json:"id"`
	UserID        string         `json:"-"`
	PlayedAt      time.Time      `json:"playedAt"`
	Mode          MatchMode      `json:"mode"`
	OpponentLabel string         `json:"opponentLabel"`
	PlayerColor   string         `json:"playerColor"`
	WhiteName     string         `json:"whiteName"`
	BlackName     string         `json:"blackName"`
	Result        string         `json:"result"`
	ResultReason  string         `json:"resultReason"`
	TimeControl   string         `json:"timeControl"`
	MovesCount    int            `json:"movesCount"`
	Accuracy      *MatchAccuracy `json:"accuracy"`
	PGN           string         `json:"pgn"`
}

type MatchInput struct {
	ID            string         `json:"id"`
	PlayedAt      string         `json:"playedAt"`
	Mode          MatchMode      `json:"mode"`
	OpponentLabel string         `json:"opponentLabel"`
	PlayerColor   string         `json:"playerColor"`
	WhiteName     string         `json:"whiteName"`
	BlackName     string         `json:"blackName"`
	Result        string         `json:"result"`
	ResultReason  string         `json:"resultReason"`
	TimeControl   string         `json:"timeControl"`
	MovesCount    int            `json:"movesCount"`
	Accuracy      *MatchAccuracy `json:"accuracy"`
	PGN           string         `json:"pgn"`
}

type RefreshToken struct {
	ID             string     `json:"id"`
	UserID         string     `json:"userId"`
	TokenHash      string     `json:"-"`
	FamilyID       string     `json:"familyId"`
	ExpiresAt      time.Time  `json:"expiresAt"`
	RevokedAt      *time.Time `json:"revokedAt,omitempty"`
	ReplacedByHash string     `json:"-"`
	CreatedAt      time.Time  `json:"createdAt"`
}

type MatchCursor struct {
	PlayedAt time.Time `json:"playedAt"`
	ID       string    `json:"id,omitempty"`
}

func EncodeMatchCursor(playedAt time.Time, id string) string {
	payload, err := json.Marshal(MatchCursor{
		PlayedAt: playedAt.UTC(),
		ID:       id,
	})
	if err != nil {
		return ""
	}
	return base64.RawURLEncoding.EncodeToString(payload)
}

func DecodeMatchCursor(raw string) (MatchCursor, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return MatchCursor{}, errors.New("Cursor de paginação vazio.")
	}

	if decoded, err := base64.RawURLEncoding.DecodeString(trimmed); err == nil {
		var cur MatchCursor
		if jsonErr := json.Unmarshal(decoded, &cur); jsonErr == nil && !cur.PlayedAt.IsZero() {
			cur.PlayedAt = cur.PlayedAt.UTC()
			cur.ID = strings.TrimSpace(cur.ID)
			return cur, nil
		}
	}

	parsed, err := time.Parse(time.RFC3339Nano, trimmed)
	if err != nil {
		parsed, err = time.Parse(time.RFC3339, trimmed)
	}
	if err != nil {
		return MatchCursor{}, errors.New("Cursor de paginação inválido.")
	}
	return MatchCursor{PlayedAt: parsed.UTC()}, nil
}

func ValidatePassword(password string) error {
	if len(password) < 6 || len(password) > 72 {
		return errors.New("A senha deve ter entre 6 e 72 caracteres.")
	}
	return nil
}

func ValidateCredentials(username, password string) (string, error) {
	trimmed := strings.TrimSpace(username)
	if !usernameRegex.MatchString(trimmed) {
		return "", errors.New("O nome de usuário deve ter entre 3 e 24 caracteres (letras, números, _ ou -).")
	}
	if err := ValidatePassword(password); err != nil {
		return "", err
	}
	return trimmed, nil
}

func ValidateAccuracy(acc *MatchAccuracy) error {
	if acc == nil {
		return nil
	}
	if acc.White != nil && (*acc.White < 0 || *acc.White > 100) {
		return errors.New("Precisão das Brancas deve estar entre 0 e 100.")
	}
	if acc.Black != nil && (*acc.Black < 0 || *acc.Black > 100) {
		return errors.New("Precisão das Pretas deve estar entre 0 e 100.")
	}
	return nil
}

func (in MatchInput) ToMatch(userID string) (Match, error) {
	id := strings.TrimSpace(in.ID)
	if id == "" || len(id) > 128 {
		return Match{}, errors.New("Identificador da partida inválido.")
	}
	if in.Mode != ModeLocal && in.Mode != ModeBot && in.Mode != ModeOnline {
		return Match{}, errors.New("Modo de partida inválido.")
	}
	if in.PlayerColor != "w" && in.PlayerColor != "b" {
		return Match{}, errors.New("Cor do jogador inválida.")
	}
	if in.Result != "1-0" && in.Result != "0-1" && in.Result != "1/2-1/2" {
		return Match{}, errors.New("Resultado da partida inválido.")
	}
	if in.MovesCount < 0 {
		return Match{}, errors.New("Contagem de lances inválida.")
	}
	if strings.TrimSpace(in.PGN) == "" {
		return Match{}, errors.New("PGN da partida é obrigatório.")
	}
	if len(in.PGN) > MaxPGNLength {
		return Match{}, errors.New("PGN da partida excede o tamanho máximo permitido.")
	}
	opponentLabel := strings.TrimSpace(in.OpponentLabel)
	if len(opponentLabel) > MaxOpponentLabelLength {
		return Match{}, errors.New("Identificação do oponente excede o tamanho máximo permitido.")
	}
	whiteName := strings.TrimSpace(in.WhiteName)
	if len(whiteName) > MaxPlayerNameLength {
		return Match{}, errors.New("Nome das Brancas excede o tamanho máximo permitido.")
	}
	blackName := strings.TrimSpace(in.BlackName)
	if len(blackName) > MaxPlayerNameLength {
		return Match{}, errors.New("Nome das Pretas excede o tamanho máximo permitido.")
	}
	resultReason := strings.TrimSpace(in.ResultReason)
	if len(resultReason) > MaxResultReasonLength {
		return Match{}, errors.New("Motivo do resultado excede o tamanho máximo permitido.")
	}
	timeControl := strings.TrimSpace(in.TimeControl)
	if len(timeControl) > MaxTimeControlLength {
		return Match{}, errors.New("Controle de tempo excede o tamanho máximo permitido.")
	}
	if err := ValidateAccuracy(in.Accuracy); err != nil {
		return Match{}, err
	}

	playedAt := time.Now().UTC()
	if strings.TrimSpace(in.PlayedAt) != "" {
		parsed, err := time.Parse(time.RFC3339Nano, in.PlayedAt)
		if err != nil {
			parsed, err = time.Parse(time.RFC3339, in.PlayedAt)
		}
		if err != nil {
			return Match{}, errors.New("Data da partida inválida.")
		}
		playedAt = parsed.UTC()
	}

	return Match{
		ID:            id,
		UserID:        userID,
		PlayedAt:      playedAt,
		Mode:          in.Mode,
		OpponentLabel: opponentLabel,
		PlayerColor:   in.PlayerColor,
		WhiteName:     whiteName,
		BlackName:     blackName,
		Result:        in.Result,
		ResultReason:  resultReason,
		TimeControl:   timeControl,
		MovesCount:    in.MovesCount,
		Accuracy:      in.Accuracy,
		PGN:           in.PGN,
	}, nil
}
