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
  for(const dir of ['202612200001_baileys_events','202612200002_baileys_audit']){
    const sql=await readFile(new URL('../prisma/migrations/'+dir+'/migration.sql',import.meta.url),'utf8');
    await control.query(sql);
  }
  await control.query("INSERT INTO baileys_connection_events(created_at,status,reason,attempt) VALUES (now()-interval '100 days','connected','old',0),(now(),'disconnected','synthetic',0)");
  const first=instance();
  await first.resume();
  assert.equal(sockets.length,1);
  assert.equal(await claim(()=>{}),null);
  await db.$transaction(tx=>owner.fence(tx));
  assert.equal((await control.query("SELECT count(*) FROM baileys_connection_events WHERE reason='old'")).rows[0].count,'0');
  sockets[0].ev.emit('connection.update',{connection:'open'});
  const started=Date.now();
  clients[0].connection.stream.destroy();
  await until(()=>sockets[0].ended);
  assert.equal(first.status().status,'failed');
  console.log('PostgreSQL test socket lost, simulated transport ended in '+(Date.now()-started)+' ms');
  await first.shutdown();
  await assert.rejects(db.$transaction(tx=>owner.fence(tx)));
  const second=instance();
  await second.resume();
  assert.equal(sockets.length,2);
  const held=clients.at(-1);
  await held.query('SELECT pg_advisory_unlock_all()');
  await until(()=>sockets[1].ended);
  assert.equal(second.status().status,'failed');
  await second.shutdown();
  const silent=instance();
  await silent.resume();
  const unresponsive=clients.at(-1).connection.stream;
  const pausedAt=Date.now();
  unresponsive.pause();
  try{
    await until(()=>sockets[2].ended);
    assert.equal(silent.status().status,'failed');
    console.log('Silent connection detected in '+(Date.now()-pausedAt)+' ms');
  }finally{unresponsive.resume();}
  await silent.shutdown();
  const third=instance();
  await third.resume();
  assert.equal(sockets.length,4);
  sockets[3].ev.emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode:500}}}});
  await third.shutdown();
  await promisify(execFile)(process.execPath,[fileURLToPath(import.meta.url),'restart-probe',schema],{timeout:20000});
  const fourth=instance();
  await fourth.resume();
  assert.equal(fourth.status().status,'invalid');
  assert.equal(sockets.length,4);
  assert.ok(fourth.status().history.some(e=>e.code===500));
  await fourth.shutdown();
  console.log('OK migration, retention, contention, ownership loss, restart and badSession');
}finally{
  for(const api of instances)await api.shutdown();
  if(created){
    await control.query('DROP TABLE IF EXISTS '+schema+'.baileys_connection_events');
    await control.query('DROP SCHEMA '+schema);
  }
  await db.$disconnect();
  await control.end();
}
