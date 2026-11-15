use crate::{
    SessionSummary, UserSummary, WorkspaceDatabase,
    storage::{identity, invalid, io_error, timestamp},
};
use argon2::{
    Algorithm, Argon2, Params, PasswordHash, PasswordHasher, PasswordVerifier, Version,
    password_hash::SaltString,
};
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use rusqlite::{OptionalExtension, params};
use sha2::{Digest, Sha256};
use std::{sync::Arc, time::Duration};
use tokio::sync::{Semaphore, watch};

pub const REMEMBERED_SESSION_TTL: Duration = Duration::from_secs(30 * 24 * 60 * 60);

#[derive(Debug, Clone)]
pub struct AccountOptions {
    pub registration_open: bool,
    pub session_ttl: Duration,
    pub max_sessions: usize,
    pub hash_concurrency: usize,
}
impl Default for AccountOptions {
    fn default() -> Self {
        Self {
            registration_open: true,
            session_ttl: Duration::from_secs(8 * 60 * 60),
            max_sessions: 256,
            hash_concurrency: 2,
        }
    }
}

/// Constructed only by validating a host session. Not deserializable or
/// constructible by HTTP/IPC input.
#[derive(Clone)]
pub struct AuthenticatedUser {
    user: UserSummary,
    token_hash: String,
}
impl AuthenticatedUser {
    /// Public session identity, not a credential: it cannot authenticate a
    /// request. It fences another tab replacing the browser's shared cookie.
    pub fn session_context(&self) -> String {
        digest(&format!("jt808-session-context:{}", self.token_hash))
    }
    pub fn user(&self) -> &UserSummary {
        &self.user
    }
    pub(crate) fn id(&self) -> &str {
        &self.user.id
    }
    pub(crate) fn validate_on(&self, c: &rusqlite::Connection) -> Result<()> {
        let valid: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM sessions WHERE token_hash=?1 AND user_id=?2 AND expires_at>?3)", params![self.token_hash,self.user.id,timestamp()], |r| r.get(0)).map_err(io_error)?;
        if valid { Ok(()) } else { Err(authentication()) }
    }
}
impl std::fmt::Debug for AuthenticatedUser {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AuthenticatedUser")
            .field("user", &self.user)
            .finish_non_exhaustive()
    }
}

pub struct LoginSession {
    pub summary: SessionSummary,
    pub token: String,
}
impl std::fmt::Debug for LoginSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LoginSession")
            .field("summary", &self.summary)
            .finish_non_exhaustive()
    }
}

struct Inner {
    database: WorkspaceDatabase,
    options: AccountOptions,
    hashing: Arc<Semaphore>,
    dummy_hash: String,
    invalidations: watch::Sender<u64>,
}
#[derive(Clone)]
pub struct AccountService(Arc<Inner>);
impl AccountService {
    pub async fn new(database: WorkspaceDatabase, options: AccountOptions) -> Result<Self> {
        if options.hash_concurrency == 0
            || options.max_sessions == 0
            || options.session_ttl.is_zero()
            || chrono::Duration::from_std(options.session_ttl).is_err()
        {
            return Err(invalid(
                "account limits and session lifetime must be positive and supported",
                "accounts",
            ));
        }
        let dummy_hash = tokio::task::spawn_blocking(|| hash_password("dummy-session-verifier"))
            .await
            .map_err(io_error)??;
        let hashing = Arc::new(Semaphore::new(options.hash_concurrency));
        let (invalidations, _) = watch::channel(0);
        Ok(Self(Arc::new(Inner {
            database,
            options,
            hashing,
            dummy_hash,
            invalidations,
        })))
    }

    pub fn registration_open(&self) -> bool {
        self.0.options.registration_open
    }
    pub fn session_ttl(&self) -> Duration {
        self.0.options.session_ttl
    }
    pub(crate) fn database(&self) -> WorkspaceDatabase {
        self.0.database.clone()
    }
    pub fn invalidations(&self) -> watch::Receiver<u64> {
        self.0.invalidations.subscribe()
    }

    pub async fn register(&self, username: &str, password: &str) -> Result<UserSummary> {
        if !self.registration_open() {
            return Err(invalid("registration is closed", "username"));
        }
        self.create_local_user(username, password).await
    }

