import test from 'node:test';
import assert from 'node:assert/strict';
import {classify,diagnosticLog} from './baileys-diagnostics.js';
import {monitorSignal} from './baileys-health.js';
import {sendWithTyping} from './baileys-send.js';

test('nested network and database failures retain only recognized codes',()=>{
  const cause=Object.assign(new Error('sensitive'),{code:'ECONNRESET'});
  const error=Object.assign(new Error('wrapper',{cause}),{output:{statusCode:428,payload:'sensitive'}});
  assert.deepEqual(classify(error),{code:'ECONNRESET',statusCode:428});
  assert.equal(classify({code:'P1000',message:'authentication failed'}).code,'P1000');
  assert.deepEqual(classify({code:'sensitive',statusCode:123456}),{code:'UNKNOWN',statusCode:null});
});

test('10,000 failures produce an aggregate by cause without leaking identifiers',()=>{
  const lines=[];
  const {report}=diagnosticLog(()=>({socketId:1}),Date.now,event=>lines.push(event));
  const health=monitorSignal({badMac:0,decryptFailures:0},Date.now,report);
  const logger=health.logger(()=>true);
  for(let n=0;n<10000;n++){
    logger.error({key:{id:'sensitive'},sender:'sensitive',err:{message:'sensitive',code:n%2?'NO_SESSION':'MISSING_PRE_KEY'}},'failed to decrypt message');
  }
  logger.error({err:{message:'BadMac sensitive'}},'failed to decrypt message');
  const sample=health.rotate();
  assert.deepEqual(sample.decryptByCause,{NO_SESSION:5000,MISSING_PRE_KEY:5000,BAD_MAC:1});
  assert.deepEqual(health.sample().decryptByCause,{});
  assert.equal(lines.length,0);
  assert.doesNotMatch(JSON.stringify(sample),/sensitive/);
});

test('library diagnostics summarize repeated events and ignore stale sockets',()=>{
  let active=true;
  const lines=[];
  const log=diagnosticLog(()=>({socketId:2}),()=>0,event=>lines.push(event));
  const logger=monitorSignal({badMac:0,decryptFailures:0},Date.now,log.report).logger(()=>active);
  logger.warn('DANGER: DISABLING ALL SYNC BY shouldSyncHistoryMsg sensitive');
  for(let n=0;n<100;n++)logger.error({trace:'sensitive'},'error in sending keep alive');
  active=false;logger.error({err:'sensitive'},'error in decoding frame');
  log.flush();
  assert.deepEqual(lines.map(e=>e.stage??e.event),['config.initial_lid_sync_disabled','keepalive.failed','diagnostic.summary']);
  assert.equal(lines[2].repeated['keepalive.failed.UNKNOWN'],99);
  assert.doesNotMatch(JSON.stringify(lines),/sensitive/);
});

test('send logs distinguish optional presence, ambiguous transport and post-send persistence',async()=>{
  const lines=[];
  const {report}=diagnosticLog(()=>({}),Date.now,event=>lines.push(event));
  const fail=async()=>{throw Object.assign(new Error('sensitive'),{code:'ETIMEDOUT'});};
  const socket={sendPresenceUpdate:fail,sendMessage:fail};
  const options={wait:async()=>{},report,onSent:fail};
  await assert.rejects(sendWithTyping(socket,'68999999999','sensitive',options),{uncertain:true});
  socket.sendMessage=async()=>({key:{id:'sensitive'}});
  await assert.rejects(sendWithTyping(socket,'68999999999','sensitive',options),{submitted:true});
  assert.deepEqual(lines.map(e=>e.stage),['presence.composing','send.outcome_unknown','send.submitted_persistence']);
  assert.ok(lines.every(e=>e.code==='ETIMEDOUT'));
  assert.doesNotMatch(JSON.stringify(lines),/sensitive|68999999999/);
});
