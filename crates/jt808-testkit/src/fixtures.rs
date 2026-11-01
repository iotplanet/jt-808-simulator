use crate::{
    CodecEncoded, CodecMessage, Fixture, FixtureExpected, FixtureInput, ObservedValue,
    decode_frames, encode,
};
use jt808_protocol::{
    DecodeOptions, ErrorCategory, FormatVersion, HexBytes, Result, SimulatorError, decode_datagram,
    read_document,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{collections::BTreeSet, path::Path};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FixtureCorpus {
    pub format_version: FormatVersion,
    pub fixtures: Vec<Fixture>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum VerificationStatus {
    Passed,
    Failed,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FixtureDifference {
    pub path: String,
    pub expected: ObservedValue,
    pub actual: ObservedValue,
}
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FixtureObservation {
    pub wire: Option<HexBytes>,
    pub fields: Option<Value>,
    pub error: Option<SimulatorError>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FixtureResult {
    pub format_version: FormatVersion,
    pub fixture: Fixture,
    pub status: VerificationStatus,
    pub actual: FixtureObservation,
    pub differences: Vec<FixtureDifference>,
}

/// Files may contain a single fixture or a versioned corpus. Directory traversal is sorted.
pub fn load_fixtures(path: impl AsRef<Path>) -> Result<Vec<Fixture>> {
    let mut fixtures = Vec::new();
    load(path.as_ref(), &mut fixtures, 0)?;
    let mut names = BTreeSet::new();
    for fixture in &fixtures {
        if fixture.name.trim().is_empty()
            || fixture.source.description.trim().is_empty()
            || fixture.source.verification.trim().is_empty()
            || fixture.source.references.is_empty()
        {
            return Err(configuration(
                "fixtures need a name and traceable source",
                &fixture.name,
            ));
        }
        if !names.insert(&fixture.name) {
            return Err(configuration("duplicate fixture name", &fixture.name));
        }
    }
    Ok(fixtures)
}
fn load(path: &Path, fixtures: &mut Vec<Fixture>, depth: usize) -> Result<()> {
    if depth > 16 {
        return Err(configuration(
            "fixture directory nesting exceeds 16",
            path.display().to_string(),
        ));
    }
    let metadata = std::fs::symlink_metadata(path).map_err(|error| io(error, path))?;
    if metadata.file_type().is_symlink() {
        return Err(configuration(
            "fixture paths cannot be symbolic links",
            path.display().to_string(),
        ));
    }
    if metadata.is_dir() {
        let mut entries = std::fs::read_dir(path)
            .map_err(|error| io(error, path))?
            .map(|entry| entry.map(|entry| entry.path()))
            .collect::<std::io::Result<Vec<_>>>()
            .map_err(|error| io(error, path))?;
        entries.sort();
        for entry in entries {
            if entry.is_dir()
                || entry
                    .extension()
                    .is_some_and(|extension| extension == "json")
            {
                load(&entry, fixtures, depth + 1)?;
            }
        }
    } else {
        if metadata.len() > 16 * 1024 * 1024 {
            return Err(configuration(
                "fixture file exceeds 16 MiB",
                path.display().to_string(),
            ));
        }
        let text = std::fs::read_to_string(path).map_err(|error| io(error, path))?;
        let value: Value = read_document(&text)?;
        if value.get("fixtures").is_some() {
            fixtures.extend(read_document::<FixtureCorpus>(&text)?.fixtures);
        } else {
            fixtures.push(read_document::<Fixture>(&text)?);
        }
        if fixtures.len() > 10_000 {
            return Err(configuration(
                "corpus exceeds 10000 fixtures",
                path.display().to_string(),
            ));
        }
    }
    Ok(())
}
pub fn observe_fixture(fixture: &Fixture) -> FixtureObservation {
    let execute = || -> Result<FixtureObservation> {
        let frames = match &fixture.input {
            FixtureInput::Encode { message } => {
                let message: CodecMessage = serde_json::from_value(message.clone())
                    .map_err(|error| configuration(error.to_string(), "input.message"))?;
                if message.header.version != Some(fixture.version) {
                    return Err(SimulatorError::new(
                        ErrorCategory::VersionConflict,
                        "fixture version conflicts with header context",
                    ));
                }
                encode(&message)?.frames
            }
            FixtureInput::Decode { hex } => decode_datagram(
                hex.as_bytes(),
                DecodeOptions {
                    version: Some(fixture.version),
                    ..Default::default()
                },
            )?
            .into_iter()
            .map(|frame| frame.map(|frame| frame.wire))
            .collect::<Result<Vec<_>>>()?,
        };
        let wire = CodecEncoded {
            frames: frames.clone(),
        }
        .wire();
        let fields = if matches!(fixture.expected, FixtureExpected::Fields { .. })
            || matches!(fixture.input, FixtureInput::Decode { .. })
        {
            Some(json!(decode_frames(&frames, fixture.version)?))
        } else {
            None
        };
        Ok(FixtureObservation {
            wire: Some(wire),
            fields,
            error: None,
        })
    };
    execute().unwrap_or_else(|error| FixtureObservation {
        error: Some(error),
        ..Default::default()
    })
}
pub fn verify_fixture(fixture: &Fixture) -> FixtureResult {
    verify_observation(fixture, observe_fixture(fixture))
}
pub fn verify_observation(fixture: &Fixture, actual: FixtureObservation) -> FixtureResult {
    let mut differences = Vec::new();
    match &fixture.expected {
        FixtureExpected::Error { category } => {
            let observed = actual.error.as_ref().map(|error| error.category);
            if observed != Some(*category) {
                differences.push(FixtureDifference {
                    path: "/error/category".into(),
                    expected: ObservedValue::Present(json!(category)),
                    actual: observed.map(|category| json!(category)).into(),
                });
            }
        }
        _ if actual.error.is_some() => differences.push(FixtureDifference {
            path: "/error".into(),
            expected: ObservedValue::Missing,
            actual: ObservedValue::Present(json!(actual.error)),
        }),
        FixtureExpected::Wire { hex } => {
            if actual.wire.as_ref() != Some(hex) {
                differences.push(FixtureDifference {
                    path: "/wire".into(),
                    expected: ObservedValue::Present(json!(hex)),
                    actual: actual.wire.as_ref().map(|value| json!(value)).into(),
                });
            }
        }
        FixtureExpected::Fields { fields } => {
            subset(fields, actual.fields.as_ref(), "", &mut differences)
        }
    }
    FixtureResult {
        format_version: FormatVersion,
        fixture: fixture.clone(),
        status: if differences.is_empty() {
            VerificationStatus::Passed
        } else {
            VerificationStatus::Failed
        },
        actual,
        differences,
    }
}
fn subset(
    expected: &Value,
    actual: Option<&Value>,
    path: &str,
    differences: &mut Vec<FixtureDifference>,
) {
    match (expected, actual) {
        (Value::Object(expected), Some(Value::Object(actual))) => {
            for (key, value) in expected {
                let escaped = key.replace('~', "~0").replace('/', "~1");
                subset(
                    value,
                    actual.get(key),
                    &format!("{path}/{escaped}"),
                    differences,
                );
            }
        }
        (Value::Array(expected), Some(Value::Array(actual))) if expected.len() == actual.len() => {
            for (index, value) in expected.iter().enumerate() {
                subset(
                    value,
                    actual.get(index),
                    &format!("{path}/{index}"),
                    differences,
                );
            }
        }
        (_, Some(actual)) if expected == actual => {}
        _ => differences.push(FixtureDifference {
            path: path.into(),
            expected: ObservedValue::Present(expected.clone()),
            actual: actual.cloned().into(),
        }),
    }
}
fn configuration(message: impl Into<String>, path: impl Into<String>) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, message).at(path)
}
fn io(error: std::io::Error, path: &Path) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Io, error.to_string()).at(path.display().to_string())
}
