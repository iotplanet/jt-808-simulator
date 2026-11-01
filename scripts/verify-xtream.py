#!/usr/bin/env python3
"""Read the already-running reference service; never starts or changes Java."""
import concurrent.futures
import copy
import json
import pathlib
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "artifacts/xtream"
OUT.mkdir(parents=True, exist_ok=True)
config = {"formatVersion": 1, "enabled": True, "baseUrl": "http://127.0.0.1:8888", "timeoutMs": 5000, "concurrency": 4, "comparison": {"enabled": False}}
(OUT / "reference.json").write_text(json.dumps(config, indent=2) + "\n")
fixtures = json.loads((ROOT / "examples/fixtures/message-matrix.json").read_text())["fixtures"]
cases = [(f["name"], f["input"]["message"]) for f in fixtures if f["input"]["operation"] == "encode" and f["name"].endswith("-encode")]
for name, original in list(cases):
    if original["body"]["type"] not in ("position", "positionReply", "batchLocation"):
        continue
    if original["header"]["version"] == "2011" and original["body"]["type"] == "batchLocation":
        continue
    message = copy.deepcopy(original)
    data = message["body"]["data"]
    records = data["records"] if message["body"]["type"] == "batchLocation" else [data["position"] if message["body"]["type"] == "positionReply" else data]
    for record in records:
        record["extras"] = []
    cases.append((name.replace("-encode", "-plain-encode"), message))


def run(case):
    name, message = case
    path = OUT / f"{name}-input.json"
    path.write_text(json.dumps({"formatVersion": 1, "message": message}, indent=2) + "\n")
    report = OUT / f"{name}-report.json"
    command = [str(ROOT / "target/debug/jt808"), "--reference-config", str(OUT / "reference.json"), "compare", "--reference", "xtream", "--input", str(path), "--output", str(report)]
    result = subprocess.run(command, cwd=ROOT, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, timeout=40)
    if not report.exists():
        return {"case": name, "exitCode": result.returncode, "error": result.stderr}
    value = json.loads(report.read_text())
    return {"case": name, "exitCode": result.returncode, "status": value.get("status"), "localError": value.get("localError"), "paths": [{"path": p["path"], "status": p["status"], "error": p.get("error"), "limitations": p.get("limitations"), "differences": (p.get("fieldComparison") or {}).get("differences"), "byteDifferences": (p.get("byteComparison") or {}).get("differences")} for p in value.get("paths", [])]}


with concurrent.futures.ThreadPoolExecutor(max_workers=3) as executor:
    results = list(executor.map(run, cases))
(OUT / "summary.json").write_text(json.dumps(results, indent=2) + "\n")
for item in results:
    print(json.dumps({"case": item["case"], "status": item.get("status"), "paths": [(p["path"], p["status"]) for p in item.get("paths", [])], "error": item.get("error")}))
