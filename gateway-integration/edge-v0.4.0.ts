const ROUTER = "https://freellmapi-backend-production-cdd3c679.up.railway.app";
const VERSION = "0.4.0";
const PROTOCOLS = ["2025-03-26","2025-06-18","2025-11-25"];
const j = (v:unknown,status=200,extra:Record<string,string>={})=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json","cache-control":"no-store",...extra}});
const err=(status:number,code:string,execution?:string)=>j({error:{message:code,type:"gateway_error",code},...(execution?{execution_id:execution}:{})},status);
const sha=async(s:string)=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(s)))).map(b=>b.toString(16).padStart(2,"0")).join("");
async function rpc(name:string,body:Record<string,unknown>){
 const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!key)throw Error("database_unconfigured");
 const r=await fetch(url+"/rest/v1/rpc/aiaj_gateway_"+name,{method:"POST",headers:{apikey:key,Authorization:"Bearer "+key,"content-type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(8000),redirect:"error"});
 if(!r.ok)throw Error("database_unavailable");
 return await r.json();
}
type Identity={project_id:string,profile:string,daily_request_limit:number};
type Route={model:string,served_via:string,free_only:true,provider:string,url:string,secret_ref:string,review_expires:string};
function routesFor(profile:string):Route[]{
 if(Deno.env.get("AIAJ_GATEWAY_DIRECT_ENABLED")!=="true")return [];
 try{
 const all=JSON.parse(Deno.env.get("AIAJ_GATEWAY_DIRECT_ROUTES_JSON")||"{}");
 if(!Object.hasOwn(all,profile))return [];
 const routes=all[profile];
 if(!Array.isArray(routes)||!routes.length||routes.length>2)return [];
 const hosts:Record<string,string>={groq:"https://api.groq.com/openai/v1/chat/completions",cerebras:"https://api.cerebras.ai/v1/chat/completions"};
 if(routes.some(r=>!r||!Object.hasOwn(hosts,r.provider)||r.url!==hosts[r.provider]||r.free_only!==true||r.account_free_only_verified!==true||typeof r.model!=="string"||!/^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,127}$/.test(r.model)||r.model.startsWith("auto")||r.model==="fusion"||r.served_via!==r.provider+"/"+r.model||r.secret_ref!=="AIAJ_GATEWAY_DIRECT_"+r.provider.toUpperCase()+"_KEY"||typeof r.terms_url!=="string"||!r.terms_url.startsWith("https://")||!Number.isFinite(Date.parse(r.review_expires))||Date.parse(r.review_expires)<=Date.now()||!Deno.env.get(r.secret_ref)))return [];
 if(new Set(routes.map(r=>r.provider)).size!==routes.length)return [];
 return routes;
 }catch{return [];}
}
function routeFor(profile:string):Route|null{return routesFor(profile)[0]??null;}
async function readBody(req:Request):Promise<any>{
 const reader=req.body?.getReader();if(!reader)throw Error("bad_body");
 const chunks:Uint8Array[]=[];let total=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>65536){await reader.cancel();throw Error("body_too_large");}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(total);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.length;}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