    /// Local maintenance only; transport layers must use register instead.
    pub async fn create_local_user(&self, username: &str, password: &str) -> Result<UserSummary> {
        let (username, key) = normalize_username(username)?;
        validate_password(password)?;
        let password = password.to_owned();
        let hash = self.hashing(move || hash_password(&password)).await?;
        let user = UserSummary {
            id: identity(),
            username,
            created_at: timestamp(),
        };
        let output = user.clone();
        self.0.database.transaction(move |tx| {
            let used: bool = tx.query_row("SELECT EXISTS(SELECT 1 FROM users WHERE username_key=?1)", [&key], |r| r.get(0)).map_err(io_error)?;
            if used { return Err(SimulatorError::new(ErrorCategory::Conflict, "username already exists").at("username")); }
            tx.execute("INSERT INTO users(id,username_key,username,password_hash,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?5)",
                params![user.id, key, user.username, hash, user.created_at]).map_err(io_error)?;
            Ok(())
        }).await?;
        Ok(output)
    }

    pub async fn login(&self, username: &str, password: &str) -> Result<LoginSession> {
        self.login_with_remember(username, password, false).await
    }

    pub async fn login_with_remember(
        &self,
        username: &str,
        password: &str,
        remember: bool,
    ) -> Result<LoginSession> {
        let (_, key) = normalize_username(username).map_err(|_| authentication())?;
        if password.len() > 1024 {
            return Err(authentication());
        }
        let found = self
            .0
            .database
            .call(move |c| {
                c.query_row(
                    "SELECT id,username,created_at,password_hash FROM users WHERE username_key=?1",
                    [key],
                    |r| {
                        Ok((
                            UserSummary {
                                id: r.get(0)?,
                                username: r.get(1)?,
                                created_at: r.get(2)?,
                            },
                            r.get::<_, String>(3)?,
                        ))
                    },
                )
                .optional()
                .map_err(io_error)
            })
            .await?;
        let expected = found
            .as_ref()
            .map(|(_, h)| h.clone())
            .unwrap_or_else(|| self.0.dummy_hash.clone());
        let password = password.to_owned();
        let verify_hash = expected.clone();
        let valid = self
            .hashing(move || Ok(verify_password(&password, &verify_hash)))
            .await?;
        let Some((user, _)) = found.filter(|_| valid) else {
            return Err(authentication());
        };
        let token = random_token()?;
        let token_hash = digest(&token);
        let now = chrono::Utc::now();
        let expires_at = now
            .checked_add_signed(
                chrono::Duration::from_std(if remember {
                    REMEMBERED_SESSION_TTL
                } else {
                    self.0.options.session_ttl
                })
                .map_err(io_error)?,
            )
            .ok_or_else(|| invalid("session expiration is out of range", "accounts.sessionTtl"))?
            .to_rfc3339();
        let expiry = expires_at.clone();
        let user_id = user.id.clone();
        let max_sessions = self.0.options.max_sessions;
        self.0.database.transaction(move |tx| {
            let current_hash: String = tx.query_row("SELECT password_hash FROM users WHERE id=?1", [&user_id], |r| r.get(0)).map_err(io_error)?;
            if current_hash != expected { return Err(authentication()); }
            tx.execute("DELETE FROM sessions WHERE expires_at<=?1", [now.to_rfc3339()]).map_err(io_error)?;
            let count: usize = tx.query_row("SELECT COUNT(*) FROM sessions", [], |r| r.get(0)).map_err(io_error)?;
            if count >= max_sessions { return Err(SimulatorError::new(ErrorCategory::Capacity, "session capacity reached")); }
            tx.execute("INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?1,?2,?3,?4)", params![token_hash,user_id,expiry,now.to_rfc3339()]).map_err(io_error)?;
            Ok(())
        }).await?;
        Ok(LoginSession {
            summary: SessionSummary { user, expires_at },
            token,
        })
    }

