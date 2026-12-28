package config

import (
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"
)

// Config 是 Go 服务运行配置，来源为环境变量。
type Config struct {
	Port        int
	DBHost      string
	DBPort      int
	DBName      string
	DBUser      string
	DBPassword  string
	DBSSL       bool
	DBSSLMode   string
	AutoMigrate bool
}

func parseInt(value string, fallback int) int {
	if value == "" {
		return fallback
	}
	parsed, err := strconv.Atoi(strings.TrimSpace(value))
	if err != nil || parsed <= 0 {
		return fallback
	}
	return parsed
}

// Load 从 env 读取配置；未提供时使用与规格一致的默认值。
func Load(getenv func(string) string) Config {
	dbSSL := true
	if raw := strings.TrimSpace(getenv("DB_SSL")); raw != "" {
		dbSSL = !strings.EqualFold(raw, "false")
	}
	sslMode := strings.TrimSpace(getenv("DB_SSL_MODE"))
	if sslMode == "" {
		if dbSSL {
			sslMode = "verify-full"
		} else {
			sslMode = "disable"
		}
	}
	return Config{
		Port:        parseInt(getenv("PORT"), 8080),
		DBHost:      strings.TrimSpace(getenv("DB_HOST")),
		DBPort:      parseInt(getenv("DB_PORT"), 5432),
		DBName:      valueOrDefault(getenv("DB_NAME"), "github_profiles"),
		DBUser:      valueOrDefault(getenv("DB_USER"), "postgres"),
		DBPassword:  getenv("DB_PASSWORD"),
		DBSSL:       dbSSL,
		DBSSLMode:   sslMode,
		AutoMigrate: strings.EqualFold(strings.TrimSpace(getenv("AUTO_MIGRATE")), "true"),
	}
}

func valueOrDefault(value, fallback string) string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return fallback
	}
	return trimmed
}

// DSN 生成 PostgreSQL 连接串；密码通过 URL 编码避免特殊字符破坏连接串。
func (c Config) DSN() string {
	authority := url.URL{
		Scheme:   "postgres",
		User:     url.UserPassword(c.DBUser, c.DBPassword),
		Host:     net.JoinHostPort(c.DBHost, strconv.Itoa(c.DBPort)),
		Path:     "/" + c.DBName,
		RawQuery: url.Values{"sslmode": []string{c.DBSSLMode}}.Encode(),
	}
	return authority.String()
}

// Validate 校验必填配置。
func (c Config) Validate() error {
	if c.DBHost == "" {
		return fmt.Errorf("DB_HOST 未配置")
	}
	return nil
}
