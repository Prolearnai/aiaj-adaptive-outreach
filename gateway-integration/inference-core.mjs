// Shared staging composition. Policy is server-owned, never supplied by callers.
import {dispatchApproved} from './durable-dispatch.mjs';
import {directTransport} from './direct-transport.mjs';
export function createInference({approved,profiles,rpc,fetchImpl,secretFor,uuid,clock=Date.now}){
 const policy=approved.map(x=>Object.freeze({...x}));
 const send=directTransport({approved:policy,fetchImpl,secretFor,clock});
 const routesByProfile=new Map(Object.entries(profiles).map(([name,ids])=>[name,ids.map(id=>{
  const route=policy.find(x=>x.served_via===id);
  if(!route)throw Error('unknown_profile_route');
  return route;
 })]));
 return async function infer({principal,payload}){
  if(!principal||typeof principal.project_id!=='string'||!principal.project_id||!Array.isArray(principal.scopes)||!principal.scopes.includes('inference'))throw Error('forbidden');
  const routes=routesByProfile.get(principal.profile);
  if(!routes?.length)throw Error('profile_unavailable');
  if(!payload||!Array.isArray(payload.messages)||!payload.messages.length||payload.messages.length>100||payload.stream===true||payload.messages.some(m=>!m||!['system','user','assistant'].includes(m.role)||typeof m.content!=='string')||JSON.stringify(payload.messages).length>100000)throw Error('invalid_payload');
  const eligible=routes.filter(r=>Date.parse(r.review_expires)>clock()&&(payload.model===undefined||payload.model==='auto'||payload.model===r.model));
  return dispatchApproved({routes:eligible,payload:{messages:payload.messages,stream:false},rpc,send,uuid,now:clock,validate:async response=>{
   const body=await response.json();
   if(!body||!Array.isArray(body.choices)||!body.choices.length||body.choices.some(c=>typeof c?.message?.content!=='string'||c.message.role!=='assistant'))throw Error('invalid_output');
   return body;
  }});
 };
}
