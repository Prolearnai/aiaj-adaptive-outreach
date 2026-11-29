import test from 'node:test';
import assert from 'node:assert/strict';
import {superviseClaim} from './worker-heartbeat.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
test('successful work renews lease',async()=>{let n=0;const result=await superviseClaim({claim:{id:'x'},renew:()=>{n++;return true},execute:async()=>{await sleep(45);return 'ok'},intervalMs:10,maxMs:500});assert.equal(result,'ok');assert.ok(n>0);});
test('lost lease aborts work',async()=>{let signal;await assert.rejects(superviseClaim({claim:{},renew:()=>false,execute:(_,s)=>{signal=s;return new Promise(()=>{})},intervalMs:5,maxMs:500}),/execution_uncertain/);assert.equal(signal.aborted,true);});
test('deadline aborts even when renewal hangs',async()=>{let signal;await assert.rejects(superviseClaim({claim:{},renew:()=>new Promise(()=>{}),execute:(_,s)=>{signal=s;return new Promise(()=>{})},intervalMs:5,maxMs:30}),/execution_uncertain/);assert.equal(signal.aborted,true);});
