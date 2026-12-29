import { copyFileSync, readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const read = file => new TextDecoder('utf8',{fatal:true}).decode(readFileSync(file));
const root = 'dist';
const project = JSON.parse(read(join(root,'project.json')));
assert.doesNotMatch(JSON.stringify(project),/orbitpilot|localpilot/i,'Debug controls in release project');
assert.equal(project.type,'web');
assert.equal(project.file,'index.html');
assert.equal(project.preview,'preview.gif');
const cover = readFileSync(join(root,project.preview));
assert.equal(cover.toString('ascii',0,6),'GIF89a');
assert.equal(cover.readUInt16LE(6),256);
assert.equal(cover.readUInt16LE(8),256);
assert(cover.length < 1000000);
assert.equal(project.visibility,'private');
const { properties, localization } = project.general;
const tokens = Object.values(properties).flatMap(p => [p.text,...(p.options ?? []).map(o => o.label)]);
for (const lang of ['en-us','zh-chs','ja-jp']) {
  for (const key of tokens) {
    assert.match(key,/^user_\w+$/);
    assert(localization[lang][key]?.trim(),lang+' missing '+key);
  }
}
for (const [key,value] of Object.entries({route:'sunrise',language:'auto',quality:'extreme',photo:'cinematic',lens:'35',grade:'film',
  stars:'cinematic',taskbar:'auto',motion:'auto',telemetry:'live'})) {
  const property = properties['orbit'+key];
  assert.equal(property.value,value);
  assert(property.options.some(option => option.value === value));
}
const parts = ['AntDesk-Orbit | Third-party notices'];
for (const name of ['react','react-dom','scheduler']) {
  const dir = join('node_modules',name);
  const {version} = JSON.parse(read(join(dir,'package.json')));
  parts.push(name+' '+version,read(join(dir,'LICENSE')));
}
parts.push('Material UI',read('LICENSE-MUI.txt'),'Assets and astronomy',read('public/credits.txt'),
  'Rajdhani',read('public/OFL-Rajdhani.txt'));
writeFileSync(join(root,'THIRD_PARTY_NOTICES.txt'),parts.join('\n\n').replace(/\r\n/g,'\n'));

const legal = ['LICENSE','NOTICE'];
for (const file of legal) copyFileSync(file,join(root,file));
const allowed = [...legal,project.preview,'assets','project.json','index.html','credits.txt','OFL-Rajdhani.txt','THIRD_PARTY_NOTICES.txt'];
assert.deepEqual(readdirSync(root).sort(),allowed.sort());
const assets = readdirSync(join(root,'assets'));
const code = [read(join(root,project.file))];
for (const file of assets) {
  assert.match(file,/^[\w-]+\.(js|css|jpg|png|woff2)$/);
  const full = join(root,'assets',file);
  assert.ok(statSync(full).isFile() && statSync(full).size>0,file);
  if (/\.(js|css)$/.test(file)) code.push(read(full));
}
const bundle = code.join('\n');
assert.doesNotMatch(bundle,/orbitpilot|localpilot|disabled-pilot/i,'Debug controls in release assets');
for (const file of assets) assert.ok(bundle.includes(file),file);
assert.doesNotMatch(bundle,/[A-Z]:[\\/]+(?:Users|Steam)[\\/]|-----BEGIN .*PRIVATE KEY-----/i);
console.log('Web package verified:',assets.length,'assets and bundled notices.');
