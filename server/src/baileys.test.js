import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {encryptAuth,decryptAuth,databaseAuth} from './baileys-auth.js';
import {sendWithTyping,typingDelay,whatsappNumber} from './baileys-send.js';
import {bookingWhatsAppText} from './baileys-text.js';
import {createBaileys,baileysReadiness,registerBaileys,baileys} from './baileys-whatsapp.js';
import {protectSignalLogs} from './signal-log-privacy.js';

test('Signal session logs never expose keys while unrelated warnings and errors remain visible',()=>{
  const calls=[],target=Object.fromEntries(['info','warn','error'].map(method=>[method,(...args)=>calls.push([method,...args])]));
  protectSignalLogs(target);
  const wrapped=target.info;protectSignalLogs(target);assert.equal(target.info,wrapped);
  const privateSession={privKey:Buffer.from('private-secret')};
  for(const message of ['Closing session:','Opening session:','Removing old closed session:','Session already closed']){
    target.info(message,privateSession);target.warn(message,privateSession);
  }
  target.warn('Decrypted message with closed session.');
  target.info('API iniciada');target.warn('Falha de conexão');target.error('Erro do servidor');
  assert.deepEqual(calls,[['info','API iniciada'],['warn','Falha de conexão'],['error','Erro do servidor']]);
});

