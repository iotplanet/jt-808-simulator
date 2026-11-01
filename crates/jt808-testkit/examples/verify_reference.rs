use jt808_protocol::FormatVersion;
use jt808_testkit::*;

#[tokio::main]
async fn main() {
    match run().await {
        Ok(pass) => std::process::exit(if pass { 0 } else { 1 }),
        Err(error) => {
            eprintln!("{error}");
            std::process::exit(2);
        }
    }
}
async fn run() -> Result<bool, Box<dyn std::error::Error>> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    if args.len() < 2 {
        return Err(
            "usage: verify_reference fixtures <path> | compare <path> <fixture-name>".into(),
        );
    }
    let fixtures = load_fixtures(&args[1])?;
    match args[0].as_str() {
        "fixtures" => {
            let results: Vec<_> = fixtures.iter().map(verify_fixture).collect();
            let passed = results
                .iter()
                .all(|result| result.status == VerificationStatus::Passed);
            println!(
                "{}",
                serde_json::to_string_pretty(
                    &serde_json::json!({"formatVersion":1,"passed":passed,"total":results.len(),"results":results})
                )?
            );
            Ok(passed)
        }
        "compare" => {
            let name = args.get(2).ok_or("compare requires a fixture name")?;
            let fixture = fixtures
                .iter()
                .find(|fixture| &fixture.name == name)
                .ok_or("fixture not found")?;
            let FixtureInput::Encode { message } = &fixture.input else {
                return Err("choose an encode fixture".into());
            };
            let request = ComparisonRequest {
                format_version: FormatVersion,
                message: serde_json::from_value(message.clone())?,
                fixture: Some(fixture.clone()),
            };
            let reference = FixtureReference::new(&fixtures)?;
            let result = compare(Some(&reference), request, &ComparisonOptions::default()).await?;
            println!("{}", serde_json::to_string_pretty(&result)?);
            Ok(result.status == ComparisonStatus::Equal)
        }
        _ => Err("command must be fixtures or compare".into()),
    }
}
