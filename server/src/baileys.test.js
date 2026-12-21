import {installShutdown} from './shutdown.js';
import {monitorSignal} from './baileys-health.js';
import makeWASocket,{MessageRetryManager,DEFAULT_CONNECTION_CONFIG,DisconnectReason} from '@whiskeysockets/baileys';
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
  random:()=>0.5,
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
  assert.deepEqual(calls.map(c=>c[0]),['composing','wait','paused','send']);
  assert.equal(calls[0][1],'5568999999999@s.whatsapp.net');assert.equal(calls[1][1],3000);
});
test('send errors distinguish pre-send failures from unknown delivery; invalid numbers do not send',async()=>{
  const socket={sendPresenceUpdate:async()=>{},sendMessage:async()=>{throw new Error('network');}};
  await assert.rejects(sendWithTyping(socket,'68999999999','test',{wait:async()=>{}}),e=>e.uncertain===true);
  socket.ws={isOpen:false};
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
  const instance=createBaileys({...offline,db:memoryDb().db,loadAuth:async()=>({state:{creds:{},keys:{}},saveCreds:async()=>{},close:async()=>{}}),makeSocket:config=>{options=config;return {ev:events,sendPresenceUpdate:async()=>{},sendMessage:async()=>({key:{id:'outbound-id'},message:{conversation:'Teste de saída'}})};}});
  try{
    await instance.connect();events.emit('connection.update',{connection:'open'});
    await instance.send('68999999999','Teste de saída');
    assert.deepEqual(await options.getMessage({id:'outbound-id'}),{conversation:'Teste de saída'});
    assert.equal(await options.getMessage({id:'incoming-id'}),undefined);
    assert.equal(await options.getMessage({id:'outbound-id',remoteJid:'another@lid'}),undefined);
    assert.equal(await options.getMessage({id:'outbound-id',fromMe:false}),undefined);
    events.emit('messages.update',[{key:{id:'other-id',fromMe:true},update:{status:3}}]);
    assert.equal(instance.status().lastSend.status,'accepted');
    events.emit('messages.update',[{key:{id:'outbound-id',fromMe:true},update:{status:2}}]);
    assert.equal(instance.status().lastSend.status,'server_ack');
    events.emit('messages.update',[{key:{id:'outbound-id',fromMe:true},update:{status:3}}]);
    assert.equal(instance.status().lastSend.status,'delivered');
    for(const status of [4,2,3])events.emit('messages.update',[{key:{id:'outbound-id',fromMe:true},update:{status}}]);
    assert.equal(instance.status().lastSend.status,'read');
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
    assert.equal((await call({phone:'68999999999',text:' Olá! ',operationId:'synthetic-request-1'})).data.sid,'test-id');
    assert.deepEqual(sent,['68999999999','Olá!','manual:synthetic-request-1']);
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

test('7.2.4 constructs and closes the actual offline socket with the application store',async()=>{
  process.env.BAILEYS_AUTH_ENCRYPTION_KEY='ab'.repeat(32);
  const {db}=memoryDb();
  const store=await databaseAuth(db);
  const logger=monitorSignal({badMac:0,decryptFailures:0}).logger(()=>true);
  const socket=makeWASocket({autoConnect:false,reconnect:false,logger,auth:store.state});
  try{
    assert.equal(socket.ws.isOpen,false);
    for(const method of ['sendMessage','onWhatsApp','sendPresenceUpdate','end'])assert.equal(typeof socket[method],'function');
    assert.equal(DisconnectReason.connectionClosed,428);
    assert.equal(DisconnectReason.badSession,500);
    assert.equal(DisconnectReason.restartRequired,515);
  }finally{await socket.end();await store.close();}
});

test('7.2.4 retains the exhausted count in the rc14 regression scenario',()=>{
  const limit=DEFAULT_CONNECTION_CONFIG.maxMsgRetryCount;
  assert.equal(limit,5);
  assert.equal(DEFAULT_CONNECTION_CONFIG.retryRequestDelayMs,250);
  const manager=new MessageRetryManager(monitorSignal({badMac:0,decryptFailures:0}).logger(()=>true),limit);
  for(let i=0;i<limit;i++)manager.incrementRetryCount('synthetic');
  assert.equal(manager.hasExceededMaxRetries('synthetic'),true);
  manager.markRetryFailed('synthetic');
  assert.equal(manager.hasExceededMaxRetries('synthetic'),true);
  assert.deepEqual(manager.tryIncrement('synthetic'),{proceed:false,count:limit});
  manager.clear();
});

test('health distinguishes unique IDs, retries, receiver activity, persistence and interval totals',()=>{
  let now=0;
  const counts={badMac:20,decryptFailures:1};
  const monitor=monitorSignal(counts,()=>now);
  const logger=monitor.logger(()=>true).child({secret:'private'});
  assert.equal(monitor.health(true,true),'unknown');
  monitor.persisted();
  logger.debug({attrs:{type:'inactive'}},'sending receipt for messages');
  assert.equal(monitor.health(true,true),'healthy');
  for(let i=0;i<3;i++){
    logger.error({key:{id:'private'},err:'private'},'failed to decrypt message');
    logger.info({msgAttrs:{id:'private'}},'sent retry receipt');
  }
  assert.equal(monitor.health(true,true),'degraded');
  counts.badMac+=5648;counts.decryptFailures+=140; // three structured errors already recorded
  now=60000;
  const frame=monitor.rotate();
  assert.equal(frame.uniqueAffected,1);
  assert.equal(frame.envelopes,3);
  assert.equal(frame.retries,3);
  assert.equal(frame.badMac,5648);
  assert.equal(frame.decryptFailures,143);
  assert.equal(monitor.sample().badMac,0);
  assert.equal(monitor.metrics().badMacTotal,5668);
  assert.ok(!JSON.stringify(frame).includes('private'));
  assert.equal(monitor.health(true,true),'unhealthy');
  now+=60000;monitor.rotate();
  assert.equal(monitor.health(true,true),'unknown');
  monitor.confirmed();
  assert.equal(monitor.health(true,true),'healthy');
  monitor.failed();
  assert.equal(monitor.health(true,true),'unhealthy');
});

test('repeated history notifications remain disabled, stale logger cannot count after 428',async()=>{
  const options=[],events=[];
  const counts={badMac:0,decryptFailures:0};
  const a=simulate([],{counts,makeSocket:config=>{
    options.push(config);
    const ev=new EventEmitter();events.push(ev);
    return {ev,end:async()=>{}};
  }});
  await a.instance.resume();
  for(let n=0;n<3;n++)assert.equal(options[0].shouldSyncHistoryMessage({syncType:n}),false);
  assert.equal(options[0].syncFullHistory,false);
  assert.equal(a.instance.status().activeListeners,3);
  events[0].emit('connection.update',{connection:'close',lastDisconnect:{error:{output:{statusCode:428}}}});
  a.timers.at(-1).fn();await tick();
  assert.equal(options.length,2);
  assert.equal(options[0].msgRetryCounterCache,options[1].msgRetryCounterCache);
  options[0].logger.error({key:{id:'old'}},'failed to decrypt message');
  assert.equal(a.instance.status().signalWindow.envelopes,0);
  await a.instance.shutdown();
  assert.equal(a.instance.status().activeListeners,0);
});

test('428 restores transport without clearing a Bad MAC storm or forcing another restart',async()=>{
  const counts={badMac:0,decryptFailures:0};
  const a=simulate([],{counts});
  await a.instance.resume();
  a.sockets[0].open();counts.badMac=9777;counts.decryptFailures=252;
  a.sockets[0].close(428);
  a.timers.at(-1).fn();await tick();
  a.sockets[1].open();a.timers.at(-1).fn();
  assert.equal(a.instance.status().status,'connected');
  assert.equal(a.instance.status().health,'unhealthy');
  assert.equal(a.instance.status().activeSockets,1);
  assert.equal(a.sockets.length,2);
  await a.instance.shutdown();
});

test('sixth 500 pauses without logout and survives restart, 428 uses a separate budget',async()=>{
  const history=[];
  const a=simulate(history);
  await a.instance.resume();
  for(const code of [500,500,428,500,500,500]){
    a.sockets.at(-1).close(code);
    assert.equal(a.instance.status().status,'reconnecting');
    a.timers.at(-1).fn();await tick();
  }
  a.sockets.at(-1).close(500);
  assert.equal(a.instance.status().status,'failed');
  assert.equal(a.instance.status().retryAt,null);
  assert.ok(a.rows.has('creds'));
  await a.instance.shutdown();
  assert.equal(a.stats().logouts,0);
  const b=simulate(history);
  await b.instance.resume();
  assert.equal(b.sockets.length,0);
  await b.instance.shutdown();
});

test('badSession after open recovers saved credentials and resets only after stability',async()=>{
  const a=simulate();
  await a.instance.resume();
  a.sockets[0].open();
  a.sockets[0].close(500);
  assert.equal(a.instance.status().history[0].code,500);
  assert.equal(a.timers.at(-1).ms,2000);
  a.timers.at(-1).fn();await tick();
  a.sockets[1].open();
  assert.equal(a.instance.status().attempt,1);
  assert.equal(a.timers.at(-1).ms,120000);
  a.timers.at(-1).fn();
  assert.equal(a.instance.status().attempt,0);
  assert.equal(a.instance.status().status,'connected');
  await a.instance.shutdown();
  assert.equal(a.stats().images,0);
  assert.equal(a.stats().logouts,0);
});

test('repeated badSession backs off across restarts and short opens',async()=>{
  const history=[];
  const a=simulate(history);
  await a.instance.resume();
  a.sockets[0].open();
  a.sockets[0].close(500);
  const pending=a.timers.at(-1);
  await a.instance.shutdown();
  pending.fn();await tick();
  assert.equal(a.sockets.length,1);
  const b=simulate(history);
  await b.instance.resume();
  assert.equal(b.instance.status().attempt,1);
  assert.equal(b.sockets.length,0);
  for(const ms of [4000,8000,null]){
    b.timers.at(-1).fn();await tick();
    if(ms!==4000)b.sockets.at(-1).open();
    b.sockets.at(-1).close(500);
    if(ms)assert.equal(b.timers.at(-1).ms,ms);
  }
  assert.equal(b.instance.status().status,'reconnecting');
  assert.equal(b.timers.at(-1).ms,16000);
  assert.equal(b.sockets.length,3);
  assert.ok(b.rows.has('creds'));
  await b.instance.shutdown();
  assert.equal(b.stats().logouts,0);
  assert.equal(b.stats().images,0);
});

for(const code of [401,411]){
  test('invalid '+code+' suspends retries across deployments and preserves credentials',async()=>{
    const history=[];
    const a=simulate(history);
    await a.instance.resume();
    a.sockets[0].open();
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
    assert.deepEqual(old.ev.eventNames(),[]);
    const retry=a.timers.at(-1);
    assert.equal(retry.ms,ms);
    retry.fn();await tick();
    stable.fn();old.close(500);old.ev.emit('creds.update',{});
    assert.equal(a.instance.status().status,'reconnecting');
  }
  a.sockets.at(-1).close(503);
  assert.equal(a.instance.status().status,'reconnecting');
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
  assert.equal(a.instance.status().status,'reconnecting');
  assert.equal(a.sockets.length,2);
  assert.deepEqual(a.stats(),{ended:1,logouts:0,images:0});
  await a.instance.shutdown();
});

test('no socket without ownership, no QR on automatic recovery, no stale retry on shutdown',async()=>{
  const busy=simulate([],{claim:async()=>null});
  await busy.instance.resume();
  await busy.instance.shutdown();busy.timers.at(-1).fn();await tick();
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
  await assert.rejects(auth.close(),/offline/);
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
  assert.ok(a.timers.every(timer=>timer.cancelled));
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

test('maintenance blocks resume, user connect and reset before owner or auth access',async t=>{
  const prior=process.env.BAILEYS_AUTO_RESUME;
  t.after(()=>{if(prior===undefined)delete process.env.BAILEYS_AUTO_RESUME;else process.env.BAILEYS_AUTO_RESUME=prior;});
  process.env.BAILEYS_AUTO_RESUME=' FALSE ';
  let claims=0;
  const a=simulate([],{claim:async()=>{claims++;return null;}});
  await a.instance.resume();await a.instance.connect();
  await assert.rejects(a.instance.disconnect(),{status:409});
  assert.equal(claims,0);
  assert.equal(a.instance.status().paused,true);
  assert.ok(a.rows.has('creds'));
  await a.instance.shutdown();
});

test('recovery is single flight and remains blocked on restart until stable',async()=>{
  const history=[{status:'invalid',attempt:3}];
  const a=simulate(history);
  await a.instance.resume();
  const actions=await Promise.allSettled(Array.from({length:12},()=>a.instance.retrySaved()));
  assert.equal(actions.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(a.sockets.length,1);
  a.sockets[0].open();
  await a.instance.shutdown();
  const b=simulate(history);
  await b.instance.resume();
  assert.equal(b.instance.status().status,'invalid');
  assert.equal(b.instance.status().attempt,3);
  await assert.rejects(b.instance.retrySaved(),{status:429});
  assert.equal(b.sockets.length,0);
  await b.instance.shutdown();
});

test('watchdog stops a stalled socket, blocks manual bypass and retains backoff across restart',async()=>{
  const history=[];
  const a=simulate(history);
  await a.instance.resume();
  a.timers.at(-1).fn();
  assert.equal(a.stats().ended,1);
  assert.equal(a.instance.status().attempt,1);
  await a.instance.connect();
  assert.equal(a.sockets.length,1);
  await a.instance.shutdown();
  const b=simulate(history);
  await b.instance.resume();
  assert.equal(b.sockets.length,0);
  assert.equal(b.instance.status().attempt,1);
  assert.ok(b.timers.some(t=>t.ms<=2000&&!t.cancelled));
  await b.instance.shutdown();
});

test('a deployment during a long outage retains capped backoff',async()=>{
  const a=simulate([{status:'reconnecting',attempt:8,retryAt:null}]);
  await a.instance.resume();
  assert.equal(a.sockets.length,0);
  assert.equal(a.instance.status().status,'reconnecting');
  assert.equal(a.timers.at(-1).ms,60000);
  await a.instance.connect();assert.equal(a.sockets.length,0);
  await a.instance.shutdown();
});

test('a hung version query expires; its late response cannot create a socket',async()=>{
  let finish;
  const a=simulate([],{latest:()=>new Promise(resolve=>{finish=resolve;})});
  const pending=a.instance.resume();
  await tick();
  a.timers[0].fn();
  await pending;
  finish({version:[2,3000,1]});await tick();
  assert.equal(a.sockets.length,0);
  assert.equal(a.instance.status().attempt,1);
  await a.instance.shutdown();
});

test('journal write failure fails closed without recursive retries',async()=>{
  let records=0;
  const a=simulate([],{claim:async()=>({history:[],record:async()=>{records++;throw Error('db');},release:async()=>{}})});
  await a.instance.resume();
  assert.equal(a.instance.status().status,'reconnecting');
  assert.equal(a.sockets.length,0);
  assert.equal(records,1);
  await a.instance.shutdown();
});

test('shutdown waits for socket end, final credentials and key writes before releasing ownership',async()=>{
  const steps=[];
  const ev=new EventEmitter();
  let finish;
  const a=simulate([],{
    claim:async()=>({history:[],record:async()=>{},release:async()=>steps.push('release')}),
    makeSocket:()=>({ev,end:async()=>{ev.emit('creds.update',{registered:true});steps.push('end');}}),
    loadAuth:async()=>({state:{creds:{me:{id:'test'}}},
      saveCreds:async()=>steps.push('creds'),
      close:async()=>{await new Promise(resolve=>{finish=resolve;});steps.push('flush');}})
  });
  await a.instance.resume();
  const pending=a.instance.shutdown();
  await tick();
  assert.deepEqual(steps,['creds','end']);
  finish();await pending;
  assert.deepEqual(steps,['creds','end','flush','release']);
});

test('a session switch during typing stops delivery before sendMessage',async()=>{
  const calls=[];
  await assert.rejects(sendWithTyping({
    sendPresenceUpdate:async()=>{},sendMessage:async()=>calls.push('sent')
  },'68999999999','synthetic',{wait:async()=>{},beforeSend:async()=>{throw Error('lost');}}),{uncertain:false});
  assert.deepEqual(calls,[]);
});

test('outbound queue stays serial and spaces sends after reconnect',async()=>{
  let now=10000;
  const times=[];
  const a=simulate([],{
    clock:()=>now,sleep:async ms=>{now+=ms;},
    deliver:async(socket,number,text,{beforeSend})=>{await beforeSend();times.push(now);return {sid:'synthetic'};}
  });
  await a.instance.resume();
  a.sockets[0].open();
  await a.instance.send('68999999999','test');
  a.sockets[0].close(408);
  a.timers.at(-1).fn();await tick();
  a.sockets[1].open();
  await Promise.all(Array.from({length:3},()=>a.instance.send('68999999999','test')));
  assert.deepEqual(times,[10000,13000,16000,19000]);
  await a.instance.shutdown();
});

test('WhatsApp HTTP guards reject expired, inactive, cross-origin and insufficient role sessions',async t=>{
  const {default:express}=await import('express');
  const {registerAuth,adminGuard}=await import('./auth.js');
  const app=express();
  let session;
  const db={session:{findUnique:async()=>session}};
  app.use(express.json());
  registerAuth(app,db);
  registerBaileys(app,adminGuard(db,['ROOT','ADMIN']),adminGuard(db));
  const retry=baileys.retrySaved;
  let called=0;
  baileys.retrySaved=async()=>{called++;return {status:'connecting'};};
  const server=app.listen(0,'127.0.0.1');
  t.after(()=>{baileys.retrySaved=retry;server.closeAllConnections();server.close();});
  await new Promise(resolve=>server.once('listening',resolve));
  const call=async(path,method='POST',origin)=> (await fetch(
    'http://127.0.0.1:'+server.address().port+'/api/admin/whatsapp/baileys'+path,
    {method,headers:{Cookie:'bogea_session=synthetic',...(origin?{Origin:origin}:{})}}
  )).status;
  assert.equal(await call('','GET'),401);
  session={user:{active:true,role:'ROOT'},expiresAt:new Date(0)};
  assert.equal(await call('/retry-saved'),401);
  session.expiresAt=new Date(Date.now()+60000);
  session.user.active=false;
  assert.equal(await call('/retry-saved'),401);
  session.user.active=true;
  assert.equal(await call('/retry-saved','POST','https://untrusted.invalid'),403);
  session.user.role='CLIENT';
  assert.equal(await call('','GET'),403);
  assert.equal(await call('/connect'),403);
  assert.equal(await call('/pairing'),403);
  session.user.role='MANAGER';
  assert.equal(await call('/retry-saved'),403);
  assert.equal(await call('/message'),403);
  assert.equal(await call('','DELETE'),403);
  assert.equal(called,0);
  session.user.role='ADMIN';
  assert.equal(await call('/retry-saved'),200);
  assert.equal(called,1);
});

test('linked session retries 500 on startup and recovers after a long outage without pairing',async()=>{
  const a=simulate([],{random:()=>0});
  await a.instance.resume();
  for(const reason of [500,408,428,503,515,408,408,408,408,408,408]){
    const old=a.sockets.at(-1);
    old.close(reason);
    const retry=a.timers.at(-1);
    assert.ok(retry.ms<=48000);
    assert.equal(a.instance.status().phase,'reconnecting');
    retry.fn();await tick();
  }
  a.sockets.at(-1).open();
  assert.equal(a.instance.status().phase,'connected');
  assert.equal(a.stats().images,0);
  assert.equal(a.instance.status().reconnects,1);
  await a.instance.shutdown();
});

test('presence is optional, LID is preserved and async persistence errors keep their cause',async()=>{
  const failure=Error('synthetic');
  let count=0;
  const socket={
    onWhatsApp:async()=>[{exists:true,jid:'12345@lid'}],
    sendPresenceUpdate:async()=>{throw Error('unavailable');},
    sendMessage:async jid=>{assert.equal(jid,'12345@lid');count++;return {key:{id:'m'}};}
  };
  await assert.rejects(sendWithTyping(socket,'68999999999','test',{wait:async()=>{},onSent:async()=>{throw failure;}}),
    e=>e.submitted&&e.cause===failure&&e.uncertain);
  assert.equal(count,1);
  assert.throws(()=>whatsappNumber('abc68999999999'));
});

test('transient database failure retries the same credentials snapshot',async()=>{
  const {db,rows}=memoryDb();
  const auth=await databaseAuth(db);
  let attempts=0;
  db.$transaction=async work=>{
    if(!attempts++)throw Object.assign(Error('timeout'),{code:'P1001'});
    return work(db);
  };
  auth.state.creds.registered=true;
  const pending=auth.saveCreds();
  auth.state.creds.registered=false;
  await pending;
  assert.equal(decryptAuth(rows.get('creds').encrypted).registered,true);
  assert.equal(attempts,2);
  await auth.close();
});

test('SIGTERM during reconnect drains once and leaves no active retry',async()=>{
  const a=simulate();
  await a.instance.resume();
  a.sockets[0].open();
  a.sockets[0].close(428);
  const retry=a.timers.at(-1);
  const signals=new EventEmitter();
  let drains=0;
  const stop=installShutdown(async()=>{drains++;await a.instance.shutdown();},signals);
  signals.emit('SIGTERM');
  signals.emit('SIGTERM');
  await tick();
  assert.equal(drains,1);
  await stop();
  retry.fn();await tick();
  assert.equal(a.sockets.length,1);
  assert.equal(a.stats().logouts,0);
  assert.equal(a.instance.status().phase,'stopping');
});

test('a disconnect during submission leaves an unknown outcome and never retries the message',async()=>{
  const a=simulate([],{deliver:(socket,to,text,options)=>sendWithTyping(socket,to,text,{...options,wait:async()=>{}})});
  await a.instance.resume();
  const socket=a.sockets[0];
  socket.open();
  let sends=0;
  socket.sendMessage=async()=>{sends++;socket.close(408);throw Error('transport');};
  await assert.rejects(a.instance.send('68999999999','synthetic'),{uncertain:true});
  a.timers.at(-1).fn();await tick();
  a.sockets.at(-1).open();
  assert.equal(a.instance.status().lastSend.status,'uncertain');
  assert.equal(sends,1);
  await a.instance.shutdown();
});