function validChat(b:any){
 return b&&typeof b==="object"&&Object.keys(b).every(k=>["model","messages","max_tokens","temperature","stream"].includes(k))&&Array.isArray(b.messages)&&b.messages.length>0&&b.messages.length<=32&&b.messages.every((m:any)=>m&&["user","assistant","system"].includes(m.role)&&typeof m.content==="string"&&m.content.length<=16000&&Object.keys(m).every(k=>["role","content"].includes(k)))&&(b.stream===undefined||b.stream===false)&&(b.max_tokens===undefined||Number.isInteger(b.max_tokens)&&b.max_tokens>=1&&b.max_tokens<=2048)&&(b.temperature===undefined||typeof b.temperature==="number"&&b.temperature>=0&&b.temperature<=1);
}
async function boundedOutput(r:Response):Promise<any>{
 const reader=r.body?.getReader();if(!reader)throw Error("invalid_upstream_output");
 const chunks:Uint8Array[]=[];let n=0;
 try{while(true){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>140000){await reader.cancel();throw Error("result_too_large");}chunks.push(value);}}finally{reader.releaseLock();}
 const bytes=new Uint8Array(n);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.length;}
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
}
async function dispatchRoutes(profile:string,payload:any){
 const routes=routesFor(profile);
 let lastCode="approved_routes_unavailable";
 for(const route of routes){
  const lease=crypto.randomUUID();
  if(await rpc("circuit_acquire",{p_route:route.served_via,p_lease:lease})!==true)continue;
  let outcome="uncertain",cooldown=60,code="upstream_timeout_or_error",fallback=false,out:any=null;
  try{
   const u=await fetch(route.url,{method:"POST",headers:{Authorization:"Bearer "+Deno.env.get(route.secret_ref),"content-type":"application/json"},body:JSON.stringify({...payload,model:route.model}),signal:AbortSignal.timeout(20000),redirect:"error"});
   if(u.status===429){
    const raw=u.headers.get("retry-after");const seconds=raw&&/^\d+$/.test(raw)?Number(raw):raw?Math.ceil((Date.parse(raw)-Date.now())/1000):60;
    cooldown=Number.isFinite(seconds)?Math.max(60,Math.min(86400,seconds)):60;
    outcome=seconds>86400?"suspend":"cooldown";code="upstream_429";fallback=true;
    await u.body?.cancel().catch(()=>{});
   }else if(u.status===401||u.status===403){outcome="suspend";code="upstream_auth_rejected";fallback=true;await u.body?.cancel().catch(()=>{});}
   else if(!u.ok){code="upstream_"+u.status;await u.body?.cancel().catch(()=>{});}
   
   else {
    out=await boundedOutput(u);
    if(out?.model!==route.model||!Array.isArray(out?.choices)||!out.choices.length||out.choices.some((c:any)=>c?.message?.role!=="assistant"||typeof c?.message?.content!=="string")){code="invalid_upstream_output";}
    else{outcome="success";cooldown=0;code="";}
   }
  }catch(e){code=e instanceof Error&&e.message==="result_too_large"?"result_too_large":"upstream_timeout_or_error";}
  if(await rpc("circuit_finish",{p_route:route.served_via,p_lease:lease,p_outcome:outcome,p_cooldown:cooldown})!==true)throw Error("circuit_completion_unconfirmed");
  if(outcome==="success")return {route,out};
  lastCode=code;if(!fallback)throw Error(code);
 }
 throw Error(lastCode);
}
const dispatchError=(e:unknown)=>{const code=e instanceof Error?e.message:"";return /^(approved_routes_unavailable|upstream_[0-9]{3}|upstream_auth_rejected|upstream_timeout_or_error|unapproved_served_route|invalid_upstream_output|result_too_large|circuit_completion_unconfirmed)$/.test(code)?code:"upstream_unavailable";};

async function infer(b:any,p:Identity,digest:string,idempotency:string):Promise<Response>{
 if(!validChat(b)||b.model!==p.profile)return err(400,"unsupported_request_or_model");
 const route=routeFor(p.profile);if(!route)return err(503,"approved_inference_not_configured");
 if(!idempotency||idempotency.length>128)return err(400,"invalid_idempotency_key");
 const payload=normalizeChat(b,p);
 let reservation;
 try{reservation=await rpc("reserve",{p_key_digest:digest,p_idempotency_key:idempotency,p_request_digest:await sha(JSON.stringify(payload)),p_requested_model:p.profile});}catch{return err(503,"database_unavailable");}
 const s=reservation?.status,id=reservation?.execution_id;
 if(s!=="reserved")return err(s==="unauthorized"?401:s==="quota_exceeded"?429:s==="duplicate"||s==="idempotency_conflict"?409:400,s||"reservation_failed",id);
 let finishBody:Record<string,unknown>={p_execution_id:id,p_status:"failed",p_served_model:null,p_provider:null,p_input_tokens:0,p_output_tokens:0,p_error_code:"upstream_unavailable"};
 let data:any=null;let status=502,code="upstream_unavailable",servedVia="";
 try{
 const dispatched=await dispatchRoutes(p.profile,payload);const out=dispatched.out,via=dispatched.route.served_via;servedVia=via;
 const slash=via.indexOf("/"),usage=out.usage??{},count=(x:any)=>Number.isSafeInteger(x)&&x>=0?x:0;
 finishBody={...finishBody,p_status:"succeeded",p_served_model:via.slice(slash+1),p_provider:via.slice(0,slash),p_input_tokens:count(usage.prompt_tokens),p_output_tokens:count(usage.completion_tokens),p_error_code:null};
 data={...out,model:p.profile};status=200;
 }catch(e){code=dispatchError(e);status=["approved_routes_unavailable","upstream_429","circuit_completion_unconfirmed"].includes(code)?503:502;}
 if(status!==200)finishBody.p_error_code=code;
 try{if(await rpc("finish",finishBody)!==true)return err(503,"execution_record_unconfirmed",id);}catch{return err(503,"execution_record_unconfirmed",id);}
 return status===200?j(data,200,{"x-aiaj-execution-id":id,"x-routed-via":servedVia}):err(status,code,id);
}

