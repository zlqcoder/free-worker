import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cwd = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(cwd,'router');
function run(args,input='',ok=true){
  const r=spawnSync(process.execPath,args,{cwd,input,encoding:'utf8',env:{...process.env,FREE_ROUTER_ACTIVE:''}});
  assert.equal(r.status===0,ok,r.stderr);
  return r.stdout;
}
assert.ok(fs.existsSync(path.join(cwd,'SKILL.md')));
assert.match(run([path.join(dir,'fr.mjs'),'status']),/Routes/);
const hook=prompt=>JSON.parse(run([path.join(dir,'hook-trigger.mjs'),'--client','codex'],JSON.stringify({prompt})));
assert.ok(!hook('不要用fr 帮我写一个脚本').hookSpecificOutput);
assert.ok(!hook('生产部署').hookSpecificOutput);
console.log('PASS skill / status / opt-out / high-risk skip');
