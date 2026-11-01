#!/usr/bin/env python3
"""Replay Desktop's effective public profile with CLI and the owned local Web service."""
import concurrent.futures
import http.cookiejar
import json
import pathlib
import subprocess
import time
import urllib.request
import uuid

ROOT=pathlib.Path(__file__).resolve().parent.parent
OUT=ROOT/'artifacts/cross-entry'
OUT.mkdir(parents=True,exist_ok=True)
desktop=json.loads((ROOT/'artifacts/reports/desktop-hundred-terminal.json').read_text())
profile=desktop['effectiveConfig']
(OUT/'profile.json').write_text(json.dumps(profile,indent=2)+'\n')

def cli():
    with (OUT/'cli-stdout.json').open('w') as stdout, (OUT/'cli-stderr.txt').open('w') as stderr:
        result=subprocess.run([str(ROOT/'target/debug/jt808'),'load','--profile',str(OUT/'profile.json'),'--output',str(OUT/'cli-report.json')],cwd=ROOT,stdout=stdout,stderr=stderr,timeout=90)
    assert result.returncode==0
    return json.loads((OUT/'cli-report.json').read_text())

def web():
    cookies=http.cookiejar.CookieJar()
    client=urllib.request.build_opener(urllib.request.HTTPCookieProcessor(cookies),urllib.request.ProxyHandler({}))
    def call(path,value=None):
        data=json.dumps(value).encode() if value is not None else None
        request=urllib.request.Request('http://127.0.0.1:3000'+path,data=data,headers={'Origin':'http://192.168.71.4:3000','Content-Type':'application/json'})
        return json.load(client.open(request,timeout=10))
    call('/api/v1/session',{'password':(ROOT/'.local/remote-web-password').read_text().strip()})
    task=call('/api/v1/rpc',{'operation':'start','input':{'requestId':str(uuid.uuid4()),'kind':'batch','profile':profile}})
    deadline=time.monotonic()+90
    while task['state']=='running':
        assert time.monotonic()<deadline
        time.sleep(.5)
        task=call('/api/v1/rpc',{'operation':'task','input':{'taskId':task['id']}})
    report=call('/api/v1/rpc',{'operation':'report','input':{'taskId':task['id']}})
    (OUT/'web-report.json').write_text(json.dumps(report,indent=2)+'\n')
    assert report['outcome']=='passed'
    return report

with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
    futures={'cli':executor.submit(cli),'web':executor.submit(web)}
    reports={'desktop':desktop,**{name:future.result() for name,future in futures.items()}}
summary={}
for name,report in reports.items():
    assert report['formatVersion']==1 and report['effectiveConfig']==profile
    assert report['outcome']=='passed' and len(report['terminals'])==100
    assert report['metrics']['failedOperations']==0 and report['metrics']['timedOutOperations']==0
    summary[name]={'outcome':report['outcome'],'terminals':len(report['terminals']),'executionLocation':report['environment']['executionLocation'],'successfulOperations':report['metrics']['successfulOperations'],'confirmedPositionPoints':report['metrics']['confirmedPositionPoints'],'elapsedMicros':report['elapsedMicros']}
(OUT/'summary.json').write_text(json.dumps(summary,indent=2)+'\n')
print(json.dumps(summary,indent=2))
