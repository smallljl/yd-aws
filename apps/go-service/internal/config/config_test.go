package config

import (
	"strings"
	"testing"
)

func env(values map[string]string) func(string) string {
	return func(key string) string { return values[key] }
}

func TestLoadDefaults(t *testing.T) {
	cfg := Load(env(map[string]string{}))
	if cfg.Port != 8080 || cfg.DBPort != 5432 || cfg.DBName != "github_profiles" || cfg.DBUser != "postgres" {
		t.Fatalf("默认值不符: %+v", cfg)
	}
	if !cfg.DBSSL || cfg.DBSSLMode != "verify-full" || cfg.AutoMigrate {
		t.Fatalf("SSL 或迁移默认值不符: %+v", cfg)
	}
	if err := cfg.Validate(); err == nil {
		t.Fatal("缺少 DB_HOST 应校验失败")
	}
}

func TestLoadOverridesAndDSN(t *testing.T) {
	cfg := Load(env(map[string]string{
		"PORT":         "9090",
		"DB_HOST":      "aurora.example.internal",
		"DB_PORT":      "5433",
		"DB_NAME":      "profiles",
		"DB_USER":      "app",
		"DB_PASSWORD":  "p@ss/word",
		"DB_SSL":       "false",
		"AUTO_MIGRATE": "true",
	}))
	if cfg.Port != 9090 || cfg.DBPort != 5433 || cfg.DBName != "profiles" || cfg.DBUser != "app" {
		t.Fatalf("覆盖值不符: %+v", cfg)
	}
	if cfg.DBSSL || cfg.DBSSLMode != "disable" || !cfg.AutoMigrate {
		t.Fatalf("SSL 或迁移覆盖不符: %+v", cfg)
	}
	dsn := cfg.DSN()
	if !strings.Contains(dsn, "sslmode=disable") || !strings.Contains(dsn, "aurora.example.internal:5433") {
		t.Fatalf("DSN 不符: %s", dsn)
	}
	if strings.Contains(dsn, "p@ss/word") {
		t.Fatalf("DSN 密码未编码: %s", dsn)
	}
	if err := cfg.Validate(); err != nil {
		t.Fatalf("完整配置不应失败: %v", err)
	}
}

func TestLoadSSLModeOverride(t *testing.T) {
	cfg := Load(env(map[string]string{"DB_HOST": "db", "DB_SSL_MODE": "require"}))
	if cfg.DBSSLMode != "require" {
		t.Fatalf("DB_SSL_MODE 未生效: %+v", cfg)
	}
}
