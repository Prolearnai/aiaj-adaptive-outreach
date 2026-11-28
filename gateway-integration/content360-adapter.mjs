import {createGatewayClient} from "./client.mjs";
// Content 360 adapter: only text generation. Does not publish, schedule or write to storage.
export async function generateContent360Draft({instructions,context,slotId,revision=0,key,enabled=false,transport}){
 if(typeof instructions!=="string"||!context||typeof context!=="object"||typeof slotId!=="string"||!slotId||slotId.length>100||!Number.isInteger(revision)||revision<0)throw Error("content360_invalid_input");
 const gateway=createGatewayClient({project:"content360",key,enabled,transport});
 const text=await gateway.chat({messages:[{role:"system",content:instructions},{role:"user",content:JSON.stringify(context)}],maxTokens:850,temperature:0.85,idempotencyKey:"content360:"+slotId+":"+revision});
 let out;try{out=JSON.parse(text);}catch{throw Error("content360_invalid_json");}
 if(!out||Array.isArray(out)||typeof out!=="object"||!["post","keyword","gap","answer","angle"].every(k=>typeof out[k]==="string"&&out[k].trim().length>0)||!Array.isArray(out.source_urls)||!out.source_urls.every(x=>typeof x==="string"))throw Error("content360_invalid_schema");
 if(out.post.trim().length<300||out.post.trim().length>2200)throw Error("content360_invalid_length");
 const sources=new Set((Array.isArray(context.search_results)?context.search_results:[]).map(x=>x?.url).filter(x=>typeof x==="string"));
 if(!out.source_urls.every(x=>sources.has(x)))throw Error("content360_unverified_source");
 return {post:out.post.trim(),keyword:out.keyword,gap:out.gap,answer:out.answer,angle:out.angle,source_urls:out.source_urls};
}
