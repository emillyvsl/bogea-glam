// Optional integration test. Only a local PostgreSQL database, a new schema
// and artificial events. Never use the application's session or WhatsApp.
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {EventEmitter} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';
import pg from 'pg';
import {PrismaClient} from '@prisma/client';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';
import {databaseAuth} from '../src/baileys-auth.js';
import {reserve,receipt} from '../src/baileys-dispatch.js';
import {acquireOwner} from '../src/baileys-owner.js';
import {createBaileys} from '../src/baileys-whatsapp.js';

const url=process.env.BAILEYS_TEST_DATABASE_URL;
assert.ok(url&&['localhost','127.0.0.1'].includes(new URL(url).hostname),'Use a local BAILEYS_TEST_DATABASE_URL');
const probe=process.argv[2]==='restart-probe';
const schema=probe?process.argv[3]:'baileys_check_'+randomUUID().replaceAll('-','');
assert.match(schema,/^baileys_check_[a-f0-9]{32}$/);
const prismaUrl=new URL(url);
prismaUrl.searchParams.set('schema',schema);
const db=new PrismaClient({datasourceUrl:prismaUrl.href});
const control=new pg.Client({connectionString:url});
const clients=[];
class IsolatedClient extends pg.Client{
  async connect(){
    await super.connect();
    await this.query('SET search_path TO '+schema);
    clients.push(this);
  }
}
let owner;
const claim=async lost=>{
  const acquired=await acquireOwner(lost,{url,Client:IsolatedClient});
  if(acquired)owner=acquired;
  return acquired;
};
const until=async condition=>{
  const end=Date.now()+8000;
  while(!await condition()){
    if(Date.now()>end)throw Error('Timeout in owner integration check');
    await wait(25);
  }
};
process.env.WHATSAPP_PROVIDER='baileys';
process.env.BAILEYS_AUTO_RESUME='true';
process.env.BAILEYS_AUTH_ENCRYPTION_KEY='aa'.repeat(32);
const sockets=[];
const instances=[];
function instance(){
  const api=createBaileys({
    claim,db:{baileysAuth:{findUnique:async()=>({id:'creds'})}},
    latest:async()=>({version:[2,3000,1]}),
    loadAuth:async()=>({state:{creds:{me:{id:'synthetic'}}},close:async()=>{}}),
    makeSocket:()=>{
      const socket={ev:new EventEmitter(),ended:false,end(){this.ended=true;}};
      sockets.push(socket);return socket;
    }
  });
  instances.push(api);
  return api;
}

