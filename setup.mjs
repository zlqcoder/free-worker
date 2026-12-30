import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

if (+process.versions.node.split('.')[0] < 20) throw Error('请安装 Node.js 20 或更高版本');
const source = path.dirname(fileURLToPath(import.meta.url));
const sandbox = process.argv[2] === '--sandbox';
const home = sandbox ? path.resolve(process.argv[3]) : os.homedir();
const remove = process.argv.includes('--uninstall');
const win = process.platform === 'win32';
const root = path.join(home,'.free-worker');
const bin = win ? path.join(root,'bin') : path.join(home,'.local','bin');
const manifest = path.join(root,'installed.json');
const skill = path.join((!sandbox && process.env.CODEX_HOME) || path.join(home,'.codex'),'skills','free-worker','SKILL.md');
const config = path.join(root,'config.json');
const read = name => fs.readFileSync(path.join(source,name),'utf8');
const hash = data => createHash('sha256').update(data).digest('hex');
const files = new Map([
  [path.join(root,'fr.mjs'),read('router/fr.mjs')],
  [path.join(root,'hook-trigger.mjs'),read('router/hook-trigger.mjs')],
  [skill, read('skills/free-worker/SKILL.md')],
  [path.join(bin,win?'fr.cmd':'fr'),win ?
    '@echo off\r\nnode "%~dp0..\\fr.mjs" %*\r\n' :
    '#!/bin/sh\nexec node "$HOME/.free-worker/fr.mjs" "$@"\n']
]);
const old = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest,'utf8')) : {};
function updatePath(action) {
  if (!win || sandbox) return false;
  const ps = [
    "$ErrorActionPreference='Stop'",
    "$b=$env:FW_BIN",
    "$key=[Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('Environment',$true)",
    "$v=[string]$key.GetValue('Path','','DoNotExpandEnvironmentNames')",
    "$parts=$v.Split(';')",
    action==='add' ? "if($parts -contains $b){exit}; $new=($v.TrimEnd(';')+';'+$b).TrimStart(';')" :
    "if($parts -notcontains $b){exit}; $new=($parts | Where-Object {$_ -ne $b}) -join ';'",
    "[Environment]::SetEnvironmentVariable('Path',$new,'User')",
    "Write-Output changed"
  ].join(';');
  return execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',ps],
    {env:{...process.env,FW_BIN:bin},encoding:'utf8'}).includes('changed');
}
if (remove) {
  if (old.addedPath) updatePath('remove');
  for (const file of files.keys()) {
    if (!fs.existsSync(file)) continue;
    if (old.files?.[file] === hash(fs.readFileSync(file))) fs.unlinkSync(file);
    else console.log('保留未托管或已修改文件',file);
  }
  if (old.config && fs.existsSync(config) && hash(fs.readFileSync(config))===old.config) fs.unlinkSync(config);
  if (old.files) fs.unlinkSync(manifest);
  for(const dir of [path.dirname(skill),...(win?[bin]:[]),root]){
    try { if(old.dirs?.includes(dir)) fs.rmdirSync(dir); } catch {}
  }
  console.log('卸载完成。已修改的文件和本地运行记录会保留。');
  process.exit(0);
}
if (path.resolve(source) === root) throw Error('请解压到其他目录');
for (const file of files.keys()) {
  if (fs.existsSync(file) && old.files?.[file] !== hash(fs.readFileSync(file))) {
    throw Error('文件冲突，未覆盖。请先检查 '+file);
  }
}
const dirs = old.dirs || [root,bin,path.dirname(skill)].filter(d=>!fs.existsSync(d));
const next = {dirs,files:{},addedPath:old.addedPath || false,config:old.config};
for(const [file,data] of files) {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,data,{mode:0o755});
  next.files[file]=hash(data);
}
if(!fs.existsSync(config)){
  const data=read('router/config.json');
  fs.writeFileSync(config,data,{mode:0o600});
  next.config=hash(data);
}
function save(){fs.writeFileSync(manifest,JSON.stringify(next,null,2)+'\n');}
save();
if(updatePath('add')) {next.addedPath=true;save();}
console.log('已安装 Free Worker。配置文件',config);
console.log('请重开终端及 Codex，执行 fr status。');
if (!win && !process.env.PATH.split(':').includes(bin)) console.log('请将 ~/.local/bin 加入 PATH，或使用 ~/.local/bin/fr');
if(!sandbox){
  try {execFileSync(process.execPath,[path.join(root,'fr.mjs'),'doctor'],{stdio:'inherit'});}
  catch {console.log('请先安装并配置可用的模型客户端，详见 README.md。');}
}
