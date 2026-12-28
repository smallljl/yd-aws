package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/yd-profiles/go-service/internal/config"
	"github.com/yd-profiles/go-service/internal/httpapi"
	"github.com/yd-profiles/go-service/internal/profile"
)

func main() {
	cfg := config.Load(os.Getenv)
	if err := cfg.Validate(); err != nil {
		log.Fatalf("配置无效: %v", err)
	}

	poolConfig, err := pgxpool.ParseConfig(cfg.DSN())
	if err != nil {
		log.Fatalf("解析数据库连接串失败: %v", err)
	}
	poolConfig.MaxConns = 5
	poolConfig.MaxConnIdleTime = 30 * time.Second

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := pgxpool.NewWithConfig(ctx, poolConfig)
	if err != nil {
		log.Fatalf("创建数据库连接池失败: %v", err)
	}
	defer pool.Close()

	store := profile.NewPostgresStore(pool)
	if cfg.AutoMigrate {
		if err := store.EnsureSchema(ctx); err != nil {
			log.Fatalf("%v", err)
		}
	}

	server := &http.Server{
		Addr:              ":" + strconv.Itoa(cfg.Port),
		Handler:           httpapi.New(store),
		ReadHeaderTimeout: 5 * time.Second,
	}
	go func() {
		log.Printf("Go 人员数据服务监听 :%d", cfg.Port)
		if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("HTTP 服务异常退出: %v", err)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := server.Shutdown(shutdownCtx); err != nil {
		log.Printf("关闭 HTTP 服务失败: %v", err)
	}
}
