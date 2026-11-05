#!/usr/bin/env python3
"""Isolated upgrade/claim/backup/restore/rollback drill; never uses a live path."""
import argparse
import hashlib
import json
from pathlib import Path
import sqlite3
import subprocess
import tempfile
from datetime import datetime, timezone


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--binary", type=Path, required=True)
    args = parser.parse_args()
    binary = args.binary.resolve(strict=True)
    repo = Path(__file__).resolve().parent.parent
    root = Path(tempfile.mkdtemp(prefix="jt808-maintenance-drill-"))
    workspace = root / "upgraded"
    fixture = repo / "crates/jt808-host/tests/fixtures/legacy-workspace"
    sources = {}
    for path in fixture.rglob("*.json"):
        relative = path.relative_to(fixture)
        target = workspace / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(path.read_bytes())
        sources[str(relative)] = hashlib.sha256(path.read_bytes()).hexdigest()
    profile = json.loads((workspace / "resources/profiles/mixed.json").read_text())
    scene = json.loads((workspace / "resources/profiles/scenarios/exact.json").read_text())
    frozen = {g["name"]: scene for g in profile["groups"]}
    now = datetime.now(timezone.utc).isoformat()
    for run_id, state in [("drill-completed", "cancelled"), ("drill-active", "running")]:
        report = json.loads((repo / "examples/reports/cancelled-format-example.json").read_text())
        report.update(runId=run_id, effectiveConfig=profile, scenarios=frozen)
        task = {
            "formatVersion": 1,
            "summary": {"id": run_id, "requestId": f"request-{run_id}", "kind": "batch", "state": state,
                        "createdAt": now, "updatedAt": now, "target": "tcp://127.0.0.1:3927",
                        "terminalCount": 3, "snapshot": {"metrics": {"total": {"traffic": {}}}}, "historyGap": False},
            "input": {"requestId": f"request-{run_id}", "kind": "batch", "profile": profile, "mode": "continuous", "resourceBase": "profiles"},
            "frozenScenarios": frozen, "report": report if state != "running" else None, "lastSavedAt": now,
        }
        target = workspace / "tasks" / f"{run_id}.json"
        target.parent.mkdir(exist_ok=True)
        target.write_text(json.dumps(task, ensure_ascii=False, indent=2))
        sources[str(target.relative_to(workspace))] = hashlib.sha256(target.read_bytes()).hexdigest()
    password = root / "fixture-password"
    password.write_text("isolated-fixture-password\n")
    password.chmod(0o600)

    def run(data, *command):
        result = subprocess.run([str(binary), "--data-dir", str(data), *map(str, command)], capture_output=True, text=True)
        if result.returncode:
            raise RuntimeError(f"{command[0]} failed: {result.stderr}")
        return json.loads(result.stdout)

    run(workspace, "create-user", "--username", "fixture-user", "--password-file", password)
    claim = run(workspace, "claim-legacy", "--username", "fixture-user", "--password-file", password)
    assert claim == run(workspace, "claim-legacy", "--username", "fixture-user", "--password-file", password)
    assert (claim["migration"]["projects"], claim["migration"]["runs"]) == (3, 2)
    bundle = root / "backup"
    manifest = run(workspace, "backup", "--output", bundle)
    restored = root / "restored"
    run(restored, "restore", "--backup", bundle)
    with sqlite3.connect(f"file:{restored / 'workspace.sqlite3'}?mode=ro", uri=True) as connection:
        assert connection.execute("SELECT count(*) FROM projects").fetchone()[0] == 3
        assert connection.execute("SELECT count(*) FROM runs").fetchone()[0] == 2
        assert connection.execute("SELECT count(*) FROM projects WHERE auto_run!=0").fetchone()[0] == 0
        assert connection.execute("SELECT count(*) FROM project_intents WHERE desired_state!='stopped'").fetchone()[0] == 0
        assert connection.execute("SELECT count(*) FROM runs WHERE lifecycle!='finished' OR endpoints_released!=1").fetchone()[0] == 0
        assert connection.execute("SELECT outcome FROM runs WHERE id='drill-active'").fetchone()[0] == "interrupted"
        assert connection.execute("SELECT count(*) FROM sessions").fetchone()[0] == 0
    original_backup = next((workspace / ".backups").glob("upgrade-json-*"))
    rollback = root / "json-rollback"
    run(rollback, "restore", "--backup", original_backup)
    assert not (rollback / "workspace.sqlite3").exists()
    for relative, expected in sources.items():
        assert hashlib.sha256((workspace / relative).read_bytes()).hexdigest() == expected
        assert hashlib.sha256((rollback / relative).read_bytes()).hexdigest() == expected
    result = {"status": "passed", "startedAt": now, "endedAt": datetime.now(timezone.utc).isoformat(),
              "root": str(root), "sourceChecksums": sources, "projects": 3, "runs": 2,
              "snapshotAt": manifest["snapshotAt"], "rollback": "exact JSON source bytes",
              "scope": "synthetic migration fixtures only; no sockets, real crash matrix or soak was executed"}
    (root / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
    password.unlink()
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
