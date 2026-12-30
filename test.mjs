import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cwd = path.dirname(fileURLToPath(import.meta.url));
const home = fs.mkdtempSync(path.join(os.tmpdir(),'fw 中文 '));
const dir = path.join(home,'.free-worker');
const config = path.join(dir,'config.json');
const skill = path.join(home,'.codex','skills','free-worker','SKILL.md');
function run(args,input='',ok=true){
  const r=spawnSync(process.execPath,args,{cwd,input,encoding:'utf8',env:{...process.env,FREE_ROUTER_ACTIVE:''}});
  assert.equal(r.status===0,ok,r.stderr);
  return r.stdout;
}
const setup=['setup.mjs','--sandbox',home];
try {
  run(setup);
  assert.ok(fs.existsSync(skill));
  fs.appendFileSync(config,'\n ');
  run(setup);
  assert.ok(fs.readFileSync(config,'utf8').endsWith(' '));
  assert.match(run([path.join(dir,'fr.mjs'),'status']),/ready/);
  const hook=prompt=>JSON.parse(run([path.join(dir,'hook-trigger.mjs'),'--client','codex'],JSON.stringify({prompt})));
  assert.ok(hook('帮我写一个脚本').hookSpecificOutput);
  assert.ok(!hook('不要用fr 帮我写一个脚本').hookSpecificOutput);
  run([...setup,'--uninstall']);
  assert.ok(fs.existsSync(config) && !fs.existsSync(skill) && !fs.existsSync(path.join(dir,'fr.mjs')));
  fs.mkdirSync(path.dirname(skill),{recursive:true});
  fs.writeFileSync(skill,'existing');
  run(setup,'',false);
  assert.equal(fs.readFileSync(skill,'utf8'),'existing');
  console.log('PASS install / reinstall / hook / opt-out / uninstall / conflict');
} finally {
  assert.equal(path.dirname(home),path.resolve(os.tmpdir()));
  fs.rmSync(home,{recursive:true,force:true});
}
