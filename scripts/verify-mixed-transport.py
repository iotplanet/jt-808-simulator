#!/usr/bin/env python3
"""Verify one real CLI run with 50 TCP + 50 UDP terminals for 60 seconds."""
import datetime
import json
import pathlib
import platform
import subprocess
import time

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "artifacts/mixed-transport"


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    peers = []
    client = None
    profile = json.loads((ROOT / "examples/load/mixed-tcp-udp.json").read_text())
    environment = {
        "date": datetime.datetime.now(datetime.timezone.utc).isoformat(),
        "platform": platform.platform(),
        "rustc": subprocess.check_output(["rustc", "--version"], text=True).strip(),
        "scope": "owned Rust peers; interaction/load evidence, not independent codec truth",
    }
    (OUT / "environment.json").write_text(json.dumps(environment, indent=2) + "\n")
    try:
        for transport in ("tcp", "udp"):
            peer = subprocess.Popen(
                [str(ROOT / "target/debug/examples/mock_platform"), transport, "127.0.0.1:0", "63s"],
                cwd=ROOT, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
            )
            peers.append((transport, peer, ""))
            first = peer.stdout.readline()
            port = int(json.loads(first)["listening"].rsplit(":", 1)[1])
            peers[-1] = (transport, peer, first)
            if transport == "tcp":
                profile["server"]["port"] = port
            else:
                for group in profile["groups"]:
                    if group.get("server", {}).get("transport") == "udp":
                        group["server"]["port"] = port
        config = OUT / "profile.json"
        report_path = OUT / "report.json"
        config.write_text(json.dumps(profile, indent=2) + "\n")
        command = [str(ROOT / "target/debug/jt808-simulator"), "load", "--profile", str(config), "--output", str(report_path)]
        started = time.monotonic()
        samples = []
        with (OUT / "stdout.json").open("w") as stdout, (OUT / "stderr.log").open("w") as stderr:
            client = subprocess.Popen(command, cwd=ROOT, stdout=stdout, stderr=stderr)
            while client.poll() is None:
                if time.monotonic() - started > 75:
                    raise TimeoutError("mixed CLI exceeded 75 seconds")
                pids = ",".join(str(p.pid) for p in [client, *(item[1] for item in peers)])
                measured = subprocess.run(["ps", "-o", "pid=,rss=,%cpu=", "-p", pids], capture_output=True, text=True, check=False)
                samples.append({"elapsedSeconds": round(time.monotonic() - started, 3), "psPidRssKiBCpuPercent": measured.stdout.strip()})
                time.sleep(1)
        assert client.returncode == 0, (OUT / "stderr.log").read_text()
        for transport, peer, first in peers:
            stdout, stderr = peer.communicate(timeout=10)
            (OUT / f"{transport}-peer.jsonl").write_text(first + stdout)
            (OUT / f"{transport}-peer-stderr.log").write_text(stderr)
            assert peer.returncode == 0, stderr
        (OUT / "resources.json").write_text(json.dumps({"command": command, "elapsedWallSeconds": round(time.monotonic() - started, 3), "cliPid": client.pid, "peerPids": {t: p.pid for t, p, _ in peers}, "samples": samples}, indent=2) + "\n")
        report = json.loads(report_path.read_text())
        assert report["outcome"] == "passed"
        assert report["elapsedMicros"] >= 60_000_000
        assert report["terminalCounts"]["passed"] == 100
        assert report["terminalCounts"]["authenticated"] == 100
        assert report["metrics"]["failedOperations"] == 0
        assert report["metrics"]["timedOutOperations"] == 0
        assert report["metrics"]["sentPositionPoints"] == report["metrics"]["confirmedPositionPoints"]
        assert set(report["statistics"]["byVersion"]) == {"2011", "2013", "2019"}
        transports = report["statistics"]["byTransport"]
        assert set(transports) == {"tcp", "udp"}
        for metrics in transports.values():
            assert metrics["lifecycle"]["online"] == 50
            assert metrics["lifecycle"]["authentications"] == 50
            assert metrics["total"]["traffic"]["failedOperations"] == 0
            assert metrics["total"]["traffic"]["confirmedPositionPoints"] > 0
        for field in ("sentFrames", "receivedFrames", "successfulOperations", "confirmedPositionPoints"):
            assert sum(value["total"]["traffic"][field] for value in transports.values()) == report["metrics"][field], field
        assert report["observation"]["retainedEvents"] <= profile["limits"]["eventRetention"]
        summary = {"outcome": report["outcome"], "elapsedMicros": report["elapsedMicros"], "terminalCounts": report["terminalCounts"], "metrics": report["metrics"], "byTransport": transports}
        (OUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
        print(json.dumps({key: summary[key] for key in ("outcome", "elapsedMicros", "terminalCounts", "metrics")}), flush=True)
    finally:
        for process in [client, *(peer for _, peer, _ in peers)]:
            if process is not None and process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait(timeout=5)


if __name__ == "__main__":
    main()