// Queue envelopes use versioned AES-256-GCM with unique IVs and context binding.
// Only server-side environment variables hold the encryption and worker keys.
const enc=new TextEncoder();
const dec=new TextDecoder("utf-8",{fatal:true});
function b64(bytes:Uint8Array):string{let s="";for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
function unb64(s:string):Uint8Array{return Uint8Array.from(atob(s),c=>c.charCodeAt(0));}
function validQueueKey():boolean{try{return unb64(Deno.env.get("AIAJ_GATEWAY_QUEUE_KEY_B64")||"").length===32;}catch{return false;}}
async function queueKey(){const bytes=unb64(Deno.env.get("AIAJ_GATEWAY_QUEUE_KEY_B64")||"");if(bytes.length!==32)throw Error("queue_key_unconfigured");return crypto.subtle.importKey("raw",bytes,{name:"AES-GCM"},false,["encrypt","decrypt"]);}
const aad=(kind:string,project:string,model:string,id="")=>enc.encode(JSON.stringify(["aiaj-queue",1,kind,project,model,id]));
async function seal(value:unknown,context:Uint8Array){
 const iv=crypto.getRandomValues(new Uint8Array(12)),plain=enc.encode(JSON.stringify(value));
 const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv,additionalData:context},await queueKey(),plain));
 const envelope=new Uint8Array(13+encrypted.length);envelope[0]=1;envelope.set(iv,1);envelope.set(encrypted,13);return b64(envelope);
}
async function unseal(value:string,context:Uint8Array){
 const b=unb64(value);if(b.length<30||b[0]!==1)throw Error("invalid_envelope");
 return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:b.slice(1,13),additionalData:context},await queueKey(),b.slice(13))));
}
function queueConfigured(){return Deno.env.get("AIAJ_GATEWAY_QUEUE_ENABLED")==="true"&&validQueueKey()&&/^worker_[a-f0-9]{64}$/.test(Deno.env.get("AIAJ_GATEWAY_WORKER_TOKEN")||"");}
async function workerAuthorized(req:Request){
 const supplied=req.headers.get("authorization")?.match(/^Bearer (worker_[a-f0-9]{64})$/)?.[1];
 const expected=Deno.env.get("AIAJ_GATEWAY_WORKER_TOKEN");
 if(!supplied||!expected||!/^worker_[a-f0-9]{64}$/.test(expected))return false;
 const a=await sha(supplied),b=await sha(expected);let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
}
function normalizeChat(b:any,p:Identity){return {model:p.profile,messages:b.messages,max_tokens:b.max_tokens??512,temperature:b.temperature??0.2,stream:false};}
async function enqueue(b:any,p:Identity,digest:string,idempotency:string){
 if(!validChat(b)||b.model!==p.profile||!idempotency||idempotency.length>128)return err(400,"invalid_queue_request");
 if(!queueConfigured()||!routeFor(p.profile))return err(503,"queue_or_approved_route_not_configured");
 const payload=normalizeChat(b,p),serialized=JSON.stringify(payload);
 if(enc.encode(serialized).length>60000)return err(413,"body_too_large");
 try{
 const cipher=await seal(payload,aad("request",p.project_id,p.profile));
 const r=await rpc("enqueue",{p_key_digest:digest,p_idempotency_key:idempotency,p_request_digest:await sha(serialized),p_requested_model:p.profile,p_ciphertext:cipher,p_ttl_seconds:3600});
 if(r?.status==="queued")return j(r,202);
 if(r?.status==="duplicate")return j(r,200);
 return err(r?.status==="unauthorized"?401:r?.status==="quota_exceeded"?429:r?.status==="idempotency_conflict"?409:400,r?.status||"queue_failed");
 }catch{return err(503,"queue_unavailable");}
}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function jobStatus(id:string,p:Identity,digest:string){
 if(!uuid.test(id))return err(400,"invalid_execution_id");
 try{
 const r=await rpc("job_status",{p_key_digest:digest,p_execution_id:id});if(!r)return err(404,"job_not_found");
 const {result_ciphertext,...meta}=r;
 if(result_ciphertext){if(!validQueueKey())return err(503,"queue_key_unconfigured");return j({...meta,result:await unseal(result_ciphertext,aad("result",p.project_id,r.model,id))});}
 return j(meta);
 }catch{return err(503,"job_status_unavailable");}
}
async function runWorker(req:Request){
 if(!await workerAuthorized(req))return err(401,"invalid_credentials");
 if(!queueConfigured()||Deno.env.get("AIAJ_GATEWAY_DIRECT_ENABLED")!=="true")return err(503,"worker_not_configured");
 let job:any;try{job=await rpc("claim",{p_lease_seconds:90});}catch{return err(503,"queue_unavailable");}
 if(job?.status==="empty")return j({status:"idle"});if(job?.status!=="leased")return err(503,"claim_failed");
 const id=job.execution_id;
 let completion:Record<string,unknown>={p_execution_id:id,p_lease_id:job.lease_id,p_status:"failed",p_served_model:null,p_provider:null,p_input_tokens:0,p_output_tokens:0,p_error_code:"worker_failed",p_result_ciphertext:null};
 try{
 const route=routeFor(job.model);if(!route)throw Error("route_not_approved");
 const payload=await unseal(job.payload_ciphertext,aad("request",job.project_id,job.model));
 if(!validChat(payload)||payload.model!==job.model)throw Error("invalid_queued_payload");
 if(await sha(JSON.stringify(payload))!==job.request_digest)throw Error("queued_request_digest_mismatch");
 const dispatched=await dispatchRoutes(job.model,payload),via=dispatched.route.served_via,out=dispatched.out;
 const count=(x:any)=>Number.isSafeInteger(x)&&x>=0?x:0,slash=via.indexOf("/");
 const result={...out,model:job.model};if(enc.encode(JSON.stringify(result)).length>140000)throw Error("result_too_large");
 completion={...completion,p_status:"succeeded",p_served_model:via.slice(slash+1),p_provider:via.slice(0,slash),p_input_tokens:count(out.usage?.prompt_tokens),p_output_tokens:count(out.usage?.completion_tokens),p_error_code:null,p_result_ciphertext:await seal(result,aad("result",job.project_id,job.model,id))};
 }catch(e){const code=e instanceof Error?e.message:"";completion.p_error_code=["route_not_approved","invalid_queued_payload","queued_request_digest_mismatch","unapproved_served_route","invalid_upstream_output","result_too_large"].includes(code)?code:dispatchError(e);}
 try{if(await rpc("complete",completion)!==true)return err(503,"execution_record_unconfirmed",id);}catch{return err(503,"execution_record_unconfirmed",id);}
 return j({status:completion.p_status,execution_id:id});
}

