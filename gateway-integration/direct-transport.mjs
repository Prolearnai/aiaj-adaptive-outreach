// Staging-only direct provider transport. No router substitution or redirects.
export function directTransport({approved,fetchImpl,secretFor,clock=Date.now}){
 const entries=new Map();
 for(const item of approved){
  const url=new URL(item.url);
  if(url.protocol!=="https:"||url.username||url.password||url.search||url.hash||!item.model||!item.served_via||entries.has(item.served_via)||item.free_only!==true||!item.terms_url||!Number.isFinite(Date.parse(item.review_expires)))throw Error("invalid_provider_policy");
  entries.set(item.served_via,Object.freeze({...item,url:url.href}));
 }
 return async function send(route,payload){
  const entry=entries.get(route.served_via);
  if(!entry||entry.model!==route.model||Date.parse(entry.review_expires)<=clock())throw Error("route_not_approved");
  if(!payload||!Array.isArray(payload.messages)||payload.stream===true)throw Error("unsupported_payload");
  const key=await secretFor(entry.secret_ref);
  if(typeof key!=="string"||!key)throw Error("provider_credential_missing");
  const response=await fetchImpl(entry.url,{method:"POST",redirect:"error",headers:{"authorization":"Bearer "+key,"content-type":"application/json"},body:JSON.stringify({model:entry.model,messages:payload.messages,stream:false})});
  // Route attribution is generated locally from the fixed destination, never trusted from upstream.
  return {status:response.status,ok:response.ok,headers:{get:name=>name.toLowerCase()==="x-routed-via"?entry.served_via:response.headers.get(name)},json:()=>response.json()};
 };
}