const offline={
  claim:async()=>({history:[],record:async()=>{},release:async()=>{}}),
  latest:async()=>({version:[2,3000,1]})
};
function memoryDb(){
  const rows=new Map();
  const db={baileysAuth:{
    findUnique:async({where})=>rows.get(where.id)||null,
    upsert:async({where,create,update})=>{const row=rows.has(where.id)?{...rows.get(where.id),...update}:create;rows.set(where.id,row);return row;},
    deleteMany:async({where}={})=>{if(where)rows.delete(where.id);else rows.clear();}
  },$transaction:async work=>work(db)};
  return {db,rows};
}
test('authentication encryption preserves Signal buffers and rejects tampering',()=>{
  process.env.BAILEYS_AUTH_ENCRYPTION_KEY='ab'.repeat(32);
  const original={privateKey:Buffer.from('secret')};
  const a=encryptAuth(original),b=encryptAuth(original);
  assert.notEqual(a,b);assert.ok(!a.includes('secret'));
  assert.deepEqual(decryptAuth(a),original);
  const parts=a.split('.');parts[1]=Buffer.alloc(16).toString('base64');
  assert.throws(()=>decryptAuth(parts.join('.')));
});
test('database auth persists credentials and keys, deletes keys, and closes writes',async()=>{
  const {db,rows}=memoryDb(),store=await databaseAuth(db);
  store.state.creds.registered=true;await store.saveCreds();
  await store.state.keys.set({session:{alice:{key:Buffer.from('test')}}});
  const restored=await databaseAuth(db);
  assert.equal(restored.state.creds.registered,true);
  assert.deepEqual((await restored.state.keys.get('session',['alice'])).alice,{key:Buffer.from('test')});
  await restored.state.keys.set({session:{alice:null}});assert.equal(rows.has('session:alice'),false);
  await restored.close();await assert.rejects(restored.saveCreds());
});
test('typing precedes the delay and send without reading messages',async()=>{
  const calls=[];
  const socket={sendPresenceUpdate:async(...args)=>calls.push(args),sendMessage:async(...args)=>{calls.push(['send',...args]);return {key:{id:'message-id'}};},readMessages:()=>assert.fail('Must not read messages')};
  const result=await sendWithTyping(socket,'(68) 99999-9999','Teste',{delayMs:3000,wait:async ms=>calls.push(['wait',ms])});
  assert.equal(result.sid,'message-id');
  assert.deepEqual(calls.map(c=>c[0]),['composing','wait','paused','send','paused']);
  assert.equal(calls[0][1],'5568999999999@s.whatsapp.net');assert.equal(calls[1][1],3000);
});
test('send errors distinguish pre-send failures from unknown delivery; invalid numbers do not send',async()=>{
  const socket={sendPresenceUpdate:async()=>{},sendMessage:async()=>{throw new Error('network');}};
  await assert.rejects(sendWithTyping(socket,'68999999999','test',{wait:async()=>{}}),e=>e.uncertain===true);
  socket.sendPresenceUpdate=async()=>{throw new Error('offline');};
  await assert.rejects(sendWithTyping(socket,'68999999999','test',{wait:async()=>{}}),e=>e.uncertain===false);
  assert.throws(()=>whatsappNumber('123'));
  process.env.BAILEYS_TYPING_DELAY_MS='90000';assert.equal(typingDelay(),10000);
  delete process.env.BAILEYS_TYPING_DELAY_MS;assert.equal(typingDelay(),3000);
});
test('connection disables history and online presence and installs no message reader',async()=>{
  process.env.WHATSAPP_PROVIDER='baileys';
  const {db}=memoryDb(),events=new EventEmitter();let options,closed=false;
  const instance=createBaileys({...offline,db,loadAuth:async()=>({state:{creds:{},keys:{}},saveCreds:async()=>{},close:async()=>{closed=true;}}),makeSocket:config=>{options=config;return {ev:events,logout:async()=>{},user:{id:'5568999999999:1@s.whatsapp.net'}};},qrImage:async()=> 'data:image/png;base64,test'});
  await Promise.all([instance.connect(),instance.connect()]);
  assert.equal(options.markOnlineOnConnect,false);assert.equal(options.syncFullHistory,false);assert.equal(options.shouldSyncHistoryMessage({}),false);
  assert.deepEqual(events.eventNames().sort(),['connection.update','creds.update','messages.update']);
  events.emit('connection.update',{qr:'secret-qr'});await new Promise(resolve=>setImmediate(resolve));
  assert.equal(instance.status().status,'qr');assert.ok(instance.status().qr.startsWith('data:'));
  events.emit('connection.update',{connection:'open'});assert.equal(instance.status().status,'connected');assert.equal(instance.status().qr,null);
  await instance.disconnect();assert.equal(closed,true);assert.equal(instance.status().status,'disconnected');
  await assert.rejects(instance.send('68999999999','test'),e=>e.uncertain===false);
});
test('recipient lookup uses canonical WhatsApp JID and rejects unknown numbers before sending',async()=>{
  let destination=null,cached=null;
  const socket={onWhatsApp:async()=>[{exists:true,jid:'556899999999@s.whatsapp.net'}],sendPresenceUpdate:async()=>{},sendMessage:async jid=>{destination=jid;return {key:{id:'canonical-id'},message:{conversation:'Teste'}};}};
  await sendWithTyping(socket,'68999999999','Teste',{wait:async()=>{},onSent:message=>{cached=message;}});
  assert.equal(destination,'556899999999@s.whatsapp.net');assert.equal(cached.message.conversation,'Teste');
  destination=null;socket.onWhatsApp=async()=>[];
  await assert.rejects(sendWithTyping(socket,'68999999999','Teste',{wait:async()=>{}}),error=>error.status===422&&/não foi encontrado/.test(error.message));
  assert.equal(destination,null);
});
test('outgoing retry cache and delivery receipts work without consuming incoming message content',async()=>{
  process.env.WHATSAPP_PROVIDER='baileys';process.env.BAILEYS_TYPING_DELAY_MS='1000';
  const events=new EventEmitter();let options;
  const instance=createBaileys({...offline,loadAuth:async()=>({state:{creds:{},keys:{}},saveCreds:async()=>{},close:async()=>{}}),makeSocket:config=>{options=config;return {ev:events,sendPresenceUpdate:async()=>{},sendMessage:async()=>({key:{id:'outbound-id'},message:{conversation:'Teste de saída'}})};}});
  try{
    await instance.connect();events.emit('connection.update',{connection:'open'});
    await instance.send('68999999999','Teste de saída');
    assert.deepEqual(await options.getMessage({id:'outbound-id'}),{conversation:'Teste de saída'});
    assert.equal(await options.getMessage({id:'incoming-id'}),undefined);
    events.emit('messages.update',[{key:{id:'other-id',fromMe:true},update:{status:3}}]);
    assert.equal(instance.status().lastSend.status,'accepted');
    events.emit('messages.update',[{key:{id:'outbound-id',fromMe:true},update:{status:2}}]);
    assert.equal(instance.status().lastSend.status,'server_ack');
    events.emit('messages.update',[{key:{id:'outbound-id',fromMe:true},update:{status:3}}]);
    assert.equal(instance.status().lastSend.status,'delivered');
    assert.equal(instance.status().lastSend.text,undefined);
    assert.equal(events.listenerCount('messages.upsert'),0);
  }finally{delete process.env.BAILEYS_TYPING_DELAY_MS;}
});
test('confirmation and distinct reminders include the professional and protocol without financial amounts',()=>{
  const booking={clientName:'Maria',serviceNames:['Escova','Corte'],bookingDate:new Date('2031-11-11'),startMinute:540,totalPrice:100,deposit:30,paid:false,protocol:'BG-TEST',professional:{name:'Vitória'}};
  const text=bookingWhatsAppText(booking,'confirmation-client');
  assert.match(text,/Agendamento confirmado/);assert.match(text,/Seu horário com Vitória está confirmado/);
  assert.match(text,/Escova \+ Corte/);assert.match(text,/11\/11\/2031, às 09h/);
  const tomorrow=bookingWhatsAppText(booking,'reminder-24h-client'),soon=bookingWhatsAppText({...booking,startMinute:570},'reminder-2h-client');
  assert.match(tomorrow,/Seu horário é amanhã/);assert.match(tomorrow,/amanhã, \*11\/11, às 09h/);
  assert.match(soon,/Seu horário é daqui a pouco/);assert.match(soon,/hoje, \*às 09h30/);
  for(const message of [text,tomorrow,soon]){
    assert.match(message,/Vitória/);assert.match(message,/BG-TEST/);assert.match(message,/\/consultar/);
    assert.doesNotMatch(message,/Sinal|Total|R\$/);
  }
});
test('setup reports provider, encryption key and database separately without exposing secrets',async()=>{
  const {db}=memoryDb();
  process.env.WHATSAPP_PROVIDER='meta';
  assert.deepEqual(await baileysReadiness(db),{providerSelected:false,keyConfigured:true,databaseReady:true});
  process.env.WHATSAPP_PROVIDER='baileys';
  assert.equal((await baileysReadiness({})).databaseReady,false);
});
test('manual message rejects empty/oversized content and offline sends, and sends trimmed text',async()=>{
  const routes=new Map(),guard=()=>{};
  const app=Object.fromEntries(['get','post','delete'].map(method=>[method,(path,middleware,handler)=>{assert.equal(middleware,guard);routes.set(method+path,handler);} ]));
  registerBaileys(app,guard);
  const handler=routes.get('post/api/admin/whatsapp/baileys/message');
  const previousStatus=baileys.status,previousSend=baileys.send;
  let sent=null;
  const call=async body=>{const result={code:200};const res={status(code){result.code=code;return this;},json(data){result.data=data;return this;}};await handler({body},res);return result;};
  try{
    assert.equal((await call({phone:'68999999999',text:' '})).code,400);
    assert.equal((await call({phone:'68999999999',text:'a'.repeat(2001)})).code,400);
    assert.equal((await call({phone:'68999999999',text:'Teste'})).code,409);
    baileys.status=()=>({status:'connected'});
    baileys.send=async(...args)=>{sent=args;return {status:'Aceita pelo Baileys',sid:'test-id'};};
    assert.equal((await call({phone:'68999999999',text:' Olá! '})).data.sid,'test-id');
    assert.deepEqual(sent,['68999999999','Olá!']);
  }finally{baileys.status=previousStatus;baileys.send=previousSend;}
});

