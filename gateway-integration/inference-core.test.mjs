import test from 'node:test';
import assert from 'node:assert/strict';
import {createInference} from './inference-core.mjs';
const now=Date.parse('2026-11-28T00:00:00Z');
const route=(id,model)=>({served_via:id,model,url:'https://'+id.split('/')[0]+'.example.invalid/v1/chat/completions',free_only:true,terms_url:'https://example.invalid/terms',review_expires:'2026-12-01',secret_ref:id});
const a=route('alpha/a','a'),b=route('beta/b','b');
const principal={project_id:'paperclip',profile:'pilot',scopes:['inference']};
const payload={messages:[{role:'user',content:'test'}]};
function fixture(statuses=[200],approved=[a,b]){
 const calls=[],events=[];let n=0;
 const infer=createInference({approved,profiles:{pilot:[a.served_via,b.served_via],restricted:[b.served_via]},clock:()=>now,uuid:()=>String(++n),secretFor:async()=> 'synthetic-only',rpc:async(name,args)=>{events.push([name,args]);return true;},fetchImpl:async(url,options)=>{calls.push({url,options});const status=statuses.shift();if(status===0)throw Error('network');return {status,ok:status===200,headers:{get:()=>null},json:async()=>({choices:[{message:{role:'assistant',content:'ok'}}]})};}});
 return {infer,calls,events};
}
test('server controls destination and model',async()=>{const f=fixture();const result=await f.infer({principal,payload:{...payload,url:'https://evil.invalid',provider:'evil'}});assert.equal(result.route.served_via,a.served_via);assert.equal(f.calls[0].url,a.url);assert.equal(JSON.parse(f.calls[0].options.body).model,'a');assert.equal(f.calls[0].options.redirect,'error');});
test('missing scope cannot dispatch',async()=>{const f=fixture();await assert.rejects(f.infer({principal:{...principal,scopes:[]},payload}),/forbidden/);assert.equal(f.calls.length,0);assert.equal(f.events.length,0);});
test('profile cannot select another model',async()=>{const f=fixture();await assert.rejects(f.infer({principal:{...principal,profile:'restricted'},payload:{...payload,model:'a'}}),/approved_routes_unavailable/);assert.equal(f.calls.length,0);});
test('rate limit falls back to approved route',async()=>{const f=fixture([429,200]);const result=await f.infer({principal,payload});assert.equal(result.route.served_via,b.served_via);assert.equal(f.calls.length,2);assert.equal(f.events[1][1].p_outcome,'cooldown');});
test('uncertain execution never falls back',async()=>{const f=fixture([0,200]);await assert.rejects(f.infer({principal,payload}),/upstream_uncertain/);assert.equal(f.calls.length,1);assert.equal(f.events[1][1].p_outcome,'uncertain');});
test('expired approval cannot dispatch',async()=>{const f=fixture([200],[{...a,review_expires:'2026-11-27'},b]);await assert.rejects(f.infer({principal,payload:{...payload,model:'a'}}),/approved_routes_unavailable/);assert.equal(f.calls.length,0);});
test('streaming rejected before dispatch',async()=>{const f=fixture();await assert.rejects(f.infer({principal,payload:{...payload,stream:true}}),/invalid_payload/);assert.equal(f.calls.length,0);});
