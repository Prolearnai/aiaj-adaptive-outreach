// Bounded lease supervision. An uncertain execution is never retried here.
export async function superviseClaim({claim,renew,execute,intervalMs=30000,maxMs=300000}) {
 if(!Number.isSafeInteger(intervalMs)||intervalMs<1||!Number.isSafeInteger(maxMs)||maxMs<=intervalMs)throw Error('invalid_worker_deadline');
 const controller=new AbortController();
 let timer,deadline,active=true,renewing=false;
 const stop=()=>{if(active){active=false;controller.abort();}};
 let rejectLost;
 const lost=new Promise((_,reject)=>{rejectLost=reject;});
 const fail=()=>{if(active){stop();rejectLost(Error('execution_uncertain'));}};
 try{
  deadline=setTimeout(fail,maxMs);
  timer=setInterval(async()=>{
   if(!active||renewing)return;
   renewing=true;
   try{if(await renew(claim)!==true)fail();}catch{fail();}finally{renewing=false;}
  },intervalMs);
  return await Promise.race([lost,Promise.resolve().then(()=>execute(claim,controller.signal))]);
 }finally{stop();clearInterval(timer);clearTimeout(deadline);}
}