test('manager can connect and view status but messaging and disconnect remain root only',async()=>{
  const routes=new Map(),root=()=>{},manager=()=>{};
  const app=Object.fromEntries(['get','post','delete'].map(method=>[method,(path,guard,handler)=>routes.set(method+path,{guard,handler})]));
  registerBaileys(app,root,manager);
  for(const path of ['get/api/admin/whatsapp/baileys','post/api/admin/whatsapp/baileys/connect','post/api/admin/whatsapp/baileys/pairing'])assert.equal(routes.get(path).guard,manager);
  for(const path of ['post/api/admin/whatsapp/baileys/retry-saved','post/api/admin/whatsapp/baileys/message','delete/api/admin/whatsapp/baileys'])assert.equal(routes.get(path).guard,root);
  const previousStatus=baileys.status,previousConnect=baileys.connect;
  const state={status:'connected',number:'5568999999999',configured:true,lastSend:{destination:'private'},typingDelayMs:3000,error:'internal'};
  baileys.status=()=>state;baileys.connect=async()=>state;
  try{
    let data;
    await routes.get('post/api/admin/whatsapp/baileys/connect').handler({user:{role:'MANAGER'}},{json:value=>{data=value;}});
    assert.equal(data.status,'connected');assert.equal(data.number,state.number);
    assert.equal('lastSend' in data,false);assert.equal('error' in data,false);assert.equal('typingDelayMs' in data,false);
    await routes.get('post/api/admin/whatsapp/baileys/connect').handler({user:{role:'ROOT'}},{json:value=>{data=value;}});
    assert.deepEqual(data,state);
  }finally{baileys.status=previousStatus;baileys.connect=previousConnect;}
});

