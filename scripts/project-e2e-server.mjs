// One readiness URL for the HTTP service; UDP has no TCP health port.
import {spawn} from 'node:child_process';
import {cp,mkdir,writeFile} from 'node:fs/promises';
const root=`.local/project-e2e-${process.pid}`;
await mkdir(root,{recursive:true});
await cp('crates/jt808-host/tests/fixtures/legacy-workspace/resources',`${root}/resources`,{recursive:true});
await writeFile(`${root}/legacy-password`,'legacy-test-password');
const children=[
 spawn('target/debug/examples/mock_platform',['tcp','127.0.0.1:7626','10m'],{stdio:'inherit'}),
 spawn('target/debug/examples/mock_platform',['udp','127.0.0.1:7627','10m'],{stdio:'inherit'}),
 spawn('target/debug/jt808-simulator-web',['--bind','127.0.0.1','--port','1426','--public-origin','http://127.0.0.1:1426','--data-dir',root,'--static-dir','apps/web/dist','--registration-open','--password-file',`${root}/legacy-password`],{stdio:'inherit'}),
];
let closing=false;
function stop(){if(closing)return;closing=true;for(const child of children)child.kill('SIGTERM');}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
for(const child of children){child.on('error',e=>{console.error(e);stop();process.exitCode=1;});child.on('exit',code=>{if(!closing){stop();process.exitCode=code??1;}});}
