use clap::Parser;
use jt808_host::{HostLimits, HostRegistry, ReferenceRuntime, ReferenceSettings};
use jt808_web::{WebApplication, WebConfig};
use std::{net::IpAddr, path::PathBuf, time::Duration};

#[derive(Parser)]
#[command(name = "jt808-web", version, about = "JT/T 808 模拟器 Web 服务")]
struct Args {
    #[arg(long, default_value = "127.0.0.1")]
    bind: IpAddr,
    #[arg(long, default_value_t = 3000)]
    port: u16,
    #[arg(long, default_value = ".local/web")]
    data_dir: PathBuf,
    #[arg(long, default_value = "apps/web/dist")]
    static_dir: PathBuf,
    #[arg(long)]
    public_origin: Option<String>,
    #[arg(long)]
    secure_cookie: bool,
    #[arg(long)]
    password_file: Option<PathBuf>,
    #[arg(long, default_value_t = 28800)]
    session_seconds: u64,
    #[arg(long, default_value_t = 8)]
    max_active_tasks: usize,
    #[arg(long, default_value_t = 1000)]
    max_terminals: u64,
    #[arg(long, default_value_t = 10485760)]
    max_upload_bytes: usize,
    #[arg(long, default_value_t = 2000)]
    event_retention: usize,
    #[arg(long)]
    reference_config: Option<std::path::PathBuf>,
    #[arg(long)]
    capabilities: bool,
}

#[tokio::main]
async fn main() {
    if let Err(error) = run().await {
        eprintln!("{error}");
        std::process::exit(2);
    }
}
async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let args = Args::parse();
    let settings: ReferenceSettings = match args.reference_config {
        Some(path) => serde_json::from_str(&std::fs::read_to_string(path)?)?,
        None => Default::default(),
    };
    let bearer = std::env::var("JT808_XTREAM_BEARER").ok();
    let reference = ReferenceRuntime::new(settings, bearer.as_deref(), "web-server")?;
    if args.capabilities {
        println!(
            "{}",
            jt808_host::stateless_call(jt808_host::HostCall::Capabilities {}, &reference).await?
        );
        return Ok(());
    }
    let password = if let Some(path) = args.password_file {
        std::fs::read_to_string(path)?
            .trim_end_matches(['\r', '\n'])
            .to_owned()
    } else {
        std::env::var("JT808_WEB_PASSWORD")
            .map_err(|_| "set JT808_WEB_PASSWORD or --password-file")?
    };
    if password.is_empty() {
        return Err("configure a nonempty shared password".into());
    }
    let limits = HostLimits {
        active_tasks: args.max_active_tasks,
        terminals: args.max_terminals,
        upload_bytes: args.max_upload_bytes,
        event_retention: args.event_retention,
        ..Default::default()
    };
    let registry = HostRegistry::open(args.data_dir, reference, limits)?;
    let origin = args.public_origin.unwrap_or_else(|| {
        format!(
            "http://{}:{}",
            if args.bind.is_ipv6() {
                format!("[{}]", args.bind)
            } else {
                args.bind.to_string()
            },
            args.port
        )
    });
    let config = WebConfig {
        public_origin: origin.clone(),
        secure_cookie: args.secure_cookie,
        session_ttl: Duration::from_secs(args.session_seconds),
        ..WebConfig::local(password, args.port, args.static_dir)
    };
    let app = WebApplication::new(registry.clone(), config)?;
    let listener = tokio::net::TcpListener::bind((args.bind, args.port)).await?;
    eprintln!(
        "JT808 Web listening on {} · origin {origin} · 808/参考请求由服务器执行",
        listener.local_addr()?
    );
    let shutdown_registry = registry.clone();
    axum::serve(listener, app.router(args.max_upload_bytes))
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            let _ = shutdown_registry.shutdown().await;
        })
        .await?;
    registry.shutdown().await?;
    Ok(())
}
async fn shutdown_signal() {
    #[cfg(unix)]
    {
        let mut terminate =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                .expect("install SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {},
            _ = terminate.recv() => {},
        }
    }
    #[cfg(not(unix))]
    let _ = tokio::signal::ctrl_c().await;
}