function simulate(history=[],extra={}){
  process.env.WHATSAPP_PROVIDER='baileys';
  process.env.BAILEYS_AUTH_ENCRYPTION_KEY='ab'.repeat(32);
  const {db,rows}=memoryDb();
  rows.set('creds',{id:'creds'});
  const sockets=[],timers=[],saved=[];
  let lost,logouts=0,ended=0,images=0;
  const instance=createBaileys({
    ...offline,db,counts:{badMac:0,decryptFailures:0},
    claim:async callback=>{
      lost=callback;
      return {history:[...history],record:async event=>{history.unshift(event);},release:async()=>{}};
    },
    later:(fn,ms)=>{const t={fn,ms};timers.push(t);return t;},
    cancel:t=>{if(t)t.cancelled=true;},
    loadAuth:async()=>({state:{creds:{me:{id:'mock'}},keys:{}},close:async()=>{},saveCreds:async()=>{saved.push(1);}}),
    makeSocket:()=>{
      const ev=new EventEmitter();
      const socket={ev,end:()=>ended++,logout:async()=>logouts++,
        open:()=>ev.emit('connection.update',{connection:'open'}),
        close:statusCode=>ev.emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode}}}})};
      sockets.push(socket);return socket;
    },
    qrImage:async()=>{images++;return 'mock';},
    ...extra
  });
  return {instance,sockets,timers,rows,saved,lost:()=>lost(),stats:()=>({logouts,ended,images})};
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));

for(const code of [500,401,411]){
  test('invalid '+code+' suspends retries across deployments and preserves credentials',async()=>{
    const history=[];
    const a=simulate(history);
    await a.instance.resume();
    a.sockets[0].close(code);
    assert.equal(a.instance.status().status,'invalid');
    assert.ok(a.rows.has('creds'));
    await a.instance.connect();
    assert.equal(a.sockets.length,1);
    await a.instance.shutdown();
    assert.equal(a.stats().logouts,0);
    assert.ok(history.some(e=>e.code===code));
    const b=simulate(history);
    await b.instance.resume();
    assert.equal(b.instance.status().status,'invalid');
    assert.equal(b.sockets.length,0);
    await b.instance.shutdown();
  });
}

test('short opens cannot reset bounded backoff; stale callbacks and writes are ignored',async()=>{
  const a=simulate();
  await Promise.all([a.instance.resume(),a.instance.resume()]);
  for(const ms of [2000,4000,8000,16000,32000,60000,60000,60000]){
    const old=a.sockets.at(-1);
    old.open();
    const stable=a.timers.at(-1);
    old.close(408);
    const retry=a.timers.at(-1);
    assert.equal(retry.ms,ms);
    retry.fn();await tick();
    stable.fn();old.close(500);old.ev.emit('creds.update',{});
    assert.equal(a.instance.status().status,'reconnecting');
  }
  a.sockets.at(-1).close(503);
  assert.equal(a.instance.status().status,'failed');
  assert.equal(a.sockets.length,9);
  assert.equal(a.saved.length,0);
  assert.ok(a.timers.every(t=>t.cancelled||t.ms!==120000));
  await a.instance.shutdown();
});

