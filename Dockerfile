# syntax=docker/dockerfile:1.7
# Open Agent Artifacts 镜像：网页 + 服务器打成一个二进制，最终镜像只有它（distroless，带 CA 证书）。
#   docker build -t open-agent-artifacts .
#   docker run -p 8848:8848 -v oad-data:/data -e OAA_ADMIN_EMAIL=me@example.com -e OAA_ADMIN_PASSWORD=... open-agent-artifacts

ARG RUST_VERSION=1
ARG NODE_VERSION=24

# ---------- 1. 数据库引擎的 WASM（网页里的筛选、排序、公式和服务器同一份代码）----------
FROM rust:${RUST_VERSION}-bookworm AS wasm
ARG WASM_BINDGEN=0.2.130
RUN rustup target add wasm32-unknown-unknown
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    cargo install wasm-bindgen-cli --version ${WASM_BINDGEN} --locked
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY vendor vendor
COPY crates crates
# Cargo 工作区的成员（只用来编译检查，不进镜像）
COPY examples/rust-mount examples/rust-mount
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build -p oad-db --features wasm --target wasm32-unknown-unknown --release \
      --config 'profile.release.opt-level=3' --config 'profile.release.strip=false' \
 && wasm-bindgen --target web --remove-name-section --remove-producers-section \
      --out-dir /out/db-wasm --out-name oad_db target/wasm32-unknown-unknown/release/oad_db.wasm

# ---------- 2. 网页 ----------
FROM node:${NODE_VERSION}-bookworm-slim AS web
RUN corepack enable && corepack prepare pnpm@8.7.5 --activate
WORKDIR /src
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY patches patches
COPY packages packages
COPY apps apps
COPY examples examples
COPY scripts scripts
COPY --from=wasm /out/db-wasm packages/db-wasm/dist
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --ignore-scripts
RUN pnpm --filter @open-agent-artifacts/web build

# ---------- 3. 服务器（把网页打进去）----------
FROM rust:${RUST_VERSION}-bookworm AS server
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY vendor vendor
COPY crates crates
# Cargo 工作区的成员（只用来编译检查，不进镜像）
COPY examples/rust-mount examples/rust-mount
COPY --from=web /src/apps/web/dist apps/web/dist
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target \
    cargo build --release -p oad-bin \
 && mkdir -p /out /data \
 && cp target/release/open-agent-artifacts /out/open-agent-artifacts \
 && ln -s open-agent-artifacts /out/open-agent-docs

# ---------- 4. 运行 ----------
FROM gcr.io/distroless/cc-debian12:nonroot
# 二进制和指向它的软链接 open-agent-docs（改名前的名字）；整个目录复制，软链接才保留
COPY --from=server /out/ /usr/local/bin/
COPY --from=server --chown=65532:65532 /data /data
# 默认值故意写旧名字 OAD_*：旧名字优先级最低，用户 -e 设新名字 OAA_* 或旧名字都能盖过它；
# 写成新名字的话，老用户 -e OAD_DATA_DIR=… 会被镜像的默认值盖掉（新名字优先）
ENV OAD_HOST=0.0.0.0 \
    OAD_PORT=8848 \
    OAD_DATA_DIR=/data
VOLUME /data
EXPOSE 8848
USER nonroot
ENTRYPOINT ["/usr/local/bin/open-agent-artifacts"]
CMD ["serve"]