if(probe){
  const fresh=instance();
  await fresh.resume();
  assert.equal(fresh.status().status,'invalid');
  assert.equal(sockets.length,0);
  await fresh.shutdown();
  process.exit(0);
}
await control.connect();
let created=false;
try{
  await control.query('CREATE SCHEMA '+schema);
  created=true;
  await control.query('SET search_path TO '+schema);
  for(const dir of ['202611160001_baileys_auth','202612200001_baileys_events','202612200002_baileys_audit','202612210001_baileys_dispatch']){
    const sql=await readFile(new URL('../prisma/migrations/'+dir+'/migration.sql',import.meta.url),'utf8');
    await control.query(sql);
  }
  await control.query("INSERT INTO baileys_connection_events(created_at,status,reason,attempt) VALUES (now()-interval '100 days','connected','old',0),(now(),'disconnected','synthetic',0)");
  const attempts=await Promise.allSettled(['sid1','sid2'].map(id=>reserve(db,'synthetic',id)));
  assert.equal(attempts.filter(result=>result.status==='fulfilled').length,1);
  assert.equal(attempts.find(result=>result.status==='rejected').reason.duplicate,true);
  const {sid}=(await control.query('SELECT sid FROM baileys_dispatch')).rows[0];
  for(const state of ['server_ack','accepted','delivered','read','failed'])await receipt(db,sid,state);
  assert.equal((await control.query('SELECT state FROM baileys_dispatch')).rows[0].state,'read');
  const first=instance();
  await first.resume();
  assert.equal(sockets.length,1);
  assert.equal(await claim(()=>{}),null);
  await db.$transaction(tx=>owner.fence(tx));
  const store=await databaseAuth(db,undefined,owner.fence);
  store.state.creds.me={id:'synthetic'};
  await Promise.all([store.saveCreds(),store.state.keys.set({session:{synthetic:Buffer.from('sample')}})]);
  const binary=Uint8Array.of(0,1,128,255);
  const values={
    'message-secret':{secret:Buffer.alloc(32,7),timestampS:100,expiresAtS:200},
    'pre-key':{private:Buffer.from(binary),public:binary},
    session:binary,'sender-key':binary,'sender-key-memory':{synthetic:true},
    'app-state-sync-key':{keyData:binary},
    'app-state-sync-version':{version:1,hash:binary,indexValueMap:{test:{valueMac:binary}}},
    'lid-mapping':'synthetic','device-list':['0','3'],
    tctoken:{token:Buffer.from(binary),timestamp:'123'},'identity-key':binary
  };
  const batch=Object.fromEntries(Object.entries(values).map(([type,item])=>[type,{sample:item}]));
  const pendingWrite=store.state.keys.set(batch);
  binary.fill(0);
  await pendingWrite;
  await Promise.all([1,2,3].map(n=>store.state.keys.set({session:{ordered:Buffer.of(n)}})));
  await store.close();
  const restored=await databaseAuth(db,undefined,owner.fence);
  assert.equal(restored.state.creds.me.id,'synthetic');
  const expected=Buffer.of(0,1,128,255);
  for(const type of Object.keys(values)){
    const {sample}=await restored.state.keys.get(type,['sample']);
    if(type==='app-state-sync-key'){
      assert.equal(typeof sample.toJSON,'function');
      assert.deepEqual(Buffer.from(sample.keyData),expected);
    }else if(type==='pre-key')assert.deepEqual(sample,{private:expected,public:expected});
    else if(type==='app-state-sync-version')assert.deepEqual(sample,{version:1,hash:expected,indexValueMap:{test:{valueMac:expected}}});
    else if(values[type] instanceof Uint8Array)assert.deepEqual(sample,expected);
    else assert.deepEqual(sample,values[type]);
  }
  assert.deepEqual((await restored.state.keys.get('session',['ordered'])).ordered,Buffer.of(3));
  await restored.state.keys.set({session:{ordered:Buffer.of(4)}});
  assert.deepEqual((await restored.state.keys.get('session',['ordered'])).ordered,Buffer.of(4));
  const ids=[];
  for await(const id of restored.state.keys.listIds('session'))ids.push(id);
  assert.deepEqual(ids.sort(),['ordered','sample','synthetic']);
  console.log('OK 11 Signal categories, listIds, binary snapshots, ordered concurrent writes and fresh reads');
  assert.deepEqual((await restored.state.keys.get('session',['synthetic'])).synthetic,Buffer.from('sample'));
  assert.equal((await control.query("SELECT count(*) FROM baileys_connection_events WHERE reason='old'")).rows[0].count,'0');
  sockets[0].ev.emit('connection.update',{connection:'open'});
  const started=Date.now();
  clients[0].connection.stream.destroy();
  await until(()=>sockets[0].ended);
  assert.equal(first.status().status,'reconnecting');
  console.log('PostgreSQL test socket lost, simulated transport ended in '+(Date.now()-started)+' ms');
  await first.shutdown();
  await assert.rejects(db.$transaction(tx=>owner.fence(tx)));
  restored.state.creds.me.id='stale';
  await assert.rejects(restored.saveCreds());
  await assert.rejects(restored.close());
  const unchanged=await databaseAuth(db);
  assert.equal(unchanged.state.creds.me.id,'synthetic');
  await unchanged.close();
  const second=instance();
  await second.resume();
  assert.equal(sockets.length,2);
  const held=clients.at(-1);
  await held.query('SELECT pg_advisory_unlock_all()');
  await until(()=>sockets[1].ended);
  assert.equal(second.status().status,'reconnecting');
  await second.shutdown();
  const silent=instance();
  await silent.resume();
  const unresponsive=clients.at(-1).connection.stream;
  const pausedAt=Date.now();
  unresponsive.pause();
  try{
    await until(()=>sockets[2].ended);
    assert.equal(silent.status().status,'reconnecting');
    console.log('Silent connection detected in '+(Date.now()-pausedAt)+' ms');
  }finally{unresponsive.resume();}
  await silent.shutdown();
  const third=instance();
  await third.resume();
  assert.equal(sockets.length,4);
  sockets[3].ev.emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode:401}}}});
  await third.shutdown();
  await promisify(execFile)(process.execPath,[fileURLToPath(import.meta.url),'restart-probe',schema],{timeout:20000});
  const fourth=instance();
  await fourth.resume();
  assert.equal(fourth.status().status,'invalid');
  assert.equal(sockets.length,4);
  assert.ok(fourth.status().history.some(e=>e.code===401));
  await fourth.shutdown();
  console.log('OK migration, retention, contention, ownership loss, restart and loggedOut');
}finally{
  for(const api of instances)await api.shutdown();
  if(created){
    await control.query('DROP TABLE IF EXISTS '+schema+'.baileys_auth');
    await control.query('DROP TABLE IF EXISTS '+schema+'.baileys_dispatch');
    await control.query('DROP TABLE IF EXISTS '+schema+'.baileys_connection_events');
    await control.query('DROP SCHEMA '+schema);
  }
  await db.$disconnect();
  await control.end();
}
