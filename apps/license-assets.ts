// Vite 按产物收集 JS 依赖。补齐多份许可、NOTICE、CSS 和生成的运行时代码。
import {existsSync, readFileSync, readdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import type {ServerResponse} from 'node:http';

const file = 'THIRD_PARTY_LICENSES.txt';
const inventory = 'vite-licenses.json';
const read = (path:string) => readFileSync(path,'utf8').replaceAll('\r\n','\n').trim();
const supplemental:Record<string,string> = {
  '@uiw/react-codemirror@4.25.12':'uiw-MIT.txt',
  '@uiw/codemirror-extensions-basic-setup@4.25.12':'uiw-MIT.txt',
  '@tauri-apps/plugin-dialog@2.8.4':'tauri-dialog-MIT.txt',
};
type Entry = { name:string; version:string; identifier:string; text?:string };
type Chunk = { moduleIds?: string[]; source?: string | Uint8Array };

function section(kind:string,name:string,version:string,license:string,text:string) {
  return `===== ${kind} | ${name} | ${version} | ${license} =====\n\n${text.trim()}\n\n`;
}

export function licenseAssets(app:'web'|'desktop') {
  const root = fileURLToPath(new URL('../',import.meta.url));
  const version = JSON.parse(read(join(root,'package.json'))).version;
  const project = section('Project','JT808 Simulator',version,'Apache-2.0',read(join(root,'LICENSE')))
    + section('Project','NOTICE','-','NOTICE',read(join(root,'NOTICE')));
  const manifest = read(join(root,'THIRD_PARTY_NOTICES.md'));
  function render(entries:Entry[],chunks:Chunk[]) {
    if (!entries.length) throw Error('Vite 未生成生产依赖清单');
    const dirs = new Map<string,string>();
    const seen = new Set<string>();
    function record(dir:string,extra=false) {
      while (!seen.has(dir) && dirname(dir)!==dir) {
        seen.add(dir);
        const path=join(dir,'package.json');
        if (existsSync(path)) {
          const {name,version,license}=JSON.parse(read(path));
          if (name && version) {
            const key=name+'@'+version;
            if (extra && !dirs.has(key)) entries.push({name,version,identifier:license});
            dirs.set(key,dir);
            break;
          }
        }
        dir=dirname(dir);
      }
    }
    for (const chunk of chunks) for (const id of chunk.moduleIds??[]) {
      if (!id.startsWith('\0') && id.includes('node_modules')) record(dirname(id));
    }
    const require=createRequire(join(root,'apps',app,'package.json'));
    record(dirname(require.resolve('vite/package.json')),true);
    record(dirname(createRequire(require.resolve('@tailwindcss/vite')).resolve('tailwindcss/package.json')),true);
    let result=project;
    for (const {name,version,identifier,text} of entries) {
      const key=name+'@'+version;
      const dir=dirs.get(key);
      const row='| ['+name+'](https://www.npmjs.com/package/'+name+'/v/'+version+') | `'+version+'` | '+identifier+' |';
      if (!dir || !manifest.includes(row) || !['MIT','Apache-2.0','ISC','MIT OR Apache-2.0','Apache-2.0 OR MIT'].includes(identifier))
        throw Error(`${key} 来源或许可未核对 ${identifier}`);
      const files=readdirSync(dir).filter(f=>/^(licen[cs]e|notice|copying|copyright|third.party)([._-]|$)/i.test(f)).sort();
      const texts=files.map(f=>read(join(dir,f)));
      if (name==='vite') texts[0]=texts[0].split('# Licenses of bundled dependencies')[0].trim();
      if (supplemental[key]) texts.push(read(join(root,'scripts/licenses',supplemental[key])));
      const body=texts.join('\n\n');
      if ((!text && !supplemental[key] && !['vite','tailwindcss'].includes(name))
          || texts.some(t=>!t) || body.length<700 || !/permission is hereby granted|apache license|permission to use, copy/i.test(body))
        throw Error(`${key} 缺少许可正文，请核对对应版本的上游文件`);
      result+=section('npm',name,version,identifier,body);
    }
    const rustDir=process.env.JT808_RELEASE_LICENSE_DIR;
    if (rustDir) result+=read(join(rustDir,app+'.txt'))+'\n';
    return result;
  }
  return {
    name:'jt808-license-assets',
    config:()=>({build:{license:{fileName:inventory}}}),
    // 开发服务器没有生产构建图，明确提供源码清单而非伪造目标平台结果。
    configureServer(server:{middlewares:{use:(path:string,fn:(req:unknown,res:ServerResponse)=>void)=>void}}) {
      server.middlewares.use('/'+file,(_req,res)=>{
        res.setHeader('Content-Type','text/plain; charset=utf-8');
        res.end(project+section('Project','THIRD_PARTY_NOTICES.md','-','Development',manifest));
      });
    },
    generateBundle:{
      order:'post' as const,
      handler(this:{emitFile:(asset:{type:'asset';fileName:string;source:string})=>string},_options:unknown,bundle:Record<string,Chunk>){
        const raw=bundle[inventory]?.source;
        if (typeof raw!=='string') throw Error('缺少 Vite 许可清单');
        const source=render(JSON.parse(raw),Object.values(bundle));
        delete bundle[inventory];
        this.emitFile({type:'asset',fileName:file,source});
      },
    },
  };
}
