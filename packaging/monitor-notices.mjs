import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const stage=process.argv[2];
const read=file=>new TextDecoder('utf8',{fatal:true}).decode(readFileSync(file));
const deps=JSON.parse(read(join(stage,'Orbit.Monitor.deps.json')));
const folders=Object.keys(JSON.parse(read('monitor/obj/project.assets.json')).packageFolders);
const notices=['Orbit Monitor | Third-party software',
  'Installer built with Inno Setup by Jordan Russell and Martijn Laan. https://jrsoftware.org/',
  'PawnIO 2.2.0 — namazso. All rights reserved. Official installer redistributed unmodified.\nhttps://github.com/namazso/PawnIO.Setup/releases/tag/2.2.0',
  'The following MPL 2.0 libraries are unmodified. Source code is available at the linked revisions.'];
const mpl=['LibreHardwareMonitorLib','DiskInfoToolkit','RAMSPDToolkit-NDD','BlackSharp.Core'];
const sources=[];
const licenses=new Set();
for(const key of Object.keys(deps.libraries)) {
  if(key.startsWith('Orbit.Monitor/') || key.startsWith('runtime.')) continue;
  const [name,version]=key.replace(/^runtimepack\./,'').split('/');
  const id=name.toLowerCase();
  const dir=folders.map(root=>join(root,id,version)).find(p=>existsSync(p));
  assert(dir,key);
  const spec=read(join(dir,id+'.nuspec'));
  if(mpl.includes(name)) {
    assert(spec.includes('MPL-2.0'),key);
    const url=spec.match(/<repository[^>]*url="(https:\/\/github.com\/[^"]+)"/)?.[1];
    const commit=spec.match(/<repository[^>]*commit="([0-9a-f]{40})"/)?.[1];
    assert(url && commit,key);
    sources.push(key+' — '+url+'/tree/'+commit);
  } else if(name==='HidSharp') {
    licenses.add(read(join(dir,'LICENSE.txt')));
  } else if(name==='Mono.Posix.NETStandard') {
    licenses.add('Mono.Posix.NETStandard © Microsoft Corporation\nhttps://github.com/mono/mono/blob/main/LICENSE\n'+read('packaging/licenses/Mono-LICENSE.txt'));
  } else if(name.startsWith('Microsoft.')||name.startsWith('System.')) {
    if(existsSync(join(dir,'LICENSE.TXT'))) licenses.add(read(join(dir,'LICENSE.TXT')));
    if(existsSync(join(dir,'THIRD-PARTY-NOTICES.TXT'))) licenses.add(read(join(dir,'THIRD-PARTY-NOTICES.TXT')));
  } else throw Error('Unreviewed dependency: '+key);
}
assert.equal(sources.length,mpl.length);
for (const file of ['LICENSE','NOTICE']) copyFileSync(file,join(stage,file));
notices.push(...sources,read('packaging/licenses/MPL-2.0.txt'),read('packaging/licenses/LibreHardwareMonitor-notices.txt'),
  'Windows runtime and managed dependency inventory',Object.keys(deps.libraries).filter(k=>!k.startsWith('runtime.')).join('\n'),...licenses);
writeFileSync(join(stage,'THIRD_PARTY_NOTICES.txt'),notices.join('\n\n').replace(/\r\n/g,'\n'));
