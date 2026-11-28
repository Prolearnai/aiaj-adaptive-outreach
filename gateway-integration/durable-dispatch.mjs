// Shared durable dispatch boundary for sync and queued inference. Staging only.
export async function dispatchApproved({routes,payload,rpc,send,validate,uuid,now=Date.now}){
 for(const route of routes){
  if(route.free_only!==true||typeof route.model!=="string"||!route.model||typeof route.served_via!=="string"||!route.served_via.includes("/")||route.model.startsWith("auto")||route.model==="fusion")continue;
  const id=route.served_via,lease=uuid();
  if(await rpc("circuit_acquire",{p_route:id,p_lease:lease})!==true)continue;
  let outcome="uncertain",cooldown=60,result=null,code="upstream_uncertain",fallback=false;
  try{
   const response=await send(route,payload);
   if(response.status===429){
    outcome="cooldown";const raw=response.headers.get("retry-after");const seconds=raw&&/^\d+$/.test(raw)?Number(raw):raw?Math.ceil((Date.parse(raw)-now())/1000):60;
    cooldown=Number.isFinite(seconds)?Math.max(60,Math.min(86400,seconds)):60;
    if(seconds>86400)outcome="suspend";
    code="upstream_429";fallback=true;
   }else if(response.status===401||response.status===403){outcome="suspend";code="upstream_auth_rejected";fallback=true;}
   else if(response.ok){
    if(response.headers.get("x-routed-via")!==id){outcome="suspend";code="unapproved_served_route";}
    else {result=await validate(response);outcome="success";cooldown=0;code=null;}
   }else{code="upstream_"+response.status;}
  }catch{code="upstream_uncertain";}
  if(await rpc("circuit_finish",{p_route:id,p_lease:lease,p_outcome:outcome,p_cooldown:cooldown})!==true)throw Error("circuit_completion_unconfirmed");
  if(outcome==="success")return {route,result};
  if(!fallback)throw Error(code);
 }
 throw Error("approved_routes_unavailable");
}
