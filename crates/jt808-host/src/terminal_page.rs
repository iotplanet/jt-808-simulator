use crate::storage::invalid;
use jt808_client::{TerminalSnapshot, TerminalState};
use jt808_protocol::Result;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct TerminalQuery {
    pub offset: u32,
    pub limit: u32,
    pub search: String,
    pub state_matches: Vec<String>,
    pub selected_id: Option<String>,
    pub reveal_selected: bool,
}
impl Default for TerminalQuery {
    fn default() -> Self {
        Self {
            offset: 0,
            limit: 20,
            search: String::new(),
            state_matches: Vec::new(),
            selected_id: None,
            reveal_selected: false,
        }
    }
}
impl TerminalQuery {
    pub(crate) fn validate(&self) -> Result<()> {
        if self.limit == 0
            || self.limit > 100
            || self.search.len() > 256
            || self.state_matches.len() > 32
            || self.state_matches.iter().any(|state| state.len() > 32)
            || self.selected_id.as_ref().is_some_and(|id| id.len() > 256)
        {
            return Err(invalid(
                "terminal query exceeds page or filter limits",
                "query",
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalSummary {
    pub total: usize,
    pub online: usize,
    pub reconnecting: usize,
    pub failed: usize,
    pub other: usize,
}
impl TerminalSummary {
    pub(crate) fn add(&mut self, terminal: &TerminalSnapshot) {
        self.add_state(terminal.state);
    }
    pub(crate) fn add_state(&mut self, state: TerminalState) {
        self.total += 1;
        match state {
            TerminalState::Online => self.online += 1,
            TerminalState::WaitingReconnect => self.reconnecting += 1,
            TerminalState::Failed => self.failed += 1,
            _ => self.other += 1,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalPage {
    pub entries: Vec<TerminalSnapshot>,
    pub selected: Option<TerminalSnapshot>,
    pub total: usize,
    pub created: usize,
    pub prepared: u64,
    pub offset: u32,
    pub limit: u32,
    pub summary: TerminalSummary,
}

pub(crate) fn terminal_page(
    terminals: impl IntoIterator<Item = TerminalSnapshot>,
    prepared: u64,
    query: &TerminalQuery,
) -> TerminalPage {
    let search = query.search.to_lowercase();
    let mut summary = TerminalSummary::default();
    let matches: Vec<_> = terminals
        .into_iter()
        .filter(|terminal| {
            summary.add(terminal);
            if search.is_empty() {
                return true;
            }
            let state = serde_json::to_value(terminal.state).expect("terminal state");
            let state = state.as_str().unwrap_or_default();
            query.state_matches.iter().any(|item| item == state)
                || format!(
                    "{} {} {} {state}",
                    terminal.id, terminal.phone_number, terminal.version
                )
                .to_lowercase()
                .contains(&search)
        })
        .collect();
    let selected_index = query
        .selected_id
        .as_ref()
        .and_then(|id| matches.iter().position(|terminal| &terminal.id == id));
    let limit = query.limit as usize;
    let offset = if query.reveal_selected && selected_index.is_some() {
        selected_index.unwrap() / limit * limit
    } else {
        (query.offset as usize).min(matches.len().saturating_sub(1) / limit * limit)
    };
    TerminalPage {
        entries: matches.iter().skip(offset).take(limit).cloned().collect(),
        selected: matches.get(selected_index.unwrap_or(0)).cloned(),
        total: matches.len(),
        created: summary.total,
        prepared,
        offset: offset as u32,
        limit: query.limit,
        summary,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn terminals() -> Vec<TerminalSnapshot> {
        (0..10_000).map(|index| serde_json::from_value(serde_json::json!({
            "id":format!("main:{index:020}"), "phoneNumber":format!("{index:020}"),
            "version":"2019", "generation":"1", "state":(["online","waitingReconnect","failed","authenticating"][index%4]),
            "reconnectAttempts":0,"reassemblyGroups":0,"pendingRequests":0,"authenticationCached":false,"error":null
        })).unwrap()).collect()
    }
    #[test]
    fn ten_thousand_terminals_return_only_the_page_and_selected_terminal() {
        let query = TerminalQuery {
            offset: 20,
            selected_id: Some("main:00000000000000009001".into()),
            ..Default::default()
        };
        let page = terminal_page(terminals(), 10_000, &query);
        assert_eq!(
            (page.total, page.created, page.entries.len(), page.offset),
            (10_000, 10_000, 20, 20)
        );
        assert_eq!(
            (
                page.summary.online,
                page.summary.reconnecting,
                page.summary.failed,
                page.summary.other
            ),
            (2500, 2500, 2500, 2500)
        );
        assert_eq!(
            page.entries[0].phone_number.as_str(),
            "00000000000000000020"
        );
        assert_eq!(page.selected.unwrap().id, "main:00000000000000009001");
        let page = terminal_page(
            terminals(),
            10_000,
            &TerminalQuery {
                reveal_selected: true,
                ..query
            },
        );
        assert_eq!(page.offset, 9000);
        assert!(page.entries.iter().any(|entry| Some(entry.id.as_str())
            == page.selected.as_ref().map(|entry| entry.id.as_str())));
        assert!(serde_json::to_vec(&page).unwrap().len() < 16 * 1024);
    }
    #[test]
    fn filtering_clamps_stale_pages_and_preserves_unfiltered_connection_totals() {
        let page = terminal_page(
            terminals(),
            10_000,
            &TerminalQuery {
                offset: u32::MAX,
                search: "已上线".into(),
                state_matches: vec!["online".into()],
                ..Default::default()
            },
        );
        assert_eq!(
            (page.total, page.created, page.offset, page.entries.len()),
            (2500, 10_000, 2480, 20)
        );
        assert!(
            page.entries
                .iter()
                .all(|entry| entry.state == TerminalState::Online)
        );
        let empty = terminal_page(
            terminals(),
            10_000,
            &TerminalQuery {
                search: "missing-terminal".into(),
                ..Default::default()
            },
        );
        assert_eq!((empty.total, empty.offset), (0, 0));
        assert!(empty.selected.is_none());
        assert_eq!(empty.summary.total, 10_000);
        for limit in [0, 101, u32::MAX] {
            assert!(
                TerminalQuery {
                    limit,
                    ..Default::default()
                }
                .validate()
                .is_err()
            );
        }
    }
}
