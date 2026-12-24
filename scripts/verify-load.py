#!/usr/bin/env python3
"""Run four independent, owned JT808 peers and CLI workloads; save real evidence."""
import concurrent.futures
import datetime
import json
import pathlib
import platform
import subprocess
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "artifacts" / "load"
OUT.mkdir(parents=True, exist_ok=True)


def run_case(transport, batch):
    name = f"{transport}-{'batch-fragmented' if batch else 'mixed'}"
    source = ROOT / "examples/load" / ("mixed-batch-location.json" if batch else "mixed-register-location.json")
    profile = json.loads(source.read_text())
    profile["server"]["transport"] = transport
    profile["duration"] = "60s"
    profile["rampUp"] = "0s"
    peer = subprocess.Popen(
        [str(ROOT / "target/debug/examples/mock_platform"), transport, "127.0.0.1:0", "63s"],
        cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    client = None
    try:
        first = peer.stdout.readline()
        address = json.loads(first)["listening"]
        profile["server"]["port"] = int(address.rsplit(":", 1)[1])
        config = OUT / f"{name}-profile.json"
        config.write_text(json.dumps(profile, indent=2) + "\n")
        command = [str(ROOT / "target/debug/jt808-simulator"), "load", "--profile", str(config), "--output", str(OUT / f"{name}-report.json")]
        started = time.monotonic()
        stdout_file = (OUT / f"{name}-stdout.json").open("w")
        stderr_file = (OUT / f"{name}-stderr.log").open("w")
        client = subprocess.Popen(command, cwd=ROOT, stdout=stdout_file, stderr=stderr_file, text=True)
        samples = []
        while client.poll() is None:
            measured = subprocess.run(["ps", "-o", "pid=,rss=,%cpu=", "-p", f"{client.pid},{peer.pid}"], capture_output=True, text=True, check=False)
            samples.append({"elapsedSeconds": round(time.monotonic() - started, 3), "psPidRssKiBCpuPercent": measured.stdout.strip()})
            time.sleep(1)
        client.wait(timeout=5)
        stdout_file.close()
        stderr_file.close()
        stderr = (OUT / f"{name}-stderr.log").read_text()
        # Exit the controlled peer naturally so its counters are also retained.
        peer_stdout, peer_stderr = peer.communicate(timeout=10)
        (OUT / f"{name}-peer.jsonl").write_text(first + peer_stdout)
        (OUT / f"{name}-peer-stderr.log").write_text(peer_stderr)
        report = json.loads((OUT / f"{name}-report.json").read_text())
        evidence = {"case": name, "command": command, "startedAt": datetime.datetime.now(datetime.timezone.utc).isoformat(), "exitCode": client.returncode, "peerExitCode": peer.returncode, "elapsedWallSeconds": round(time.monotonic() - started, 3), "resourceSampling": "ps samples both the CLI and its owned Rust peer; RSS in KiB, OS CPU percent", "samples": samples}
        (OUT / f"{name}-resources.json").write_text(json.dumps(evidence, indent=2) + "\n")
        assert client.returncode == 0, (name, stderr)
        assert peer.returncode == 0, (name, peer_stderr)
        assert report["outcome"] == "passed", name
        assert report["elapsedMicros"] >= 60_000_000, name
        assert report["terminalCounts"]["authenticated"] == 100, name
        assert report["metrics"]["failedOperations"] == 0, name
        assert report["metrics"]["confirmedPositionPoints"] == report["metrics"]["sentPositionPoints"], name
        assert report["observation"]["retainedEvents"] <= profile["limits"]["eventRetention"], name
        summary = {"case": name, "outcome": report["outcome"], "elapsedMicros": report["elapsedMicros"], "metrics": report["metrics"], "terminalCounts": report["terminalCounts"], "droppedEvents": report["droppedEvents"]}
        print(json.dumps(summary), flush=True)
        return summary
    finally:
        for process in (client, peer):
            if process is not None and process.poll() is None:
                process.terminate()
                process.wait(timeout=5)


environment = {"date": datetime.datetime.now(datetime.timezone.utc).isoformat(), "platform": platform.platform(), "architecture": platform.machine(), "python": platform.python_version(), "rustc": subprocess.check_output(["rustc", "--version"], text=True).strip(), "cargo": subprocess.check_output(["cargo", "--version"], text=True).strip(), "parallelCases": 4, "terminalsPerCase": 100, "scope": "owned Rust test peers, independent protocol truth remains the fixed fixtures"}
(OUT / "environment.json").write_text(json.dumps(environment, indent=2) + "\n")
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as executor:
    results = list(executor.map(lambda case: run_case(*case), [("tcp", False), ("udp", False), ("tcp", True), ("udp", True)]))
(OUT / "summary.json").write_text(json.dumps(results, indent=2) + "\n")
