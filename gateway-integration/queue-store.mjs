// SQLite queue adapter for isolated Node 22+ runtime (node:sqlite).
// Caller owns database connection and must keep it on persistent storage.
import {randomUUID} from 'node:crypto';
export function queueStore(db,{clock=Date.now,uuid=randomUUID,leaseMs=120000}={}){
 if(!Number.isSafeInteger(leaseMs)||leaseMs<1)throw Error('invalid_lease');
 db.exec(`CREATE TABLE IF NOT EXISTS gateway_jobs_v1 (
 id TEXT PRIMARY KEY, project_id TEXT NOT NULL, request_key TEXT NOT NULL,
 payload TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'queued',
 lease TEXT, expires INTEGER, result TEXT, code TEXT, created INTEGER NOT NULL,
 UNIQUE(project_id,request_key),
 CHECK(state IN ('queued','running','succeeded','failed','uncertain'))
 ); CREATE INDEX IF NOT EXISTS gateway_jobs_v1_claim ON gateway_jobs_v1(state,created,id);`);
 const stmt=s=>db.prepare(s);
 return {
 enqueue({project_id,request_key,payload}){
 if(!project_id||!request_key)throw Error('invalid_job');
 const encoded=JSON.stringify(payload);
 if(!encoded||Buffer.byteLength(encoded)>262144)throw Error('invalid_payload');
 const id=uuid();
 stmt('INSERT INTO gateway_jobs_v1(id,project_id,request_key,payload,created) VALUES(?,?,?,?,?) ON CONFLICT(project_id,request_key) DO NOTHING').run(id,project_id,request_key,encoded,clock());
 const row=stmt('SELECT id,payload FROM gateway_jobs_v1 WHERE project_id=? AND request_key=?').get(project_id,request_key);
 if(row.payload!==encoded)throw Error('idempotency_conflict');
 return row.id;
 },
 claim(){
 const now=clock(),lease=uuid();
 db.exec('BEGIN IMMEDIATE');
 try{
 stmt("UPDATE gateway_jobs_v1 SET state='uncertain',code='lease_expired',lease=NULL WHERE state='running' AND expires<=?").run(now);
 const row=stmt("UPDATE gateway_jobs_v1 SET state='running',lease=?,expires=? WHERE id=(SELECT id FROM gateway_jobs_v1 WHERE state='queued' ORDER BY created,id LIMIT 1) RETURNING id,project_id,payload,lease").get(lease,now+leaseMs);
 db.exec('COMMIT');
 return row?{...row,payload:JSON.parse(row.payload)}:null;
 }catch(e){try{db.exec('ROLLBACK')}catch{}throw e;}
 },
 renew({id,project_id,lease}){
 const now=clock();
 // Bound each extension to one lease interval from now; never revive expired claims.
 return stmt("UPDATE gateway_jobs_v1 SET expires=? WHERE id=? AND project_id=? AND lease=? AND state='running' AND expires>? AND expires<?").run(now+leaseMs,id,project_id,lease,now,now+leaseMs).changes===1;
 },
 finish({id,project_id,lease,state,result,code}){
 if(!['succeeded','failed','uncertain'].includes(state))throw Error('invalid_state');
 const encoded=state==='succeeded'?JSON.stringify(result):null;
 if(state==='succeeded'&&(!encoded||Buffer.byteLength(encoded)>1048576))throw Error('invalid_result');
 const safeCode=['forbidden','profile_unavailable','invalid_payload','approved_routes_unavailable','execution_uncertain'].includes(code)?code:'execution_uncertain';
 return stmt("UPDATE gateway_jobs_v1 SET state=?,result=?,code=?,lease=NULL WHERE id=? AND project_id=? AND lease=? AND state='running' AND expires>?").run(state,encoded,state==='succeeded'?null:safeCode,id,project_id,lease,clock()).changes===1;
 },
 get({id,project_id}){
 const row=stmt('SELECT id,state,result,code FROM gateway_jobs_v1 WHERE id=? AND project_id=?').get(id,project_id);
 return row?{...row,result:row.result===null?null:JSON.parse(row.result)}:null;
 }
 };
}