test('stable connection resets attempts, lock loss ends only the socket without logout',async()=>{
  const a=simulate();
  await a.instance.resume();
  a.sockets[0].close(515);
  const retry=a.timers.at(-1);
  retry.fn();await tick();
  a.sockets[1].open();a.timers.at(-1).fn();
  assert.equal(a.instance.status().attempt,0);
  a.lost();a.sockets[1].close(408);retry.fn();await tick();
  assert.equal(a.instance.status().status,'failed');
  assert.equal(a.sockets.length,2);
  assert.deepEqual(a.stats(),{ended:1,logouts:0,images:0});
  await a.instance.shutdown();
});

test('no socket without ownership, no QR on automatic recovery, no stale retry on shutdown',async()=>{
  const busy=simulate([],{claim:async()=>null});
  await busy.instance.resume();
  await busy.instance.shutdown();busy.timers[0].fn();await tick();
  assert.equal(busy.sockets.length,0);
  const a=simulate();
  await a.instance.resume();
  a.sockets[0].ev.emit('connection.update',{qr:'ignored'});
  assert.equal(a.instance.status().status,'invalid');
  assert.equal(a.stats().images,0);
  await a.instance.shutdown();
  const b=simulate();
  b.rows.clear();
  await b.instance.resume();
  assert.equal(b.sockets.length,0);
  await b.instance.shutdown();
});

test('signal log burst is counted without stacks or unrelated suppression',()=>{
  const logs=[],counts={badMac:0,decryptFailures:0};
  const target={info(){},warn(){},error:(...args)=>logs.push(args)};
  protectSignalLogs(target,counts);
  for(let i=0;i<765;i++)target.error('Session error:Error: Bad MAC','private');
  target.error('Failed to decrypt message with any known session...');
  target.error('Other error');
  assert.deepEqual(counts,{badMac:765,decryptFailures:1});
  assert.deepEqual(logs,[['Other error']]);
});

test('unreadable credentials and failed writes stop storage without replacing saved data',async()=>{
  const {db,rows}=memoryDb();
  rows.set('creds',{encrypted:'broken'});
  await assert.rejects(databaseAuth(db),{invalidAuth:true});
  assert.equal(rows.get('creds').encrypted,'broken');
  rows.clear();
  let failures=0;
  const auth=await databaseAuth(db,()=>failures++);
  db.baileysAuth.upsert=async()=>{throw new Error('offline');};
  await assert.rejects(auth.state.keys.set({session:{test:{key:'value'}}}));
  await assert.rejects(auth.saveCreds());
  assert.equal(failures,1);
  await auth.close();
});

test('explicit recovery only reuses saved credentials, never creating a QR',async()=>{
  const a=simulate([{status:'invalid',attempt:2}]);
  await a.instance.resume();
  assert.equal(a.sockets.length,0);
  await a.instance.retrySaved();
  assert.equal(a.sockets.length,1);
  a.sockets[0].ev.emit('connection.update',{qr:'ignored'});
  assert.equal(a.instance.status().status,'invalid');
  assert.equal(a.stats().images,0);
  assert.ok(a.rows.has('creds'));
  await a.instance.shutdown();
});

test('replacement stops retries and deployment drains queued writes without logout',async()=>{
  const a=simulate();
  await a.instance.resume();
  a.sockets[0].close(440);
  assert.equal(a.instance.status().status,'failed');
  assert.equal(a.timers.length,0);
  await a.instance.shutdown();
  const b=simulate();
  await b.instance.resume();
  b.sockets[0].open();
  b.sockets[0].ev.emit('creds.update',{registered:true});
  await b.instance.shutdown();
  b.sockets[0].close(401);
  assert.deepEqual(b.stats(),{ended:1,logouts:0,images:0});
  assert.equal(b.saved.length,1);
  assert.ok(b.rows.has('creds'));
  assert.equal(b.instance.status().status,'disconnected');
});
