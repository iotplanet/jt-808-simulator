use crate::storage::{invalid, io_error};
use jt808_protocol::{Result, read_document};
use jt808_scenario::{Profile, ProfileOverrides, Scenario, resolve_profile};
use std::{collections::BTreeMap, path::Path};

/// Resolve a user-selected local profile using exactly the CLI's file-origin
/// semantics, then transfer frozen contents across the GUI bridge. Web never
/// calls this API or receives permission to read local filesystem paths.
pub fn local_profile_resources(
    path: &Path,
    input: &str,
    max_bytes: usize,
) -> Result<BTreeMap<String, String>> {
    let profile: Profile = read_document(input)?;
    let cwd = std::env::current_dir().map_err(io_error)?;
    let effective = resolve_profile(input, path, &cwd, ProfileOverrides::default())?;
    let mut output = BTreeMap::new();
    let mut bytes = input.len();
    for resource in &effective.scenarios {
        let group = &profile.groups[resource.group_index];
        let name = group.scenario.as_ref().unwrap_or(&profile.scenario);
        if name.starts_with("builtin:") || output.contains_key(name) {
            continue;
        }
        let metadata = std::fs::metadata(&resource.path).map_err(|e| io_error(e).at(name))?;
        if metadata.len() > max_bytes as u64 {
            return Err(invalid("local scenario exceeds import limit", name));
        }
        let content = std::fs::read_to_string(&resource.path).map_err(|e| io_error(e).at(name))?;
        bytes = bytes.saturating_add(content.len());
        if bytes > max_bytes {
            return Err(invalid(
                "profile and scenarios exceed combined import limit",
                name,
            ));
        }
        let _: Scenario = read_document(&content).map_err(|e| e.at(name))?;
        output.insert(name.clone(), content);
    }
    Ok(output)
}
