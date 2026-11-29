import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {queueStore} from './queue-store.mjs';

test('durable claims, isolation, renewal and recovery across connections',()=>{
 const dir=mkdtempSync(join(tmpdir(),'gateway-queue-'));
 let a,b,now=1000;
 try {
  const path=join(dir,'queue.db');
  a=new DatabaseSync(path); b=new DatabaseSync(path);
  const options={clock:()=>now,leaseMs:100};
  let q=queueStore(a,options), other=queueStore(b,options);
  const input={project_id:'alpha',request_key:'one',payload:{messages:[]}};
  const id=q.enqueue(input);
  assert.equal(q.enqueue(input),id);
  assert.throws(()=>q.enqueue({...input,payload:{different:true}}),/idempotency_conflict/);
  assert.equal(other.get({id,project_id:'beta'}),null);
  const job=q.claim();
  assert.equal(job.id,id);
  assert.equal(other.claim(),null);
  now=1050;
  assert.equal(other.renew({...job,project_id:'beta'}),false);
  assert.equal(other.renew({...job,lease:'wrong'}),false);
  assert.equal(q.renew(job),true);
  now=1110;
  assert.equal(other.finish({...job,state:'succeeded',result:{ok:true}}),true);
  assert.equal(q.finish({...job,state:'succeeded',result:{ok:false}}),false);
  a.close(); a=null; b.close(); b=null;
  a=new DatabaseSync(path); q=queueStore(a,options);
  assert.deepEqual(q.get({id,project_id:'alpha'}).result,{ok:true});
  const next=q.enqueue({...input,request_key:'two'});
  const expired=q.claim(); assert.equal(expired.id,next);
  now+=101;
  assert.equal(q.renew(expired),false);
  assert.equal(q.claim(),null);
  assert.equal(q.get({id:next,project_id:'alpha'}).state,'uncertain');
  assert.equal(q.finish({...expired,state:'succeeded',result:{ok:true}}),false);
 } finally {a?.close();b?.close();rmSync(dir,{recursive:true,force:true});}
});
