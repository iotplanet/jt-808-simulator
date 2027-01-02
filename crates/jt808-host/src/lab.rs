//! Account-scoped, offline message documents. A missing format denotes a folder.
use crate::{
    projects::not_found,
    storage::{identity, invalid, io_error, timestamp},
};
use jt808_protocol::{ErrorCategory, HexBytes, ProtocolVersion, Result, SimulatorError};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[path = "lab_inspect.rs"]
mod inspector;
pub(crate) use inspector::{check, diagnose, inspect};
#[path = "lab_bits.rs"]
mod bits;
pub(crate) use bits::preview;
pub const SOURCE_LIMIT: usize = 1024 * 1024;
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Hex,
    Json,
}
impl Format {
    fn key(&self) -> &'static str {
        match self {
            Self::Hex => "hex",
            Self::Json => "json",
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Source {
    pub format: Format,
    pub version: ProtocolVersion,
    pub text: String,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    Children,
    Search,
    Favorites,
    Recent,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Library {
    List {
        scope: Scope,
        parent: Option<String>,
        query: Option<String>,
        version: Option<ProtocolVersion>,
        offset: u32,
        limit: u32,
    },
    Visit {
        id: String,
    },
    Get {
        id: String,
    },
    Create {
        name: String,
        parent: Option<String>,
        source: Option<Source>,
    },
    Save {
        id: String,
        revision: u64,
        source: Source,
    },
    Rename {
        id: String,
        revision: u64,
        name: String,
    },
    Delete {
        id: String,
        revision: u64,
    },
    Move {
        id: String,
        revision: u64,
        parent: Option<String>,
        before: Option<String>,
    },
    Copy {
        id: String,
        name: String,
        parent: Option<String>,
    },
    Favorite {
        id: String,
        favorite: bool,
    },
}
fn capacity() -> SimulatorError {
    SimulatorError::new(ErrorCategory::Capacity, "protocol lab limit exceeded")
}
fn conflict() -> SimulatorError {
    SimulatorError::new(ErrorCategory::Conflict, "document changed").at("revision")
}
fn name(value: &str) -> Result<&str> {
    let n = value.trim();
    if n.is_empty() || n.len() > 256 || n.chars().any(char::is_control) {
        return Err(invalid("invalid name", "name"));
    }
    Ok(n)
}
impl Source {
    fn validate(&self) -> Result<()> {
        if self.text.len() > SOURCE_LIMIT {
            Err(capacity())
        } else {
            Ok(())
        }
    }
    // Only an unambiguous header contributes to the search index. Never reject a draft.
    fn message_id(&self) -> Option<u16> {
        match self.format {
            Format::Json => {
                #[derive(Deserialize)]
                struct Head {
                    #[serde(rename = "messageId")]
                    message_id: u16,
                }
                #[derive(Deserialize)]
                struct Doc {
                    header: Head,
                }
                serde_json::from_str::<Doc>(&self.text)
                    .ok()
                    .map(|d| d.header.message_id)
            }
            Format::Hex => {
                let bytes = self.text.parse::<HexBytes>().ok()?;
                if bytes.as_bytes().iter().filter(|&&b| b == 126).count() > 512 {
                    return None;
                }
                let mut frames = jt808_protocol::decode_datagram(
                    bytes.as_bytes(),
                    jt808_protocol::DecodeOptions {
                        version: Some(self.version),
                        ..Default::default()
                    },
                )
                .ok()?
                .into_iter();
                let first = frames.next()?.ok()?.header.header.message_id;
                frames
                    .all(|f| f.is_ok_and(|x| x.header.header.message_id == first))
                    .then_some(first)
            }
        }
    }
}
const COLS: &str =
    "n.id,n.parent,n.name,n.revision,n.format,n.edition,n.message_id,n.favorite,n.updated_at";
fn summary(r: &rusqlite::Row) -> rusqlite::Result<Value> {
    Ok(
        json!({"id":r.get::<_,String>(0)?,"parent":r.get::<_,Option<String>>(1)?,"name":r.get::<_,String>(2)?,"revision":r.get::<_,u64>(3)?,"format":r.get::<_,Option<String>>(4)?,"version":r.get::<_,Option<String>>(5)?,"messageId":r.get::<_,Option<u16>>(6)?,"favorite":r.get::<_,bool>(7)?,"updatedAt":r.get::<_,String>(8)?}),
    )
}
fn node(c: &Connection, u: &str, id: &str) -> Result<Value> {
    c.query_row(
        &format!("SELECT {COLS} FROM lab_nodes n WHERE user_id=? AND id=?"),
        [u, id],
        summary,
    )
    .optional()
    .map_err(io_error)?
    .ok_or_else(not_found)
}
fn expect_revision(c: &Connection, u: &str, id: &str, revision: u64) -> Result<Value> {
    let n = node(c, u, id)?;
    if n["revision"] != revision {
        return Err(conflict());
    }
    Ok(n)
}
// Check the destination chain and the whole moved subtree, not just its root.
fn destination(
    c: &Connection,
    u: &str,
    parent: &Option<String>,
    moving: Option<&str>,
    folder: bool,
) -> Result<()> {
    let mut cursor = parent.clone();
    let mut depth = 0;
    while let Some(ref id) = cursor {
        if Some(id.as_str()) == moving {
            return Err(invalid("folder cycle", "parent"));
        }
        let n = node(c, u, id)?;
        if !n["format"].is_null() {
            return Err(not_found());
        }
        depth += 1;
        if depth > 16 {
            return Err(capacity().at("parent"));
        }
        cursor = n["parent"].as_str().map(String::from);
    }
    if folder {
        let height: i32 = if let Some(id) = moving {
            c.query_row("WITH RECURSIVE tree(id,h) AS (VALUES (?2,1) UNION ALL SELECT n.id,t.h+1 FROM lab_nodes n JOIN tree t ON n.parent=t.id WHERE user_id=?1 AND format IS NULL) SELECT max(h) FROM tree",[u,id],|r|r.get(0)).map_err(io_error)?
        } else {
            1
        };
        if depth + height > 16 {
            return Err(capacity().at("parent"));
        }
    }
    Ok(())
}
fn append_node(
    c: &Connection,
    u: &str,
    parent: Option<String>,
    label: String,
    source: Option<Source>,
    mid: Option<u16>,
) -> Result<Value> {
    destination(c, u, &parent, None, source.is_none())?;
    let id = identity();
    c.execute("INSERT INTO lab_nodes(user_id,id,parent,name,position,format,edition,message_id,updated_at)
 VALUES(?1,?2,?3,?4,(SELECT coalesce(max(position),-1)+1 FROM lab_nodes WHERE user_id=?1 AND parent IS ?3),?5,?6,?7,?8)",params![u,id,parent,name(&label)?,source.as_ref().map(|s|s.format.key()),source.as_ref().map(|s|s.version.to_string()),mid,timestamp()]).map_err(io_error)?;
    if let Some(s) = source {
        c.execute(
            "INSERT INTO lab_sources VALUES(?,?,?)",
            params![u, id, s.text],
        )
        .map_err(io_error)?;
    }
    node(c, u, &id)
}
fn record_visit(c: &Connection, u: &str, id: &str) -> Result<()> {
    c.execute(
        "INSERT OR REPLACE INTO lab_recent(user_id,id) VALUES(?,?)",
        [u, id],
    )
    .map_err(io_error)?;
    c.execute("DELETE FROM lab_recent WHERE user_id=?1 AND visit IN(SELECT visit FROM lab_recent WHERE user_id=?1 ORDER BY visit DESC LIMIT -1 OFFSET 20)",[u]).map_err(io_error)?;
    Ok(())
}
impl Library {
    pub(crate) async fn run(self, db: &crate::WorkspaceDatabase, owner: String) -> Result<Value> {
        let mid = match &self {
            Self::Create {
                source: Some(s), ..
            }
            | Self::Save { source: s, .. } => {
                s.validate()?;
                // Parsing a large sample must not occupy an async worker or the SQLite writer.
                let source = s.clone();
                tokio::task::spawn_blocking(move || source.message_id())
                    .await
                    .map_err(|_| capacity())?
            }
            _ => None,
        };
        db.transaction(move |tx| self.execute(tx, &owner, mid))
            .await
    }
    fn execute(self, c: &Connection, u: &str, mid: Option<u16>) -> Result<Value> {
        match self {
            Self::List {
                scope,
                parent,
                query,
                version,
                offset,
                limit,
            } => {
                let q = query.unwrap_or_default();
                if q.len() > 256 || !(1..=100).contains(&limit) {
                    return Err(capacity().at("query"));
                }
                if let Some(id) = &parent {
                    node(c, u, id)?;
                }
                let (condition, order) = match scope {
                    Scope::Children => ("n.parent IS ?2", "n.position,n.id"),
                    Scope::Search => ("n.format IS NOT NULL", "n.name,n.id"),
                    Scope::Favorites => ("n.favorite=1", "n.name,n.id"),
                    Scope::Recent => ("r.visit IS NOT NULL", "r.visit DESC"),
                };
                let filter = format!(
                    "FROM lab_nodes n LEFT JOIN lab_recent r ON r.user_id=n.user_id AND r.id=n.id WHERE n.user_id=?1 AND {condition} AND (?3 IS NULL OR n.edition=?3) AND (instr(lower(n.name),lower(?4))>0 OR n.message_id=?5)"
                );
                let ver = version.map(|v| v.to_string());
                let number =
                    u16::from_str_radix(q.trim_start_matches("0x").trim_start_matches("0X"), 16)
                        .ok();
                let total: u64 = c
                    .query_row(
                        &format!("SELECT count(*) {filter}"),
                        params![u, parent, ver, q, number],
                        |r| r.get(0),
                    )
                    .map_err(io_error)?;
                let mut stmt = c
                    .prepare(&format!(
                        "SELECT {COLS} {filter} ORDER BY {order} LIMIT ?6 OFFSET ?7"
                    ))
                    .map_err(io_error)?;
                let entries = stmt
                    .query_map(params![u, parent, ver, q, number, limit, offset], summary)
                    .map_err(io_error)?
                    .collect::<rusqlite::Result<Vec<_>>>()
                    .map_err(io_error)?;
                Ok(json!({"entries":entries,"total":total}))
            }
            Self::Visit { id } => {
                if node(c, u, &id)?["format"].is_null() {
                    return Err(not_found());
                }
                record_visit(c, u, &id)?;
                Ok(Value::Null)
            }
            Self::Get { id } => {
                let mut n = node(c, u, &id)?;
                let source: String = c
                    .query_row(
                        "SELECT source FROM lab_sources WHERE user_id=? AND id=?",
                        [u, &id],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(io_error)?
                    .ok_or_else(not_found)?;
                record_visit(c, u, &id)?;
                n["text"] = source.into();
                Ok(n)
            }
            Self::Create {
                name,
                parent,
                source,
            } => append_node(c, u, parent, name, source, mid),
            Self::Copy { id, name, parent } => {
                let original = node(c, u, &id)?;
                let src = c
                    .query_row(
                        "SELECT source FROM lab_sources WHERE user_id=? AND id=?",
                        [u, &id],
                        |r| r.get::<_, String>(0),
                    )
                    .optional()
                    .map_err(io_error)?
                    .ok_or_else(not_found)?;
                let source = Source {
                    format: serde_json::from_value(original["format"].clone()).map_err(io_error)?,
                    version: serde_json::from_value(original["version"].clone())
                        .map_err(io_error)?,
                    text: src,
                };
                append_node(
                    c,
                    u,
                    parent,
                    name,
                    Some(source),
                    original["messageId"].as_u64().map(|v| v as u16),
                )
            }
            Self::Save {
                id,
                revision,
                source,
            } => {
                let n = expect_revision(c, u, &id, revision)?;
                if n["format"] != source.format.key() {
                    return Err(invalid("source format changed", "format"));
                }
                c.execute(
                    "UPDATE lab_sources SET source=? WHERE user_id=? AND id=?",
                    params![source.text, u, id],
                )
                .map_err(io_error)?;
                c.execute("UPDATE lab_nodes SET revision=revision+1,edition=?,message_id=?,updated_at=? WHERE user_id=? AND id=?",params![source.version.to_string(),mid,timestamp(),u,id]).map_err(io_error)?;
                node(c, u, &id)
            }
            Self::Rename {
                id,
                revision,
                name: label,
            } => {
                expect_revision(c, u, &id, revision)?;
                c.execute("UPDATE lab_nodes SET name=?,revision=revision+1,updated_at=? WHERE user_id=? AND id=?",params![name(&label)?,timestamp(),u,id]).map_err(io_error)?;
                node(c, u, &id)
            }
            Self::Delete { id, revision } => {
                expect_revision(c, u, &id, revision)?;
                if c.query_row(
                    "SELECT EXISTS(SELECT 1 FROM lab_nodes WHERE user_id=? AND parent=?)",
                    [u, &id],
                    |r| r.get::<_, bool>(0),
                )
                .map_err(io_error)?
                {
                    return Err(invalid("folder not empty", "parent"));
                }
                c.execute("DELETE FROM lab_nodes WHERE user_id=? AND id=?", [u, &id])
                    .map_err(io_error)?;
                Ok(Value::Null)
            }
            Self::Favorite { id, favorite } => {
                let updated = c.execute(
                    "UPDATE lab_nodes SET favorite=? WHERE user_id=? AND id=? AND format IS NOT NULL",
                    params![favorite,u,id]
                ).map_err(io_error)?;
                if updated == 0 {
                    return Err(not_found());
                }
                node(c, u, &id)
            }
            Self::Move {
                id,
                revision,
                parent,
                before,
            } => {
                let n = expect_revision(c, u, &id, revision)?;
                destination(c, u, &parent, Some(&id), n["format"].is_null())?;
                let pos: i64 = if let Some(target) = before {
                    if target == id {
                        return Err(invalid("same item", "before"));
                    }
                    c.query_row(
                        "SELECT position FROM lab_nodes WHERE user_id=? AND parent IS ? AND id=?",
                        params![u, parent, target],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(io_error)?
                    .ok_or_else(not_found)?
                } else {
                    c.query_row("SELECT coalesce(max(position),-1)+1 FROM lab_nodes WHERE user_id=? AND parent IS ?",params![u,parent],|r|r.get(0)).map_err(io_error)?
                };
                c.execute("UPDATE lab_nodes SET position=position+1 WHERE user_id=? AND parent IS ? AND position>=?",params![u,parent,pos]).map_err(io_error)?;
                c.execute("UPDATE lab_nodes SET parent=?,position=?,revision=revision+1,updated_at=? WHERE user_id=? AND id=?",params![parent,pos,timestamp(),u,id]).map_err(io_error)?;
                node(c, u, &id)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{NativeProjectHost, ProjectHost};
    #[tokio::test]
    async fn library_roundtrip_ownership_tree_and_pagination() {
        let root = std::env::temp_dir().join(identity());
        let host = ProjectHost::open(&root, Default::default()).await.unwrap();
        let native = NativeProjectHost::new(host.clone());
        for u in ["alice", "bob"] {
            host.accounts().register(u, "test-password").await.unwrap();
        }
        let a = native
            .login("main", "alice", "test-password")
            .await
            .unwrap();
        let b = native.login("other", "bob", "test-password").await.unwrap();
        macro_rules! op {
            ($window:expr, $session:expr, $input:expr) => {{
                let call = json!({"operation":"labLibrary","input":$input});
                native.call($window, &$session.generation, serde_json::from_value(call).unwrap()).await
            }};
            ($input:expr) => {op!("main", a, $input).unwrap()};
        }
        let folder = op!(json!({"action":"create","name":"folder"}))["id"].clone();
        let mut parent = folder.clone();
        for i in 2..=16 {
            parent =
                op!(json!({"action":"create","name":i.to_string(),"parent":parent}))["id"].clone();
        }
        let target = op!(json!({"action":"create","name":"other"}))["id"].clone();
        for input in [
            json!({"action":"move","id":folder,"parent":target,"revision":1}),
            json!({"action":"move","id":folder,"parent":parent,"revision":1}),
            json!({"action":"delete","id":folder,"revision":1}),
        ] {
            assert!(op!("main", a, input).is_err());
        }
        let moved = op!(json!({"action":"move","id":target,"before":folder,"revision":1}));
        assert_eq!(moved["revision"], 2);
        let page = op!(json!({"action":"list","scope":"children","offset":0,"limit":1}));
        assert_eq!(page["total"], 2);
        assert_eq!(page["entries"][0]["id"], target);
        let source = json!({"text":"  7E 1\n","version":"2013","format":"hex"});
        let id = op!(json!({"action":"create","source":source,"name":"draft"}))["id"].clone();
        let get = json!({"action":"get","id":id});
        assert_eq!(op!(get)["text"], source["text"]);
        assert_eq!(
            op!("other", b, get).unwrap_err().category,
            ErrorCategory::NotFound
        );
        assert!(
            op!(
                "other",
                b,
                json!({"action":"create","name":"bad","parent":folder})
            )
            .is_err()
        );
        let save = json!({"action":"save","id":id,"revision":1,"source":source});
        op!(save);
        assert_eq!(
            op!("main", a, save).unwrap_err().category,
            ErrorCategory::Conflict
        );
        assert!(op!("main", a, json!({"action":"delete","id":id,"revision":1})).is_err());
        let raw = r#" { "phone":"001", "x":18446744073709551615, "x": "#;
        let j = op!(
            json!({"action":"create","source":{"text":raw,"format":"json","version":"2019"},"name":"json"})
        );
        assert!(j["messageId"].is_null());
        for i in 0..21 {
            let n = op!(json!({"action":"copy","id":j["id"],"name":i.to_string(),"parent":folder}));
            assert_eq!(op!(json!({"action":"get","id":n["id"]}))["text"], raw);
        }
        op!(get);
        op!(json!({"action":"visit","id":id}));
        assert_eq!(
            op!("other", b, json!({"action":"visit","id":id}))
                .unwrap_err()
                .category,
            ErrorCategory::NotFound
        );
        let recent = json!({"action":"list","scope":"recent","offset":0,"limit":50});
        let items = op!(recent);
        assert_eq!(items["total"], 20);
        assert_eq!(items["entries"][0]["id"], id);
        assert!(!items.to_string().contains("text"));
        op!(json!({"action":"favorite","id":id,"favorite":true}));
        let favorites = json!({"action":"list","scope":"favorites","offset":0,"limit":50});
        assert_eq!(op!(favorites)["total"], 1);
        op!(json!({"action":"delete","id":id,"revision":2}));
        assert_eq!(op!(favorites)["total"], 0);
        assert_eq!(op!(recent)["total"], 19);
        op!(
            json!({"action":"create","name":"ack","source":{"version":"2013","format":"hex","text":"7E80010005000000000001002A0029020000847E"}})
        );
        for q in ["ack", "0x8001"] {
            assert_eq!(
                op!(
                    json!({"action":"list","scope":"search","query":q,"version":"2013","limit":1,"offset":0})
                )["total"],
                1
            );
        }
        host.shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }
}
