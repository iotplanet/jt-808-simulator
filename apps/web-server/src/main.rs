use clap::{Parser, Subcommand};
use jt808_host::{
    AccountOptions, AccountService, HostLimits, LegacyClaimMode, LegacyMigrationService,
    ProjectHost, ProjectHostOptions, WorkspaceDatabase,
};
use jt808_web::{WebApplication, WebConfig};
use std::{net::IpAddr, path::PathBuf, time::Duration};

#[derive(Parser)]
#[command(
    name = "jt808-simulator-web",
    version,
    about = "JT/T 808 模拟器 Web 服务"
)]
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
    #[arg(long)]
    registration_open: bool,
    #[arg(long, default_value_t = 28800)]
    session_seconds: u64,
    #[arg(long, default_value_t = 8)]
    max_active_tasks: usize,
    /// Maximum active terminals shared by all accounts and projects (may only lower the build limit).
    #[arg(long, default_value_t = jt808_host::TERMINAL_LIMIT,
        value_parser = clap::value_parser!(u64).range(1..=jt808_host::TERMINAL_LIMIT))]
    max_terminals: u64,
    #[arg(long, default_value_t = 10485760)]
    max_upload_bytes: usize,
    #[arg(long, default_value_t = 2000)]
    event_retention: usize,
    #[arg(long)]
    capabilities: bool,
    #[command(subcommand)]
    maintenance: Option<Maintenance>,
}

#[derive(Subcommand)]
enum Maintenance {
    /// 本机维护：创建执行端账号，不启动 HTTP 或 808 连接
    CreateUser {
        #[arg(long)]
        username: String,
        #[arg(long)]
        password_file: PathBuf,
    },
    /// 本机维护：重置本人或其他本机账号密码并撤销其会话
    ResetPassword {
        #[arg(long)]
        username: String,
        #[arg(long)]
        password_file: PathBuf,
    },
    /// 本机维护：把无归属的旧 JSON 工作区认领给已有账号；不启动终端
    ClaimLegacy {
        #[arg(long)]
        username: String,
        #[arg(long)]
        password_file: PathBuf,
    },
    /// 本机在线备份：一致数据库快照和已索引文件，输出到不存在的新目录
    Backup {
        #[arg(long)]
        output: PathBuf,
    },
    /// 本机恢复：--data-dir 必须是不存在的新目录，默认禁用自动运行
    Restore {
        #[arg(long)]
        backup: PathBuf,
    },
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
    let maintenance = match args.maintenance {
        Some(Maintenance::Backup { output }) => {
            let manifest = jt808_host::backup_workspace(&args.data_dir, output).await?;
            println!("{}", serde_json::to_string(&manifest)?);
            return Ok(());
        }
        Some(Maintenance::Restore { backup }) => {
            let manifest = jt808_host::restore_workspace(backup, &args.data_dir).await?;
            println!("{}", serde_json::to_string(&manifest)?);
            return Ok(());
        }
        operation => operation,
    };
    if let Some(operation) = maintenance {
        let (username, password_file, action) = match operation {
            Maintenance::CreateUser {
                username,
                password_file,
            } => (username, password_file, 0),
            Maintenance::ResetPassword {
                username,
                password_file,
            } => (username, password_file, 1),
            Maintenance::ClaimLegacy {
                username,
                password_file,
            } => (username, password_file, 2),
            Maintenance::Backup { .. } | Maintenance::Restore { .. } => {
                unreachable!("handled local backup maintenance")
            }
        };
        let password = std::fs::read_to_string(password_file)?
            .trim_end_matches(['\r', '\n'])
            .to_owned();
        let database = WorkspaceDatabase::open(&args.data_dir, Default::default()).await?;
        let accounts = AccountService::new(
            database.clone(),
            AccountOptions {
                registration_open: false,
                ..Default::default()
            },
        )
        .await?;
        let result = if action == 1 {
            accounts
                .reset_local_password(&username, &password)
                .await
                .map(|_| serde_json::json!({"ok":true}))
        } else if action == 0 {
            accounts
                .create_local_user(&username, &password)
                .await
                .map(|_| serde_json::json!({"ok":true}))
        } else {
            async {
                let session = accounts.login(&username, &password).await?;
                let user = accounts.authenticate(&session.token).await?;
                let result = LegacyMigrationService::local(&accounts)
                    .await?
                    .claim(&user, None)
                    .await;
                accounts.logout(&user).await?;
                result.map(|receipt| serde_json::json!({"ok":true,"migration":receipt}))
            }
            .await
        };
        database.shutdown().await?;
        println!("{}", result?);
        return Ok(());
    }
    if args.capabilities {
        println!(
            "{}",
            jt808_host::stateless_call(jt808_host::HostCall::Capabilities {}, "web-server").await?
        );
        return Ok(());
    }
    let former_password = if let Some(path) = args.password_file {
        Some(
            std::fs::read_to_string(path)?
                .trim_end_matches(['\r', '\n'])
                .to_owned(),
        )
    } else {
        std::env::var("JT808_WEB_PASSWORD").ok()
    };
    if former_password
        .as_ref()
        .is_some_and(|p| p.is_empty() || p.len() > 4096)
    {
        return Err("former deployment password must contain 1..4096 bytes".into());
    }
    let limits = HostLimits {
        active_tasks: args.max_active_tasks,
        terminals: args.max_terminals,
        upload_bytes: args.max_upload_bytes,
        event_retention: args.event_retention,
        ..Default::default()
    };
    let host = ProjectHost::open(
        args.data_dir,
        ProjectHostOptions {
            limits,
            accounts: AccountOptions {
                registration_open: args.registration_open,
                session_ttl: Duration::from_secs(args.session_seconds),
                ..Default::default()
            },
            legacy_claim: LegacyClaimMode::Web { former_password },
            execution_location: "web-server".into(),
            ..Default::default()
        },
    )
    .await?;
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
        ..WebConfig::local(args.port, args.static_dir)
    };
    let app = WebApplication::new(host.clone(), config)?;
    let listener = tokio::net::TcpListener::bind((args.bind, args.port)).await?;
    eprintln!(
        "JT808 Simulator Web listening on {} · origin {origin} · JT/T 808 连接由服务器执行",
        listener.local_addr()?
    );
    let shutdown_host = host.clone();
    axum::serve(listener, app.router(args.max_upload_bytes))
        .with_graceful_shutdown(async move {
            shutdown_signal().await;
            let _ = shutdown_host.shutdown().await;
        })
        .await?;
    host.shutdown().await?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn terminal_limit_can_only_be_reduced() {
        let limit = jt808_host::TERMINAL_LIMIT;
        assert_eq!(Args::try_parse_from(["web"]).unwrap().max_terminals, limit);
        let parse =
            |value: u64| Args::try_parse_from(["web", "--max-terminals", &value.to_string()]);
        assert!(parse(0).is_err());
        assert!(parse(limit + 1).is_err());
        assert_eq!(parse(1).unwrap().max_terminals, 1);
        assert_eq!(parse(limit).unwrap().max_terminals, limit);
    }
}
