// Staging adapter: both paths share inference policy. Queue store must implement
// atomic claim and compare-and-set finish; never requeue an uncertain execution.
export function executionBoundary({infer,authenticate,loadPrincipal,queue}){
 const safeCodes=new Set(['forbidden','profile_unavailable','invalid_payload','approved_routes_unavailable']);
 const publicCode=e=>safeCodes.has(e?.message)?e.message:'execution_uncertain';
 return {
  async synchronous({credential,payload}){
   const principal=await authenticate(credential);
   if(!principal)throw Error('forbidden');
   const {result}=await infer({principal,payload});
   return result;
  },
  async queued(){
   const job=await queue.claim();
   if(!job)return null;
   let outcome;
   try{
    const principal=await loadPrincipal(job.project_id);
    if(!principal||principal.project_id!==job.project_id)throw Error('forbidden');
    const {result}=await infer({principal,payload:job.payload});
    outcome={state:'succeeded',result};
   }catch(e){
    const code=publicCode(e);
    outcome={state:code==='execution_uncertain'?'uncertain':'failed',code};
   }
   if(await queue.finish({id:job.id,project_id:job.project_id,lease:job.lease,...outcome})!==true)throw Error('queue_completion_unconfirmed');
   return {id:job.id,state:outcome.state};
  }
 };
}
