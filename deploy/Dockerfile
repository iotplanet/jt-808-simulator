# Build the frontend first: pnpm install --frozen-lockfile && pnpm build
FROM rust:1-bookworm AS rust-build
WORKDIR /src
RUN command -v python3 >/dev/null || (apt-get update && apt-get install -y --no-install-recommends python3)
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY apps/cli ./apps/cli
COPY apps/web-server ./apps/web-server
COPY apps/desktop/src-tauri ./apps/desktop/src-tauri
COPY examples ./examples
RUN cargo build -p jt808-web --release --locked
COPY apps/web/dist ./apps/web/dist
COPY scripts/release_licenses.py scripts/version.py ./scripts/
COPY scripts/licenses ./scripts/licenses
COPY THIRD_PARTY_NOTICES.md LICENSE NOTICE ./
# 使用容器自身的目标树。输入也可能是另一平台发行构建留下的 dist。
RUN python3 scripts/release_licenses.py --dest /tmp/licenses --merge-web apps/web/dist/THIRD_PARTY_LICENSES.txt web

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 jt808 && useradd --uid 10001 --gid jt808 --no-create-home jt808 \
    && mkdir -p /data && chown jt808:jt808 /data
WORKDIR /opt/jt808
COPY --from=rust-build /src/target/release/jt808-simulator-web ./jt808-simulator-web
COPY --from=rust-build /src/apps/web/dist ./web
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.md ./
COPY LICENSES ./LICENSES
USER 10001:10001
EXPOSE 3000
VOLUME ["/data"]
ENTRYPOINT ["/opt/jt808/jt808-simulator-web"]
CMD ["--bind", "0.0.0.0", "--port", "3000", "--static-dir", "/opt/jt808/web", "--data-dir", "/data"]
