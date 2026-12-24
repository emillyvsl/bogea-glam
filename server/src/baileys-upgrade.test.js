import assert from 'node:assert/strict';
import test from 'node:test';
import {register} from 'node:module';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {EventEmitter} from 'node:events';
import {retryCache} from './baileys-retries.js';
import {monitorSignal} from './baileys-health.js';

register('../scripts/retry-transport-loader.js',import.meta.url);
const entry=import.meta.resolve('@whiskeysockets/baileys');
const {makeMessagesRecvSocket}=await import(new URL('./Socket/messages-recv.js',entry));
const {DEFAULT_CONNECTION_CONFIG,MessageRetryManager,initAuthCreds}=await import(entry);

test('soak monitor rejects the wrong database and accepts a local rehearsal without starting the API',()=>{
  const script=fileURLToPath(new URL('../scripts/baileys-soak.js',import.meta.url));
  const run=name=>spawnSync(process.execPath,[script],{timeout:10000,encoding:'utf8',
    env:{...process.env,DATABASE_URL:'postgresql://tester@127.0.0.1:55487/'+name,
      WHATSAPP_PROVIDER:'baileys',BAILEYS_SOAK_HOURS:'48'}});
  assert.match(run('unrelated').stderr,/Use somente PostgreSQL local/);
  const result=run('baileys_homologacao');
  assert.equal(result.status,0);
  assert.match(result.stdout,/samplingStarted/);
});

function offlineReceiver(cache,enabled,sent){
  const metrics=monitorSignal({badMac:0,decryptFailures:0});
  const logger=metrics.logger(()=>true);
  const manager=enabled?new MessageRetryManager(logger,5):undefined;
  const creds={...initAuthCreds(),account:{},me:{id:'100@s.whatsapp.net'}};
  const data={};
  const keys={
    async set(batch){Object.assign(data,batch['pre-key']);},
    async get(type,ids){return Object.fromEntries(ids.map(id=>[id,data[id]]));},
    transaction:fn=>fn()
  };
  const handlers=[];
  const ev=new EventEmitter();
  ev.on('creds.update',patch=>Object.assign(creds,patch));
  const transport={
    ev,ws:new EventEmitter(),authState:{creds,keys},messageRetryManager:manager,scheduledMessageCache:new Map(),
    signalRepository:{lidMapping:{getLIDForPN:async()=>undefined}},
    registerSocketEndHandler:fn=>handlers.push(fn),registerConnectionEndHandler:fn=>handlers.push(fn),
    sendNode:async node=>{sent.push(Number(node.content[0].attrs.count));}
  };
  const socket=makeMessagesRecvSocket({...DEFAULT_CONNECTION_CONFIG,transport,logger,
    enableAutoSessionRecreation:false,enableRecentMessageCache:enabled,msgRetryCounterCache:cache});
  return {
    retry:()=>socket.sendRetryRequest({tag:'message',attrs:{id:'fixture',from:'200@s.whatsapp.net',t:'1'},content:[]}),
    metrics,close(){for(const fn of handlers)fn();manager?.clear();}
  };
}

for(const enabled of [true,false]){
  test('real retry receipts respect concurrency and shared budget after reconnect, manager='+enabled,async()=>{
    const cache=retryCache(),sent=[];
    const first=offlineReceiver(cache,enabled,sent);
    try{await first.retry();await first.retry();}finally{first.close();}
    assert.deepEqual(sent,[1,2]);
    const next=offlineReceiver(cache,enabled,sent);
    try{
      await Promise.all(Array.from({length:20},()=>next.retry()));
      assert.deepEqual(sent.sort(),[1,2,3,4,5]);
      assert.equal(next.metrics.sample().limits,17);
    }finally{next.close();}
    const last=offlineReceiver(cache,enabled,sent);
    try{await last.retry();assert.equal(sent.length,5);}finally{last.close();}
  });
}

test('shared retry cache bounds memory and expires at one hour',()=>{
  let now=0;
  const cache=retryCache(()=>now);
  for(let n=0;n<=10000;n++)cache.set(String(n),5);
  assert.equal(cache.get('0'),undefined);
  assert.equal(cache.get('1'),5);
  now=3600000;assert.equal(cache.get('1'),undefined);
});

test('libsignal 7 structured errors affect health without copying sensitive details',()=>{
  const counts={badMac:0,decryptFailures:0};
  const monitor=monitorSignal(counts);
  const log=monitor.logger(()=>true);
  for(const message of ['BadMac','authentication failed','No session']){
    log.error({key:{id:'sensitive'},err:{message}},'failed to decrypt message');
  }
  assert.deepEqual(counts,{badMac:2,decryptFailures:3});
  assert.equal(monitor.sample().uniqueAffected,1);
  assert.equal(monitor.health(true,true),'degraded');
  assert.ok(!JSON.stringify(monitor.sample()).includes('sensitive'));
});
