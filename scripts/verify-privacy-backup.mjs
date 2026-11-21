import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const html=fs.readFileSync(new URL('../public/privacy-backup.html',import.meta.url),'utf8');
const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const sandbox={document:{getElementById(){return {addEventListener(){}};}}};
vm.createContext(sandbox); vm.runInContext(script,sandbox);
const records={mia_profile:'{"profileId":"synthetic"}',mia_auth_owner:'synthetic-owner',
 'mia_mastery::synthetic':'{}','mia_ledger::synthetic':'{}','mia_sessions::synthetic':'[]',
 'mia_attempts::synthetic':'[]','mia_mastered_hw::synthetic':'7',
 'mia_live_session::synthetic':'{"v":1}', 'mia_cpa_memory::synthetic':'{}',
 'mia_class_position::synthetic':'{}','mia_math::recent_items::synthetic':'[]',
 'mia_mastery::older-profile':'{invalid-preserved',
 'sb-example-auth-token':'EXCLUDE',unrelated:'EXCLUDE',mia_password:'EXCLUDE'};
const before=JSON.stringify(records); const keys=Object.keys(records);
const storage={length:keys.length,key:i=>keys[i],getItem:k=>records[k],
 setItem(){throw Error('Unexpected write');},removeItem(){throw Error('Unexpected delete');},clear(){throw Error('Unexpected clear');}};
const result=sandbox.captureLearningBackup(storage,'https://example.test','phone','2026-11-09T00:00:00Z');
assert.equal(Object.keys(result.entries).length,12);
assert.equal(result.entries['mia_mastered_hw::synthetic'],'7');
assert.equal(result.entries['mia_mastery::older-profile'],'{invalid-preserved');
assert.equal(result.invalidJsonKeys.length,1);
assert.equal(JSON.stringify(records),before);
for (const bad of ['sb-example-auth-token','unrelated','mia_password'])assert.equal(result.entries[bad],undefined);
assert.throws(()=>sandbox.captureLearningBackup({length:0},'','',''));
assert.equal(result.entries.mia_profile,records.mia_profile);
assert.ok(html.includes("connect-src 'none'"));
assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon|supabase|import\(/.test(script.replace(/\/\/.*$/gm,'')));
console.log('PASS: all 11 current storage categories + older profile preserved; credentials/unrelated storage excluded; malformed data preserved and flagged; no storage writes or network calls.');
// A second pass detects a concurrent changed record instead of silently mixing it.
let reads = 0;
assert.throws(() => sandbox.captureLearningBackup({length:1,key:()=> 'mia_profile',getItem:()=> ++reads === 1 ? '{}' : '{"changed":true}'},'','',''));
// Exercise the actual click handler, serialized Blob, filename and failure copy.
const { JSDOM } = await import('jsdom');
const dom = new JSDOM(html,{url:'https://example.test/mia-math/privacy-backup.html',runScripts:'dangerously'});
const w=dom.window; let capturedBlob,download,clicked=0;
w.URL.createObjectURL=b=>{capturedBlob=b;return 'blob:test';}; w.URL.revokeObjectURL=()=>{};
w.HTMLAnchorElement.prototype.click=function(){download=this.download;clicked++;};
w.localStorage.setItem('mia_profile','{"profileId":"synthetic"}');
w.localStorage.setItem('sb-example-auth-token','NEVER-EXPORT');
w.document.getElementById('device').value='tablet';
w.document.getElementById('export').click();
assert.equal(clicked,1); assert.ok(download.startsWith('mia-math-backup-tablet-'));
const blobText=await new Promise((resolve,reject)=>{const reader=new w.FileReader(); reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsText(capturedBlob);});
const downloaded=JSON.parse(blobText);
assert.equal(downloaded.entries.mia_profile,'{"profileId":"synthetic"}');
assert.equal(downloaded.entries['sb-example-auth-token'],undefined);
assert.equal(downloaded.device,'tablet'); assert.equal(w.localStorage.length,2);
assert.equal(w.document.querySelectorAll('a').length,0);
assert.ok(w.document.getElementById('status').textContent.includes('1 רשומות'));
w.localStorage.removeItem('mia_profile'); w.document.getElementById('export').click();
assert.equal(clicked,1); assert.ok(w.document.getElementById('status').textContent.includes('לא נוצר'));
dom.window.close();
console.log('PASS: consistency mismatch rejected; click downloads correct device-labelled token-free JSON; link cleaned; empty-state error does not download.');