Deno.serve(async(req)=>{
 try{
 const path=new URL(req.url).pathname.replace(/\/+$/,"");
 if(req.method==="GET"&&path.endsWith("/health"))return j({service:"aiaj-ai-gateway",version:VERSION,liveness:"ok",inference_ready:false,readiness:"not independently verified"});
 if(req.headers.has("origin"))return err(403,"browser_origin_not_allowed");
 if(path.endsWith("/internal/worker"))return req.method==="POST"?await runWorker(req):err(405,"method_not_allowed");
 const token=req.headers.get("authorization")?.match(/^Bearer (aiaj_[a-f0-9]{64})$/)?.[1];
 if(!token)return err(401,"invalid_credentials");
 const digest=await sha(token);let p:Identity|null;
 try{p=await rpc("identity",{p_key_digest:digest});}catch{return err(503,"database_unavailable");}
 if(!p?.project_id)return err(401,"invalid_credentials");
 if(req.method==="GET"&&path.endsWith("/v1/models"))return j({object:"list",data:routeFor(p.profile)?[{id:p.profile,object:"model",created:0,owned_by:"aiaj"}]:[]});
 if(req.method==="POST"&&path.endsWith("/v1/jobs")){let b:any;try{b=await readBody(req);}catch{return err(400,"invalid_json");}return await enqueue(b,p,digest,req.headers.get("idempotency-key")||"");}
 const jobPath=path.match(/\/v1\/jobs\/([^/]+)$/);if(req.method==="GET"&&jobPath)return await jobStatus(jobPath[1],p,digest);
 if(path.endsWith("/mcp")){
 if(req.method!=="POST")return new Response(null,{status:405,headers:{allow:"POST"}});
 let b:any;try{b=await readBody(req);}catch{return err(400,"invalid_json");}
 const jr=(result:any)=>j({jsonrpc:"2.0",id:b?.id??null,result});
 const je=(code:number,message:string)=>j({jsonrpc:"2.0",id:b?.id??null,error:{code,message}});
 if(!b||b.jsonrpc!=="2.0"||typeof b.method!=="string")return je(-32600,"Invalid Request");
 if(b.id===undefined)return new Response(null,{status:202});
 if(b.method==="initialize")return jr({protocolVersion:PROTOCOLS.includes(b.params?.protocolVersion)?b.params.protocolVersion:PROTOCOLS[1],capabilities:{tools:{listChanged:false}},serverInfo:{name:"aiaj-ai-gateway",version:VERSION}});
 if(b.method==="ping")return jr({});
 if(b.method==="tools/list")return jr({tools:[{name:"gateway_status",description:"Inspect this project's gateway configuration",inputSchema:{type:"object",properties:{},additionalProperties:false}},{name:"ask_aiaj",description:"Run text inference using this project's approved model",inputSchema:{type:"object",properties:{prompt:{type:"string",maxLength:16000},idempotency_key:{type:"string",maxLength:128}},required:["prompt","idempotency_key"],additionalProperties:false}},{name:"queue_aiaj",description:"Queue a text inference task",inputSchema:{type:"object",properties:{prompt:{type:"string",maxLength:16000},idempotency_key:{type:"string",maxLength:128}},required:["prompt","idempotency_key"],additionalProperties:false}},{name:"get_aiaj_job",description:"Retrieve own queued task status and result",inputSchema:{type:"object",properties:{execution_id:{type:"string"}},required:["execution_id"],additionalProperties:false}}]});
 if(b.method==="tools/call"){
 const n=b.params?.name,a=b.params?.arguments??{};
 if(n==="gateway_status")return jr({content:[{type:"text",text:JSON.stringify({project:p.project_id,profile:p.profile,route_configured:!!routeFor(p.profile),live_inference_verified:false})}]});
 if(n==="queue_aiaj"&&typeof a.prompt==="string"&&typeof a.idempotency_key==="string"){const res=await enqueue({model:p.profile,messages:[{role:"user",content:a.prompt}]},p,digest,a.idempotency_key);return jr({isError:!res.ok,content:[{type:"text",text:await res.text()}]});}
 if(n==="get_aiaj_job"&&typeof a.execution_id==="string"){const res=await jobStatus(a.execution_id,p,digest);return jr({isError:!res.ok,content:[{type:"text",text:await res.text()}]});}
 if(n==="ask_aiaj"&&typeof a.prompt==="string"&&typeof a.idempotency_key==="string"){
 const res=await infer({model:p.profile,messages:[{role:"user",content:a.prompt}]},p,digest,a.idempotency_key);
 return jr({isError:!res.ok,content:[{type:"text",text:await res.text()}]});}
 return je(-32602,"Unknown tool or invalid arguments");}
 return je(-32601,"Method not found");
 }
 if(req.method==="POST"&&path.endsWith("/v1/chat/completions")){
 let b:any;try{b=await readBody(req);}catch{return err(400,"invalid_json");}
 return await infer(b,p,digest,req.headers.get("idempotency-key")||crypto.randomUUID());
 }
 return err(404,"not_found");
 }catch{return err(500,"internal_error");}
});