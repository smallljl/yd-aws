# syntax=docker/dockerfile:1

# 构建阶段：编译静态 Go 二进制
FROM golang:1.23-alpine AS builder
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/server ./cmd/server

# 下载 RDS 全局 CA 证书包并与系统根证书合并，供 verify-full 校验 Aurora TLS。
RUN apk add --no-cache ca-certificates wget \
    && wget -q -O /out/rds-global-bundle.pem https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem \
    && cat /etc/ssl/certs/ca-certificates.crt /out/rds-global-bundle.pem > /out/ca-certificates.crt

# 运行阶段：distroless 非 root，仅包含二进制与含 RDS CA 的信任库
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=builder /out/server /server
COPY --from=builder /out/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/server"]
