use crate::{GroupConfig, NumberRange, Profile, ServerAddress, ServerOverrides, Transport};
use jt808_protocol::{
    ErrorCategory, FormatVersion, PhoneNumber, ProtocolVersion, Result, SimulatorError,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub fn parse_group(input: &str) -> Result<GroupConfig> {
    let mut values = BTreeMap::new();
    for field in input.split(',') {
        let (key, value) = field
            .split_once('=')
            .ok_or_else(|| invalid("group fields require key=value", "group"))?;
        let (key, value) = (key.trim(), value.trim());
        if !matches!(
            key,
            "name" | "version" | "range" | "count" | "scenario" | "transport" | "host" | "port"
        ) {
            return Err(invalid(format!("unknown group field {key}"), "group"));
        }
        if value.is_empty() || values.insert(key, value).is_some() {
            return Err(invalid("empty or duplicate group field", "group"));
        }
    }
    let required = |key| {
        values
            .get(key)
            .copied()
            .ok_or_else(|| invalid(format!("missing group field {key}"), "group"))
    };
    let (start, end) = required("range")?
        .split_once('-')
        .ok_or_else(|| invalid("range requires start-end inclusive", "group.range"))?;
    let count = required("count")?;
    if !count.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(invalid("count must be a positive integer", "group.count"));
    }
    let count = count
        .parse::<u32>()
        .map_err(|_| invalid("count exceeds u32 capacity", "group.count"))?;
    if count == 0 {
        return Err(invalid("count must be positive", "group.count"));
    }
    let transport = values
        .get("transport")
        .map(|value| match *value {
            "tcp" => Ok(Transport::Tcp),
            "udp" => Ok(Transport::Udp),
            _ => Err(invalid("transport must be tcp or udp", "group.transport")),
        })
        .transpose()?;
    let port = values
        .get("port")
        .map(|value| {
            value
                .parse::<u16>()
                .ok()
                .filter(|port| *port > 0)
                .ok_or_else(|| invalid("port must be in 1..65535", "group.port"))
        })
        .transpose()?;
    let host = values.get("host").map(|value| (*value).into());
    let server =
        (transport.is_some() || port.is_some() || host.is_some()).then_some(ServerOverrides {
            transport,
            host,
            port,
        });
    Ok(GroupConfig {
        name: values.get("name").map(|value| (*value).into()),
        version: required("version")?.parse()?,
        range: NumberRange {
            start: PhoneNumber::new(start)?,
            end: PhoneNumber::new(end)?,
        },
        count,
        scenario: values.get("scenario").map(|value| (*value).into()),
        server,
    })
}
#[derive(Debug, Clone, Copy)]
pub struct PlanLimits {
    pub max_terminals: u64,
}
impl Default for PlanLimits {
    fn default() -> Self {
        Self {
            max_terminals: 100_000,
        }
    }
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AllocatedGroup {
    pub name: String,
    pub version: ProtocolVersion,
    pub range: NumberRange,
    pub count: u32,
    pub allocated: NumberRange,
    pub encoded_first: String,
    pub encoded_last: String,
    pub scenario: String,
    /// Old saved reports may omit this field. Newly generated plans always set it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub server: Option<ServerAddress>,
}
impl AllocatedGroup {
    pub fn phones(&self) -> AllocatedPhones {
        AllocatedPhones {
            next: self
                .allocated
                .start
                .as_str()
                .parse()
                .expect("validated start"),
            remaining: self.count,
            width: self.allocated.start.as_str().len(),
        }
    }
}
pub struct AllocatedPhones {
    next: u128,
    remaining: u32,
    width: usize,
}
impl Iterator for AllocatedPhones {
    type Item = PhoneNumber;
    fn next(&mut self) -> Option<Self::Item> {
        if self.remaining == 0 {
            return None;
        }
        let phone = PhoneNumber::new(format!("{:0width$}", self.next, width = self.width))
            .expect("validated range");
        self.remaining -= 1;
        self.next += 1;
        Some(phone)
    }
    fn size_hint(&self) -> (usize, Option<usize>) {
        (self.remaining as usize, Some(self.remaining as usize))
    }
}
impl ExactSizeIterator for AllocatedPhones {}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunPlan {
    pub format_version: FormatVersion,
    pub total_terminals: u64,
    pub groups: Vec<AllocatedGroup>,
}
pub fn plan_profile(profile: &Profile, limits: PlanLimits) -> Result<RunPlan> {
    plan_profile_with_deadline(profile, limits, crate::DeadlinePolicy::Finite)
}
pub fn plan_profile_with_deadline(
    profile: &Profile,
    limits: PlanLimits,
    policy: crate::DeadlinePolicy,
) -> Result<RunPlan> {
    crate::config::validate_shape_with_deadline(profile, policy)?;
    if profile.groups.is_empty() {
        return Err(invalid("at least one group is required", "groups"));
    }
    let mut total = 0u64;
    let mut groups = Vec::new();
    let mut names = BTreeSet::new();
    let mut intervals = Vec::new();
    for (index, group) in profile.groups.iter().enumerate() {
        let path = format!("groups[{index}]");
        let name = group
            .name
            .clone()
            .unwrap_or_else(|| format!("group-{}", index + 1));
        if name.trim().is_empty() || !names.insert(name.clone()) {
            return Err(invalid(
                "group name must be nonempty and unique",
                format!("{path}.name"),
            ));
        }
        for (value, field) in [(&group.range.start, "start"), (&group.range.end, "end")] {
            value
                .encoded(group.version)
                .map_err(|error| error.at(format!("{path}.range.{field}")))?;
        }
        let start = group
            .range
            .start
            .as_str()
            .parse::<u128>()
            .map_err(|_| invalid("range start exceeds u128", format!("{path}.range.start")))?;
        let end = group
            .range
            .end
            .as_str()
            .parse::<u128>()
            .map_err(|_| invalid("range end exceeds u128", format!("{path}.range.end")))?;
        if start > end {
            return Err(invalid("range start exceeds end", format!("{path}.range")));
        }
        let capacity = end
            .checked_sub(start)
            .and_then(|difference| difference.checked_add(1))
            .ok_or_else(|| invalid("range capacity overflow", format!("{path}.range")))?;
        if group.count == 0 || u128::from(group.count) > capacity {
            return Err(invalid(
                format!(
                    "requested {} terminals but inclusive range capacity is {capacity}",
                    group.count
                ),
                format!("{path}.count"),
            ));
        }
        total = total
            .checked_add(u64::from(group.count))
            .ok_or_else(|| invalid("total terminal count overflow", "groups"))?;
        if total > limits.max_terminals {
            return Err(invalid(
                format!(
                    "planned {total} terminals exceed limit {}",
                    limits.max_terminals
                ),
                "groups",
            ));
        }
        let last = start
            .checked_add(u128::from(group.count) - 1)
            .ok_or_else(|| invalid("allocated range overflow", &path))?;
        let first = group.range.start.clone();
        let last_phone = PhoneNumber::new(format!("{last:0width$}", width = first.as_str().len()))?;
        let scenario = group.scenario.as_ref().unwrap_or(&profile.scenario).clone();
        if scenario.is_empty() {
            return Err(invalid(
                "scenario must not be empty",
                format!("{path}.scenario"),
            ));
        }
        groups.push(AllocatedGroup {
            server: Some(group.server(&profile.server).normalized()?),
            name,
            version: group.version,
            range: group.range.clone(),
            count: group.count,
            encoded_first: first.encoded(group.version)?,
            encoded_last: last_phone.encoded(group.version)?,
            allocated: NumberRange {
                start: first,
                end: last_phone,
            },
            scenario,
        });
        intervals.push((start, last, index));
    }
    intervals.sort_unstable_by_key(|interval| interval.0);
    for pair in intervals.windows(2) {
        let (left, right) = (pair[0], pair[1]);
        if left.1 >= right.0 {
            return Err(invalid(
                format!(
                    "groups '{}' and '{}' allocate the same logical phone {} (including cross-version zero padding)",
                    groups[left.2].name, groups[right.2].name, right.0
                ),
                format!("groups[{}].range", right.2),
            ));
        }
    }
    Ok(RunPlan {
        format_version: FormatVersion,
        total_terminals: total,
        groups,
    })
}
fn invalid(message: impl Into<String>, path: impl Into<String>) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, message).at(path)
}
