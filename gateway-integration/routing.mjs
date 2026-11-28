// Isolated routing policy prototype; no network or credentials.
export async function routeRequest(routes,dispatch,state,now=Date.now()){
 for(const route of routes){
  if(route.free_only!==true||!route.verified||!route.id)continue;
  const prior=await state.get(route.id);
  if(prior?.disabled||prior?.until>now)continue;
  let result;
  try{result=await dispatch(route);}catch{return {status:"uncertain",route:route.id};}
  if(result.status===429){
   await state.set(route.id,{until:now+Math.max(60000,Number.isFinite(result.retryAfterMs)?result.retryAfterMs:60000)});
   // Fallback only when upstream explicitly confirms rejection before execution.
   if(result.rejectedBeforeExecution===true)continue;
   return {status:"rate_limited",route:route.id};
  }
  if([401,403].includes(result.status)){await state.set(route.id,{disabled:true});return {status:"authorization_failed",route:route.id};}
  if(result.status!==200)return {status:"uncertain",route:route.id};
  if(result.servedVia!==route.servedVia){await state.set(route.id,{disabled:true});return {status:"unapproved_route",route:route.id};}
  if(typeof result.content!=="string"||result.content.length>140000)return {status:"invalid_output",route:route.id};
  await state.set(route.id,{});return {status:"ok",route:route.id,content:result.content};
 }
 return {status:"no_approved_route"};
}
