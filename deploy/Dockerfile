# Build the frontend first: pnpm install --frozen-lockfile && pnpm build
FROM rust:1-bookworm AS rust-build
WORKDIR /src
COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY apps ./apps
COPY examples ./examples
RUN cargo build -p jt808-web --release --locked

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 jt808 && useradd --uid 10001 --gid jt808 --no-create-home jt808 \
    && mkdir -p /data && chown jt808:jt808 /data
WORKDIR /opt/jt808
COPY --from=rust-build /src/target/release/jt808-simulator-web ./jt808-simulator-web
COPY apps/web/dist ./web
COPY LICENSE NOTICE THIRD_PARTY_NOTICES.md ./
COPY LICENSES ./LICENSES
USER 10001:10001
EXPOSE 3000
VOLUME ["/data"]
ENTRYPOINT ["/opt/jt808/jt808-simulator-web"]
CMD ["--bind", "0.0.0.0", "--port", "3000", "--static-dir", "/opt/jt808/web", "--data-dir", "/data"]