    /// Create a private window session from a remembered credential. The new
    /// session keeps the original expiry; reopening cannot extend its lifetime.
    pub(crate) async fn resume(&self, token: &str) -> Result<LoginSession> {
        let user = self.authenticate(token).await?;
        let source = user.clone();
        let token = random_token()?;
        let token_hash = digest(&token);
        let max_sessions = self.0.options.max_sessions;
        let summary = self.0.database.transaction(move |tx| {
            source.validate_on(tx)?;
            let expires_at: String = tx.query_row("SELECT expires_at FROM sessions WHERE token_hash=?1", [&source.token_hash], |row| row.get(0)).map_err(io_error)?;
            let now = timestamp();
            tx.execute("DELETE FROM sessions WHERE expires_at<=?1", [&now]).map_err(io_error)?;
            let count: usize = tx.query_row("SELECT COUNT(*) FROM sessions", [], |row| row.get(0)).map_err(io_error)?;
            if count >= max_sessions { return Err(SimulatorError::new(ErrorCategory::Capacity, "session capacity reached")); }
            tx.execute("INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES (?1,?2,?3,?4)", params![token_hash,source.id(),expires_at,now]).map_err(io_error)?;
            Ok(SessionSummary {user:source.user,expires_at})
        }).await?;
        Ok(LoginSession { summary, token })
    }

    pub async fn authenticate(&self, token: &str) -> Result<AuthenticatedUser> {
        if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(authentication());
        }
        let token_hash = digest(token);
        let key = token_hash.clone();
        let user = self.0.database.call(move |c| c.query_row(
            "SELECT u.id,u.username,u.created_at FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?1 AND s.expires_at>?2",
            params![key,timestamp()], |r| Ok(UserSummary{id:r.get(0)?,username:r.get(1)?,created_at:r.get(2)?}),
        ).optional().map_err(io_error)).await?.ok_or_else(authentication)?;
        Ok(AuthenticatedUser { user, token_hash })
    }

    pub(crate) async fn validate(&self, user: &AuthenticatedUser) -> Result<()> {
        let key = user.token_hash.clone();
        let user_id = user.user.id.clone();
        self.0.database.call(move |c| {
            let valid: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM sessions WHERE token_hash=?1 AND user_id=?2 AND expires_at>?3)", params![key,user_id,timestamp()], |r| r.get(0)).map_err(io_error)?;
            if valid { Ok(()) } else { Err(authentication()) }
        }).await
    }

    pub async fn session(&self, user: &AuthenticatedUser) -> Result<SessionSummary> {
        let user = user.clone();
        self.0
            .database
            .call(move |c| {
                user.validate_on(c)?;
                let expires_at = c
                    .query_row(
                        "SELECT expires_at FROM sessions WHERE token_hash=?1",
                        params![user.token_hash],
                        |r| r.get(0),
                    )
                    .map_err(io_error)?;
                Ok(SessionSummary {
                    user: user.user,
                    expires_at,
                })
            })
            .await
    }

    pub async fn logout(&self, user: &AuthenticatedUser) -> Result<()> {
        let key = user.token_hash.clone();
        self.0
            .database
            .transaction(move |tx| {
                tx.execute("DELETE FROM sessions WHERE token_hash=?1", [key])
                    .map_err(io_error)?;
                Ok(())
            })
            .await?;
        self.invalidate();
        Ok(())
    }

    pub async fn change_password(
        &self,
        user: &AuthenticatedUser,
        current: &str,
        next: &str,
    ) -> Result<()> {
        self.validate(user).await?;
        if current.len() > 1024 {
            return Err(authentication());
        }
        validate_password(next)?;
        let id = user.id().to_owned();
        let expected = self
            .0
            .database
            .call(move |c| {
                c.query_row("SELECT password_hash FROM users WHERE id=?1", [id], |r| {
                    r.get::<_, String>(0)
                })
                .map_err(io_error)
            })
            .await?;
        let verify_hash = expected.clone();
        let current = current.to_owned();
        if !self
            .hashing(move || Ok(verify_password(&current, &verify_hash)))
            .await?
        {
            return Err(authentication());
        }
        let next = next.to_owned();
        let hash = self.hashing(move || hash_password(&next)).await?;
        let id = user.id().to_owned();
        let token_hash = user.token_hash.clone();
        self.0.database.transaction(move |tx| {
            let changed = tx.execute("UPDATE users SET password_hash=?1,updated_at=?2 WHERE id=?3 AND password_hash=?4 AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=?5 AND expires_at>?2)", params![hash,timestamp(),id,expected,token_hash]).map_err(io_error)?;
            if changed != 1 { return Err(authentication()); }
            tx.execute("DELETE FROM sessions WHERE user_id=?1", [id]).map_err(io_error)?;
            Ok(())
        }).await?;
        self.invalidate();
        Ok(())
    }

    pub async fn reset_local_password(&self, username: &str, password: &str) -> Result<()> {
        let (_, key) = normalize_username(username)?;
        validate_password(password)?;
        let password = password.to_owned();
        let hash = self.hashing(move || hash_password(&password)).await?;
        self.0
            .database
            .transaction(move |tx| {
                let id: Option<String> = tx
                    .query_row("SELECT id FROM users WHERE username_key=?1", [key], |r| {
                        r.get(0)
                    })
                    .optional()
                    .map_err(io_error)?;
                let id = id.ok_or_else(|| {
                    SimulatorError::new(ErrorCategory::NotFound, "account not found")
                })?;
                tx.execute(
                    "UPDATE users SET password_hash=?1,updated_at=?2 WHERE id=?3",
                    params![hash, timestamp(), id],
                )
                .map_err(io_error)?;
                tx.execute("DELETE FROM sessions WHERE user_id=?1", [id])
                    .map_err(io_error)?;
                Ok(())
            })
            .await?;
        self.invalidate();
        Ok(())
    }

    fn invalidate(&self) {
        self.0
            .invalidations
            .send_modify(|generation| *generation = generation.wrapping_add(1));
    }

    async fn hashing<T: Send + 'static>(
        &self,
        work: impl FnOnce() -> Result<T> + Send + 'static,
    ) -> Result<T> {
        let permit = self.0.hashing.clone().try_acquire_owned().map_err(|_| {
            SimulatorError::new(
                ErrorCategory::Capacity,
                "password processing capacity reached; retry later",
            )
        })?;
        tokio::task::spawn_blocking(move || {
            let _permit = permit;
            work()
        })
        .await
        .map_err(io_error)?
    }
}

