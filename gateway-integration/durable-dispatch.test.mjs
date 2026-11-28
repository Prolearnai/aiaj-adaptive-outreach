import {dispatchApproved} from "./durable-dispatch.mjs";
export async function runDispatchTests(){
 const a={model:"a",served_via:"p/a",free_only:true},b={model:"b",served_via:"q/b",free_only:true};
 const response=(status,via="p/a",retry=null)=>({status,ok:status===200,headers:{get:k=>k==="retry-after"?retry:via}});
 const results={};
 async function run(name,{routes=[a,b],responses=[],blocked=[],finish=true,expected,error,outcome,cooldown,validateError=false}){
  const sent=[],finished=[];let seq=0;
  const rpc=async(n,p)=>{if(n==="circuit_acquire")return !blocked.includes(p.p_route);finished.push(p);return finish;};
  let actual,err;try{actual=await dispatchApproved({routes,payload:{},rpc,uuid:()=>String(++seq),send:async r=>{sent.push(r.served_via);const v=responses.shift();if(v instanceof Error)throw v;return v;},validate:async()=>{if(validateError)throw Error("bad");return "ok";}});}catch(e){err=e.message;}
  results[name]=sent.join(",")===expected&&err===error&&(!outcome||finished[0]?.p_outcome===outcome)&&(cooldown===undefined||finished[0]?.p_cooldown===cooldown)&&(!actual||actual.result==="ok");
 }
 await run("success",{responses:[response(200)],expected:"p/a",outcome:"success"});
 await run("contention",{blocked:["p/a"],responses:[response(200,"q/b")],expected:"q/b"});
 await run("rate_limit",{responses:[response(429,"p/a","120"),response(200,"q/b")],expected:"p/a,q/b",outcome:"cooldown",cooldown:120});
 await run("long_rate_limit",{responses:[response(429,"p/a","90000"),response(200,"q/b")],expected:"p/a,q/b",outcome:"suspend"});
 await run("auth_rejection",{responses:[response(401),response(200,"q/b")],expected:"p/a,q/b",outcome:"suspend"});
 await run("timeout",{responses:[Error("timeout")],expected:"p/a",error:"upstream_uncertain",outcome:"uncertain"});
 await run("wrong_route",{responses:[response(200,"other/model")],expected:"p/a",error:"unapproved_served_route",outcome:"suspend"});
 await run("bad_output",{responses:[response(200)],validateError:true,expected:"p/a",error:"upstream_uncertain",outcome:"uncertain"});
 await run("unconfirmed_finish",{responses:[response(200)],finish:false,expected:"p/a",error:"circuit_completion_unconfirmed"});
 await run("paid_excluded",{routes:[{...a,free_only:false},b],responses:[response(200,"q/b")],expected:"q/b"});
 await run("all_blocked",{blocked:["p/a","q/b"],expected:"",error:"approved_routes_unavailable"});
 return results;
}
