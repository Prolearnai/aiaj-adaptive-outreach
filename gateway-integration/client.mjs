// AIAJ gateway client. Server-side only. No provider fallback or automatic retry.
export const GATEWAY_BASE = "https://mhchzlxnsgvlhwqhoyub.supabase.co/functions/v1/aiaj-ai-gateway";
export const PROFILES = Object.freeze({paperclip:"coding",content360:"content",outreach:"extraction",grants:"research",caw:"research",seo:"extraction",academy:"education",solutions:"reasoning","ai-in-real-life":"content",fxosiris:"pinned-research"});
export function createGatewayClient({project,key,enabled=false,transport=globalThis.fetch}={}) {
  if (enabled !== true) throw new Error("gateway_disabled");
  const model = Object.hasOwn(PROFILES,project) ? PROFILES[project] : null;
  if (!model || !/^aiaj_[a-f0-9]{64}$/.test(key||"") || typeof transport !== "function") throw new Error("gateway_configuration_invalid");
  async function call(path,body,idempotencyKey) {
    const headers={Authorization:"Bearer "+key,Accept:"application/json"};
    if(body!==undefined) headers["Content-Type"]="application/json";
    if(idempotencyKey) headers["Idempotency-Key"]=idempotencyKey;
    const response=await transport(GATEWAY_BASE+path,{method:body===undefined?"GET":"POST",headers,body:body===undefined?undefined:JSON.stringify(body),redirect:"error",signal:AbortSignal.timeout(25000)});
    if(!response.ok) throw new Error("gateway_http_"+response.status);
    const reader=response.body?.getReader();
    if(!reader) throw new Error("gateway_invalid_response");
    let count=0;const chunks=[];
    try{while(true){const {done,value}=await reader.read();if(done)break;count+=value.byteLength;if(count>160000){await reader.cancel();throw new Error("gateway_response_too_large");}chunks.push(value);}}finally{reader.releaseLock();}
    const bytes=new Uint8Array(count);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
  }
  return Object.freeze({
    model,
    async discover(){const v=await call("/v1/models");if(!Array.isArray(v.data)||!v.data.some(x=>x.id===model))throw new Error("gateway_route_not_ready");return model;},
    async chat({messages,idempotencyKey,maxTokens=512,temperature=0.2}={}){
      if(typeof idempotencyKey!=="string"||!idempotencyKey||idempotencyKey.length>128)throw new Error("gateway_idempotency_required");
      if(!Array.isArray(messages)||!messages.length||messages.length>32||!messages.every(m=>m&&["system","user","assistant"].includes(m.role)&&typeof m.content==="string"&&m.content.length<=16000&&Object.keys(m).every(k=>k==="role"||k==="content")))throw new Error("gateway_invalid_messages");
      if(!Number.isInteger(maxTokens)||maxTokens<1||maxTokens>2048||typeof temperature!=="number"||!Number.isFinite(temperature)||temperature<0||temperature>1)throw new Error("gateway_invalid_parameters");
      const result=await call("/v1/chat/completions",{model,messages,max_tokens:maxTokens,temperature,stream:false},idempotencyKey);
      if(result.model!==model||typeof result.choices?.[0]?.message?.content!=="string")throw new Error("gateway_invalid_completion");
      return result.choices[0].message.content;
    }
  });
}