fn normalize_username(value: &str) -> Result<(String, String)> {
    let value = value.trim();
    if value.is_empty()
        || value.len() > 64
        || !value
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | '.'))
    {
        return Err(invalid(
            "username requires 1..64 bytes of letters, numbers, dot, underscore or hyphen",
            "username",
        ));
    }
    Ok((value.to_owned(), value.to_ascii_lowercase()))
}
fn validate_password(value: &str) -> Result<()> {
    if !(8..=1024).contains(&value.len()) {
        return Err(invalid("password requires 8..1024 UTF-8 bytes", "password"));
    }
    Ok(())
}
fn hasher() -> Argon2<'static> {
    Argon2::new(
        Algorithm::Argon2id,
        Version::V0x13,
        Params::new(19_456, 2, 1, None).expect("constant argon2 parameters"),
    )
}
fn hash_password(value: &str) -> Result<String> {
    let mut salt = [0; 16];
    getrandom::fill(&mut salt).map_err(|_| io_error("password salt generation failed"))?;
    let salt = SaltString::encode_b64(&salt).map_err(io_error)?;
    hasher()
        .hash_password(value.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|_| io_error("password processing failed"))
}
fn verify_password(value: &str, expected: &str) -> bool {
    PasswordHash::new(expected)
        .is_ok_and(|hash| hasher().verify_password(value.as_bytes(), &hash).is_ok())
}
fn random_token() -> Result<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).map_err(|_| io_error("session generation failed"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}
fn digest(value: &str) -> String {
    format!("{:x}", Sha256::digest(value.as_bytes()))
}
fn authentication() -> SimulatorError {
    SimulatorError::new(
        ErrorCategory::Authentication,
        "invalid credentials or expired session",
    )
    .with_code("account.authentication")
}

#[cfg(test)]
mod tests {
    use super::*;
    fn directory() -> std::path::PathBuf {
        std::env::temp_dir().join(format!("jt808-accounts-{}", identity()))
    }

    #[tokio::test]
    async fn registration_normalizes_names_hashes_with_unique_salts_and_limits_work() {
        let root = directory();
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        let accounts = AccountService::new(db.clone(), Default::default())
            .await
            .unwrap();
        let alice = accounts.register(" Alice ", "test-password").await.unwrap();
        accounts.register("Bob", "test-password").await.unwrap();
        assert_eq!(alice.username, "Alice");
        assert_eq!(
            accounts
                .register("alice", "another-password")
                .await
                .unwrap_err()
                .category,
            ErrorCategory::Conflict
        );
        assert!(accounts.register("../bad", "test-password").await.is_err());
        assert!(accounts.register("short", "bad").await.is_err());
        let hashes = db
            .call(|c| {
                c.prepare("SELECT password_hash FROM users ORDER BY username_key")
                    .map_err(io_error)?
                    .query_map([], |r| r.get::<_, String>(0))
                    .map_err(io_error)?
                    .collect::<std::result::Result<Vec<_>, _>>()
                    .map_err(io_error)
            })
            .await
            .unwrap();
        assert_ne!(hashes[0], hashes[1]);
        assert!(
            hashes
                .iter()
                .all(|hash| hash.starts_with("$argon2id$v=19$m=19456,t=2,p=1$")
                    && !hash.contains("test-password"))
        );
        assert_eq!(
            accounts
                .login("ALICE", "test-password")
                .await
                .unwrap()
                .summary
                .user
                .id,
            alice.id
        );
        assert_eq!(
            accounts
                .login("unknown", "wrong-password")
                .await
                .unwrap_err()
                .category,
            ErrorCategory::Authentication
        );
        let unknown = accounts
            .login("unknown", "wrong-password")
            .await
            .unwrap_err();
        let incorrect = accounts.login("Alice", "wrong-password").await.unwrap_err();
        assert_eq!(unknown, incorrect);
        assert_eq!(unknown.code.as_deref(), Some("account.authentication"));
        assert!(unknown.message_params.is_empty());
        let permits = accounts.0.hashing.acquire_many(2).await.unwrap();
        assert_eq!(
            accounts
                .login("Alice", "test-password")
                .await
                .unwrap_err()
                .category,
            ErrorCategory::Capacity
        );
        drop(permits);
        let closed = AccountService::new(
            db.clone(),
            AccountOptions {
                registration_open: false,
                ..Default::default()
            },
        )
        .await
        .unwrap();
        assert!(closed.register("Carol", "test-password").await.is_err());
        assert!(closed.login("Alice", "test-password").await.is_ok());
        db.shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn sessions_survive_reopen_and_logout_password_change_revoke_only_intended_sessions() {
        let root = directory();
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        let accounts = AccountService::new(db.clone(), Default::default())
            .await
            .unwrap();
        accounts.register("alice", "old-password").await.unwrap();
        accounts.register("bob", "bob-password").await.unwrap();
        let first = accounts.login("alice", "old-password").await.unwrap();
        let second = accounts.login("alice", "old-password").await.unwrap();
        let bob = accounts.login("bob", "bob-password").await.unwrap();
        assert_ne!(first.token, second.token);
        assert!(!format!("{first:?}").contains(&first.token));
        let tokens = db
            .call(|c| {
                c.prepare("SELECT token_hash FROM sessions")
                    .map_err(io_error)?
                    .query_map([], |r| r.get::<_, String>(0))
                    .map_err(io_error)?
                    .collect::<std::result::Result<Vec<_>, _>>()
                    .map_err(io_error)
            })
            .await
            .unwrap();
        assert!(!tokens.contains(&first.token));
        db.shutdown().await.unwrap();
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        let accounts = AccountService::new(db.clone(), Default::default())
            .await
            .unwrap();
        let user = accounts.authenticate(&first.token).await.unwrap();
        let owner = user.id().to_owned();
        db.transaction(move |tx| {
            tx.execute("INSERT INTO projects VALUES ('active-project',?1,'A','',1,0,'now','now')",[&owner]).map_err(io_error)?;
            tx.execute("INSERT INTO project_revisions VALUES (?1,'active-project',1,'{}','now')",[&owner]).map_err(io_error)?;
            tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,health_json,frozen_json,created_at,updated_at) VALUES ('active-run',?1,'active-project',1,'run-request','running','{}','{}','now','now')",[owner]).map_err(io_error)?;
            Ok(())
        }).await.unwrap();
        let mut invalidation = accounts.invalidations();
        accounts.logout(&user).await.unwrap();
        assert!(invalidation.has_changed().unwrap());
        invalidation.borrow_and_update();
        assert!(accounts.authenticate(&first.token).await.is_err());
        let user = accounts.authenticate(&second.token).await.unwrap();
        assert!(
            accounts
                .change_password(&user, "incorrect", "new-password")
                .await
                .is_err()
        );
        accounts
            .change_password(&user, "old-password", "new-password")
            .await
            .unwrap();
        assert!(accounts.validate(&user).await.is_err());
        assert!(accounts.authenticate(&second.token).await.is_err());
        assert!(accounts.authenticate(&bob.token).await.is_ok());
        assert!(accounts.login("alice", "old-password").await.is_err());
        let new = accounts.login("alice", "new-password").await.unwrap();
        let token_hash = digest(&new.token);
        db.transaction(move |tx| {
            tx.execute(
                "UPDATE sessions SET expires_at='2000-01-01T00:00:00Z' WHERE token_hash=?1",
                [token_hash],
            )
            .map_err(io_error)?;
            Ok(())
        })
        .await
        .unwrap();
        assert!(accounts.authenticate(&new.token).await.is_err());
        assert_eq!(
            db.call(|c| c
                .query_row(
                    "SELECT lifecycle FROM runs WHERE id='active-run'",
                    [],
                    |r| r.get::<_, String>(0)
                )
                .map_err(io_error))
                .await
                .unwrap(),
            "running"
        );
        accounts
            .reset_local_password("alice", "reset-password")
            .await
            .unwrap();
        assert!(accounts.login("alice", "new-password").await.is_err());
        assert!(accounts.login("alice", "reset-password").await.is_ok());
        assert!(accounts.authenticate(&bob.token).await.is_ok());
        assert_eq!(
            db.call(|c| c
                .query_row(
                    "SELECT lifecycle FROM runs WHERE id='active-run'",
                    [],
                    |r| r.get::<_, String>(0)
                )
                .map_err(io_error))
                .await
                .unwrap(),
            "running"
        );
        db.shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn remembered_sessions_expire_absolutely_and_resume_as_independent_revocable_sessions() {
        let root = directory();
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        let accounts = AccountService::new(db.clone(), Default::default())
            .await
            .unwrap();
        accounts.register("alice", "test-password").await.unwrap();
        let normal = accounts.login("alice", "test-password").await.unwrap();
        let remembered = accounts
            .login_with_remember("alice", "test-password", true)
            .await
            .unwrap();
        let remaining = |expiry: &str| {
            chrono::DateTime::parse_from_rfc3339(expiry)
                .unwrap()
                .signed_duration_since(chrono::Utc::now())
                .num_seconds()
        };
        assert!((28_790..=28_800).contains(&remaining(&normal.summary.expires_at)));
        assert!((2_591_990..=2_592_000).contains(&remaining(&remembered.summary.expires_at)));
        let window = accounts.resume(&remembered.token).await.unwrap();
        assert_ne!(window.token, remembered.token);
        assert_eq!(window.summary.expires_at, remembered.summary.expires_at);
        accounts
            .logout(&accounts.authenticate(&window.token).await.unwrap())
            .await
            .unwrap();
        assert!(accounts.authenticate(&window.token).await.is_err());
        let next = accounts.resume(&remembered.token).await.unwrap();
        assert_eq!(next.summary.expires_at, remembered.summary.expires_at);
        accounts
            .change_password(
                &accounts.authenticate(&next.token).await.unwrap(),
                "test-password",
                "new-password",
            )
            .await
            .unwrap();
        assert!(accounts.resume(&remembered.token).await.is_err());
        assert!(accounts.authenticate(&next.token).await.is_err());
        assert!(accounts.authenticate(&normal.token).await.is_err());

        let expiring = accounts
            .login_with_remember("alice", "new-password", true)
            .await
            .unwrap();
        let token_hash = digest(&expiring.token);
        db.transaction(move |tx| {
            tx.execute(
                "UPDATE sessions SET expires_at='2000-01-01T00:00:00Z' WHERE token_hash=?1",
                [token_hash],
            )
            .map_err(io_error)?;
            Ok(())
        })
        .await
        .unwrap();
        assert!(accounts.resume(&expiring.token).await.is_err());
        let revoked = accounts
            .login_with_remember("alice", "new-password", true)
            .await
            .unwrap();
        accounts
            .logout(&accounts.authenticate(&revoked.token).await.unwrap())
            .await
            .unwrap();
        assert!(accounts.resume(&revoked.token).await.is_err());
        db.shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "manual release-mode password hash calibration"]
    fn benchmark_argon2() {
        let start = std::time::Instant::now();
        for _ in 0..5 {
            assert!(verify_password(
                "calibration-password",
                &hash_password("calibration-password").unwrap()
            ));
        }
        println!(
            "Argon2id m=19456 KiB, t=2, p=1: {:.2} ms/hash-or-verify (10 operations)",
            start.elapsed().as_secs_f64() * 1000.0 / 10.0
        );
    }
}
