#!/usr/bin/env python3
"""Summarize recorded wall-clock evidence; never auto-accept OpenSpec 72h work."""
import argparse
import csv
from datetime import datetime
import json
from pathlib import Path


def read_json(path):
    return json.loads(path.read_text()) if path.exists() else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    args = parser.parse_args()
    root = args.directory.resolve(strict=True)
    environment = read_json(root / 'environment.json') or {}
    state = read_json(root / 'state.json')
    result = read_json(root / 'result.json')
    count = 0
    first_at = last_at = None
    last_elapsed = None
    largest_gap = 0
    unexpected_gaps = []
    processes = {}
    segments = {}
    peak_disk = 0
    samples_path = root / 'samples.jsonl'
    # CSV is streamed. No report bodies or all samples are loaded into memory.
    with (root / 'resource-curves.csv').open('w', newline='') as output:
        writer = csv.writer(output)
        writer.writerow(['utc','elapsedSeconds','process','pid','cpuPercentOfOneCore','rssBytes','workspaceBytes','runId','successfulOperations','failedOperations','skipped','droppedObservations'])
        if samples_path.exists():
            with samples_path.open() as samples:
                for line in samples:
                    if not line.endswith('\n'):
                        break  # A live writer may not have finished its last line.
                    sample = json.loads(line)
                    count += 1
                    elapsed = sample['elapsedSeconds']
                    if first_at is None:
                        first_at = sample['at']
                    last_at = sample['at']
                    if last_elapsed is not None:
                        gap = elapsed - last_elapsed
                        largest_gap = max(largest_gap, gap)
                        if gap > 120:
                            unexpected_gaps.append(dict(at=sample['at'],seconds=gap))
                    last_elapsed = elapsed
                    run = sample['run']
                    segment = segments.setdefault(run['id'],dict(firstAt=sample['at'],lastAt=sample['at'],lastTraffic={},health=run['health'],regressions=[]))
                    for key, value in sample['traffic'].items():
                        previous = segment['lastTraffic'].get(key)
                        if isinstance(value,int) and previous is not None and value < previous:
                            segment['regressions'].append(dict(at=sample['at'],field=key,before=previous,after=value))
                    segment.update(lastAt=sample['at'],lastTraffic=sample['traffic'],health=run['health'])
                    peak_disk = max(peak_disk,sample['disk']['totalBytes'])
                    for name, process in sample['processes'].items():
                        if 'rssBytes' not in process:
                            continue
                        key = f'{name}:{process["pid"]}'
                        summary = processes.setdefault(key,dict(name=name,pid=process['pid'],samples=0,firstElapsed=elapsed,lastElapsed=elapsed,firstCpu=process['cpuSeconds'],lastCpu=process['cpuSeconds'],firstRssBytes=process['rssBytes'],lastRssBytes=process['rssBytes'],peakRssBytes=0,peakSampleCpuPercent=0))
                        summary.update(samples=summary['samples']+1,lastElapsed=elapsed,lastCpu=process['cpuSeconds'],lastRssBytes=process['rssBytes'],peakRssBytes=max(summary['peakRssBytes'],process['rssBytes']),peakSampleCpuPercent=max(summary['peakSampleCpuPercent'],process.get('cpuPercentOneCore') or 0))
                        writer.writerow([sample['at'],elapsed,name,process['pid'],process.get('cpuPercentOneCore'),process['rssBytes'],sample['disk']['totalBytes'],run['id'],sample['traffic'].get('successfulOperations'),sample['traffic'].get('failedOperations'),sample['traffic'].get('skipped'),run['health']['droppedObservations']])
    for summary in processes.values():
        elapsed = summary['lastElapsed'] - summary['firstElapsed']
        summary['meanCpuPercentOneCore'] = (summary['lastCpu']-summary['firstCpu'])/elapsed*100 if elapsed else None
        summary['rssChangeBytes'] = summary['lastRssBytes'] - summary['firstRssBytes']
    events = []
    if (root / 'events.jsonl').exists():
        for line in (root / 'events.jsonl').read_text().splitlines():
            event = json.loads(line)
            if event['kind'] != 'created':
                events.append(event)
    runtime = (result or state or {}).get('actualElapsedSeconds',0)
    eligible = bool(result and result['status']=='completed-awaiting-review' and runtime>=72*3600 and not unexpected_gaps)
    review = dict(generatedAt=datetime.now().astimezone().isoformat(),directory=str(root),state=state,result=result,
                  actualElapsedSeconds=runtime,completedAtLeast72HoursAndAwaitingReview=eligible,
                  reviewRequired=True,notAutomaticAcceptance=True,sampleCount=count,firstSampleAt=first_at,
                  lastSampleAt=last_at,largestSamplingGapSeconds=largest_gap,unexpectedSamplingGaps=unexpected_gaps,
                  processes=processes,peakWorkspaceBytes=peak_disk,configuredRetention=environment.get('retention'),
                  segments=segments,faultEvents=events,
                  checklist=['Read CPU/RSS/disk curves, especially after rotation and each restart',
                             'Compare storage budget, actual retained files, database size and metric compaction',
                             'Review cumulative counts, failed operations, skipped ticks and explicit observation gaps',
                             'Inspect anomaly evidence and report files; expected injected faults are still real failures',
                             'Check linked recovery segment, original request identity and no one-shot replay',
                             'Verify no host/supervisor outage or machine sleep is hidden by wall-clock calendar time'])
    (root / 'review.json').write_text(json.dumps(review,ensure_ascii=False,indent=2)+'\n')
    print(json.dumps(dict(directory=str(root),samples=count,actualElapsedSeconds=runtime,
                         completedAtLeast72HoursAndAwaitingReview=eligible,reviewRequired=True,
                         largestSamplingGapSeconds=largest_gap,processSummaries=processes,
                         outputs=['review.json','resource-curves.csv']),ensure_ascii=False,indent=2))


if __name__=='__main__':
    main()
