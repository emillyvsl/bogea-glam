import {isRoot} from './auth.js';
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestWaWebVersion,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import {prisma} from './db.js';
import {baileysConfigured,databaseAuth} from './baileys-auth.js';
import {sendWithTyping,typingDelay,whatsappNumber} from './baileys-send.js';
import {acquireOwner} from './baileys-owner.js';
import {protectSignalLogs,signalCounts} from './signal-log-privacy.js';

protectSignalLogs();

const MAX_RETRIES=8;
const BAD_SESSION_LIMIT=3;
const MANUAL_INTERVAL=60000;
const CONNECT_DEADLINE=45000;
const paused=()=>String(process.env.BAILEYS_AUTO_RESUME??'true').trim().toLowerCase()!=='true';
const conflict=(message,status=409)=>Object.assign(new Error(message),{status});
const ATTENTION='Sessão inválida. Reconexão automática suspensa. O administrador deve verificar os dispositivos vinculados e a configuração da sessão.';
const TEMPORARY=new Set([408,428,503,515]);
export function createBaileys({
  db=prisma,makeSocket=makeWASocket,loadAuth=databaseAuth,claim=acquireOwner,
  latest=fetchLatestWaWebVersion,qrImage=value=>QRCode.toDataURL(value,{width:280,margin:2}),
  later=setTimeout,cancel=clearTimeout,counts=signalCounts,
  deliver=sendWithTyping,clock=Date.now,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
}={}){
  let watchdog=null,recoveryRequired=false,lastManualAt=null,nextSend=0,brokenJournal=false;
  let socket=null,auth=null,starting=null,retry=null,stable=null,owner=null,ownerToken=null;
  let status='disconnected',error=null,attempt=0,qr=null,code=null,retryAt=null;
  let generation=0,shutdown=false,closing=null,history=[],journal=Promise.resolve();
  let sends=Promise.resolve(),pairing=null,cleanup=Promise.resolve(),lastPairAt=0,lastSend=null;
  let baseline={...counts},metricsTimer=null;
  const outgoing=new Map();
  function remember(message){
    if(!message?.key?.id||!message.message)return;
    outgoing.set(message.key.id,{message:message.message,time:Date.now()});
    for(const [id,item] of outgoing)if(Date.now()-item.time>3600000||outgoing.size>100)outgoing.delete(id);
  }
  const snapshot=()=>({configured:baileysConfigured(),status,qr,code,error,lastSend,attempt,retryAt,
    paused:paused(),manualAfter:lastManualAt?new Date(+lastManualAt+MANUAL_INTERVAL):null,history:history.slice(0,30),signal:{...counts},typingDelayMs:typingDelay(),
    number:socket?.user?.id?.split(':')[0]?.split('@')[0]||null});
  function timer(callback,ms){
    const handle=later(callback,ms);
    handle.unref?.();
    return handle;
  }
  function clearTimers(){
    cancel(retry);cancel(stable);cancel(watchdog);watchdog=null;
    retry=stable=retryAt=null;
  }
  function record(reason,number=null){
    const target=owner;
    if(status==='invalid')recoveryRequired=true;
    const event={at:new Date(),status,reason,code:number,attempt,retryAt,recoveryRequired,lastManualAt,
      badMac:counts.badMac-baseline.badMac,decryptFailures:counts.decryptFailures-baseline.decryptFailures};
    baseline={...counts};
    history=[event,...history].slice(0,40);
    console.info('[baileys]',JSON.stringify(event));
    if(target&&!brokenJournal)journal=journal.then(async()=>{
      if(owner===target&&!brokenJournal)await target.record(event);
    }).catch(()=>{
      if(owner!==target||brokenJournal)return;
      brokenJournal=true;
      console.error('[baileys] Histórico indisponível. Retomada suspensa.');
      if(status!=='invalid'&&!shutdown&&!closing)halt('failed','Falha ao gravar histórico no banco.');
    });
    return journal;
  }
  function endTransport(old,force=false){
    if(!old)return;
    // Stop all callbacks before closing. Baileys.end is asynchronous.
    if(force)old.ws?.socket?.terminate?.();
    const ended=Promise.resolve(old.end?.(undefined)).catch(()=>{
      old.ws?.socket?.terminate?.();
    });
    cleanup=Promise.all([cleanup,ended]);
  }
  function stopSocket(){
    ++generation;
    clearTimers();
    const old=socket,store=auth;
    socket=auth=qr=code=pairing=null;
    if(store)cleanup=Promise.all([cleanup,store.close()]).then(()=>{},()=>{
      error='Falha ao finalizar gravações da sessão.';
      if(status!=='invalid'){
        clearTimers();status='failed';record('Falha ao persistir alterações pendentes');
      }
    });
    return old;
  }
  function halt(state,message,reason=message,number=null){
    const old=stopSocket();
    status=state;error=message;
    if(owner)record(reason,number);
    endTransport(old,true);
  }
  function lost(token){
    if(token!==ownerToken)return;
    ownerToken=owner=null;
    clearInterval(metricsTimer);
    const old=stopSocket();
    if(status!=='invalid'){
      status='failed';error='Perda da trava de sessão no banco. Verifique a conexão antes de tentar novamente.';
    }
    record('Trava do banco perdida');
    endTransport(old,true);
  }
  function schedule(delay){
    const expected=generation;
    status='reconnecting';
    retryAt=new Date(Date.now()+delay);
    retry=timer(()=>{
      if(expected!==generation||shutdown||closing)return;
      retry=null;
      start(false).catch(()=>{});
    },delay);
  }
  function temporary(reason,number=null){
    if(recoveryRequired){halt('invalid',ATTENTION,reason,number);return;}
    if(attempt>=MAX_RETRIES){
      lastManualAt=new Date();
      halt('failed','Limite de reconexões atingido. Verifique a conexão e tente manualmente.',reason,number);
      return;
    }
    attempt++;
    schedule(Math.min(60000,2000*2**(attempt-1)));
    record(reason,number);
  }
  async function takeOwnership(){
    if(owner)return true;
    const token=ownerToken={};
    const acquired=await claim(()=>lost(token));
    if(!acquired)return false;
    if(token!==ownerToken){await acquired.release();return false;}
    owner=acquired;
    brokenJournal=false;
    history=acquired.history;
    const previous=history[0];
    attempt=previous?.attempt||0;
    lastManualAt=previous?.lastManualAt?new Date(previous.lastManualAt):null;
    recoveryRequired=previous?.status==='invalid'||!!previous?.recoveryRequired;
    if(recoveryRequired){
      status='invalid';error=ATTENTION;
    }else if(previous?.status==='failed'){
      status='failed';error='Reconexão suspensa. Verifique o histórico e tente manualmente.';
    }
    metricsTimer=setInterval(()=>{
      if(baseline.badMac!==counts.badMac||baseline.decryptFailures!==counts.decryptFailures)record('Resumo de falhas de mensagens');
    },60000);
    metricsTimer.unref();
    return true;
  }
  function attach(current,store,manual,epoch){
    const active=()=>epoch===generation&&socket===current&&!shutdown&&!closing;
    let qrSequence=0;
    current.ev.on('messages.update',updates=>{
      if(!active())return;
      for(const {key,update} of updates){
        if(!lastSend?.sid||key.id!==lastSend.sid||key.fromMe!==true||typeof update.status!=='number')continue;
        if(update.status>=3)lastSend={...lastSend,status:'delivered'};
        else if(update.status===2&&lastSend.status!=='delivered')lastSend={...lastSend,status:'server_ack'};
        else if(update.status===0&&lastSend.status!=='delivered')lastSend={...lastSend,status:'failed',error:'O WhatsApp informou falha no envio.'};
      }
    });
    current.ev.on('creds.update',patch=>{
      if(epoch!==generation||socket!==current)return;
      Object.assign(store.state.creds,patch);
      store.saveCreds().catch(()=>{if(active())halt('failed','Falha ao salvar credenciais. Verifique o banco.');});
    });
    current.ev.on('connection.update',update=>{
      if(epoch!==generation||socket!==current)return;
      if(!active()){
        const code=update.lastDisconnect?.error?.output?.statusCode;
        if(update.connection==='close'&&[401,411,500].includes(code)){
          status='invalid';error=ATTENTION;record(DisconnectReason[code],code);
        }
        return;
      }
      if(update.connection==='close'){
        const raw=update.lastDisconnect?.error?.output?.statusCode;
        const reason=Number.isInteger(raw)&&raw>=100&&raw<=999?raw:null;
        const name=DisconnectReason[reason]||'Conexão fechada sem código';
        const waiting=status==='qr';
        // Reuse the persisted retry count. A short-lived open must not replenish it.
        const retryBadSession=reason===500&&!recoveryRequired&&store.state.creds.me?.id&&
          (status==='connected'||status==='reconnecting')&&attempt<BAD_SESSION_LIMIT;
        stopSocket();
        if(retryBadSession){
          temporary('badSession: nova tentativa com a sessão salva',reason);
        }else if(recoveryRequired||[401,500,411].includes(reason)){
          status='invalid';error=ATTENTION;record(name,reason);
        }else if(reason===440||reason===403){
          status='failed';error=reason===440?'Conexão substituída. Verifique outras instâncias.':'Conexão recusada pelo WhatsApp.';
          record(name,reason);
        }else if(waiting&&reason!==515){
          status='disconnected';error='Pareamento interrompido. Clique em conectar para tentar novamente.';record(name,reason);
        }else if(reason==null||TEMPORARY.has(reason))temporary(name,reason);
        else{status='failed';error='Conexão interrompida. Verifique o histórico.';record(name,reason);}
        return;
      }
      if(update.connection==='open'){
        if(status==='connected')return;
        cancel(watchdog);watchdog=null;
        status='connected';qr=code=error=null;
        record('Conexão aberta');
        stable=timer(()=>{
          if(!active())return;
          attempt=0;recoveryRequired=false;record('Conexão estável por 2 minutos');
        },120000);
      }else if(update.qr){
        if(!manual||store.state.creds.me?.id||status==='connected'){
          halt('invalid',ATTENTION,'Novo pareamento solicitado pelo WhatsApp');
          return;
        }
        cancel(watchdog);watchdog=null;
        if(status!=='qr'){status='qr';record('Aguardando pareamento');}
        const sequence=++qrSequence;
        qrImage(update.qr).then(value=>{
          if(active()&&status==='qr'&&sequence===qrSequence&&!code)qr=value;
        }).catch(()=>{if(active()&&status==='qr')halt('failed','Erro ao preparar pareamento.');});
      }
    });
  }
  async function open(manual){
    const epoch=++generation;
    clearTimers();
    const active=()=>epoch===generation&&!closing&&!shutdown;
    const acquiredBefore=!!owner;
    try{
      await cleanup;
      if(!active())return;
      if(!await takeOwnership()){
        if(active())temporary('Outra instância mantém a sessão');
        return;
      }
      if(!active()||status==='invalid'||(!manual&&status==='failed'))return;
      if(!acquiredBefore&&history[0]?.retryAt){
        const remaining=new Date(history[0].retryAt).getTime()-Date.now();
        if(remaining>0){schedule(Math.min(60000,remaining));return;}
      }
      if(!acquiredBefore&&attempt>0&&!history[0]?.retryAt&&status!=='failed'){
        // A deployment interrupted an actual retry. Do not repeat it for free.
        temporary('Reconexão interrompida durante reinicialização');
        return;
      }
      if(manual){
        if(lastManualAt&&Date.now()-lastManualAt.getTime()<MANUAL_INTERVAL){
          throw conflict('Aguarde um minuto antes de tentar novamente.',429);
        }
        lastManualAt=new Date();
        if(status==='failed')attempt=0;
      }
      error=null;
      if(!manual&&!await db.baileysAuth.findUnique({where:{id:'creds'},select:{id:true}})){
        const orphaned=recoveryRequired||await db.baileysAuth.count?.();
        if(active()&&orphaned)halt('invalid',ATTENTION,'Credenciais ausentes ou incompletas');
        else if(active()){status='disconnected';record('Sem credenciais salvas');}
        return;
      }
      if(!active())return;
      const store=await loadAuth(db,err=>{
        if(active())halt(err.invalidAuth?'invalid':'failed',err.invalidAuth?ATTENTION:'Falha ao persistir a sessão. Verifique o banco.',err.invalidAuth?'Chaves ilegíveis':'Falha de gravação');
      },owner.fence);
      if(!active()){await store.close();return;}
      auth=store;
      const creds=store.state.creds;
      if(store.saved===false&&db.baileysAuth.count&&await db.baileysAuth.count()>0){
        if(active())halt('invalid',ATTENTION,'Chaves existentes sem credenciais correspondentes');
        return;
      }
      if(!active())return;
      if(!creds.me?.id&&!manual){
        halt('invalid',ATTENTION,'Credenciais sem vínculo. Pareamento manual necessário.');
        return;
      }
      status=manual||!attempt?'connecting':'reconnecting';
      record(manual?'Conexão solicitada no painel':attempt?'Tentativa de reconexão':'Retomando sessão salva');
      await journal;
      if(!active()||brokenJournal)return;
      const waWeb=await latest({signal:AbortSignal.timeout(8000)});
      if(!active())return;
      await owner.verify?.();
      if(!active())return;
      socket=makeSocket({auth:store.state,version:waWeb.version,logger:pino({level:'silent'}),
        browser:Browsers.ubuntu('Chrome'),markOnlineOnConnect:false,syncFullHistory:false,
        shouldSyncHistoryMessage:()=>false,connectTimeoutMs:20000,defaultQueryTimeoutMs:20000,
        getMessage:async key=>{const item=outgoing.get(key.id);return item&&Date.now()-item.time<=3600000?item.message:undefined;}
      });
      attach(socket,store,manual,epoch);
      watchdog=timer(()=>{
        if(!active()||!socket||!['connecting','reconnecting'].includes(status))return;
        const old=stopSocket();
        endTransport(old,true);
        temporary('Prazo de abertura da conexão excedido',408);
      },CONNECT_DEADLINE);
    }catch(err){
      if(!active())return;
      if(err.status===429)throw err;
      if(err.invalidAuth){halt('invalid',ATTENTION,'Credenciais ilegíveis. Confira a chave configurada.');return;}
      const old=stopSocket();
      endTransport(old,true);
      temporary('Falha ao iniciar conexão');
    }
  }
  async function start(manual){
    if(paused()||shutdown||closing||socket||retry||brokenJournal||status==='invalid'||(!manual&&status==='failed'))return snapshot();
    if(!baileysConfigured()){
      if(manual)throw new Error('Ative o Baileys e configure a chave de criptografia no servidor.');
      return snapshot();
    }
    if(starting)return starting;
    const pending=open(manual);
    const expected=generation;
    let deadline;
    // Also bound startup when the DB, auth loader or version query never resolves.
    const timeout=new Promise(resolve=>{
      deadline=timer(()=>{
        if(expected===generation&&!shutdown&&!closing){
          if(!owner)ownerToken=null;
          const old=stopSocket();
          endTransport(old,true);
          temporary('Prazo de inicialização excedido',408);
        }
        resolve();
      },CONNECT_DEADLINE);
    });
    starting=Promise.race([pending,timeout]).then(snapshot).finally(()=>cancel(deadline));
    try{return await starting;}finally{starting=null;}
  }
  async function close(permanent){
    if(permanent&&(paused()||shutdown||starting||closing))throw conflict('Operação indisponível durante a transição.');
    if(!permanent)shutdown=true;
    if(closing){
      await closing.catch(()=>{});
      if(owner&&!permanent)return close(false);
      return;
    }
    closing=(async()=>{
      const pendingRetry=retryAt;
      clearTimers();
      await starting?.catch(()=>{});
      if(permanent&&!owner&&!await takeOwnership())throw new Error('Outra instância controla a sessão.');
      await sends;
      const current=socket;
      if(permanent&&current){
        try{await current.logout();}catch{await current.end?.(undefined);}
      }else await current?.end?.(undefined);
      stopSocket();
      await cleanup;
      if(permanent){
        if(!owner)throw new Error('Trava da sessão indisponível.');
        const held=owner;
        await held.verify?.();
        await db.$transaction(async tx=>{
          await tx.baileysAuth.deleteMany({});
          await held.fence?.(tx);
        });
        recoveryRequired=false;lastManualAt=null;
        status='disconnected';error=null;attempt=0;
        outgoing.clear();lastSend=null;
        record('Desconexão manual autorizada');
      }else{
        clearInterval(metricsTimer);
        if(owner){
          if(recoveryRequired)status='invalid';
          else if(status!=='failed')status='disconnected';
          if(status==='disconnected'&&pendingRetry)retryAt=pendingRetry;
          record('Encerramento do servidor sem logout');
          await journal;
          const held=owner;
          ownerToken=owner=null;
          await held?.release();
        }
      }
      await journal;
    })();
    try{await closing;}finally{closing=null;}
  }
  return {
    status:snapshot,connect:()=>start(true),resume:()=>start(false),
    disconnect:()=>close(true),shutdown:()=>close(false),
    async retrySaved(){
      if(lastManualAt&&Date.now()-lastManualAt.getTime()<MANUAL_INTERVAL)throw conflict('Aguarde um minuto antes de testar novamente.',429);
      if(paused()||brokenJournal||status!=='invalid'||!owner||closing||shutdown||starting)throw conflict('A sessão salva não está disponível para recuperação nesta instância.');
      status='connecting';
      lastManualAt=new Date();
      error=null;
      record('Revalidação da sessão autorizada pelo administrador');
      return start(false);
    },
    async pairingCode(phone){
      if(pairing)return pairing;
      if(status!=='qr'||!socket)throw new Error('Clique em conectar e aguarde antes de gerar o código.');
      if(Date.now()-lastPairAt<60000)throw new Error('Aguarde um minuto para gerar outro código.');
      const current=socket,number=whatsappNumber(phone);
      lastPairAt=Date.now();
      const request=current.requestPairingCode(number).then(value=>{
        if(socket===current&&status==='qr'){code=value;qr=null;}
        return snapshot();
      });
      pairing=request;
      try{return await request;}finally{if(pairing===request)pairing=null;}
    },
    send(to,text){
      const run=async()=>{
        if(status!=='connected'||!socket||closing||shutdown)throw Object.assign(new Error('WhatsApp desconectado. Reconecte no gerenciador.'),{uncertain:false,offline:true});
        const source=socket;
        const wait=nextSend-clock();
        if(wait>0)await sleep(wait);
        if(socket!==source||status!=='connected'||closing||shutdown)throw Object.assign(new Error('Envio suspenso.'),{offline:true,uncertain:false});
        nextSend=clock()+3000;
        const state={status:'sending',startedAt:new Date().toISOString(),destination:'…'+whatsappNumber(to).slice(-4)};
        lastSend=state;
        const channel=socket;
        try{
          const result=await deliver(channel,to,text,{beforeSend:async()=>{
            await owner?.verify?.();
            if(!owner||socket!==channel||status!=='connected')throw new Error('Conexão substituída.');
          },onSent:message=>{remember(message);lastSend={...state,status:'accepted',sid:message.key.id};}});
          return result;
        }catch(error){if(!error.uncertain&&socket!==channel)error.offline=true;lastSend={...state,status:error.uncertain?'uncertain':'failed',error:error.message};throw error;}
      };
      const result=sends.then(run);sends=result.catch(()=>{});return result;
    }
  };
}
export const baileys=createBaileys();

export async function baileysReadiness(db=prisma){
  const providerSelected=process.env.WHATSAPP_PROVIDER==='baileys';
  const keyConfigured=/^[a-f0-9]{64}$/i.test(process.env.BAILEYS_AUTH_ENCRYPTION_KEY||'');
  let databaseReady=false;
  try{await db.baileysAuth.findUnique({where:{id:'creds'},select:{id:true}});databaseReady=true;}catch{}
  return {providerSelected,keyConfigured,databaseReady};
}
export function registerBaileys(app,requireRoot,requireManagement=requireRoot){
  const publicStatus=state=>({status:state.status,paused:state.paused,manualAfter:state.manualAfter,number:state.number,qr:state.qr,code:state.code,configured:state.configured,...(state.status==='invalid'?{error:ATTENTION}:{})});
  const present=(req,state)=>isRoot(req.user)?state:publicStatus(state);
  app.get('/api/admin/whatsapp/baileys',requireManagement,async(req,res)=>{
    const state=baileys.status(),setup=await baileysReadiness();
    res.json(isRoot(req.user)?{...state,setup}:{...publicStatus(state),setup:{databaseReady:setup.databaseReady}});
  });
  app.post('/api/admin/whatsapp/baileys/message',requireRoot,async(req,res)=>{
    const text=typeof req.body.text==='string'?req.body.text.trim():'';
    if(!text||text.length>2000)return res.status(400).json({error:'Escreva uma mensagem de até 2.000 caracteres.'});
    if(!baileysConfigured()||baileys.status().status!=='connected')return res.status(409).json({error:'Conecte o WhatsApp pelo Baileys antes de enviar.'});
    const result=await baileys.send(req.body.phone,text);
    res.json({...result,message:'Mensagem aceita pelo Baileys. Confira o recebimento no destino.'});
  });
  app.post('/api/admin/whatsapp/baileys/retry-saved',requireRoot,async(_req,res)=>res.json(await baileys.retrySaved()));
  app.post('/api/admin/whatsapp/baileys/connect',requireManagement,async(req,res)=>res.json(present(req,await baileys.connect())));
  app.post('/api/admin/whatsapp/baileys/pairing',requireManagement,async(req,res)=>res.json(present(req,await baileys.pairingCode(req.body.phone))));
  app.delete('/api/admin/whatsapp/baileys',requireRoot,async(_req,res)=>{await baileys.disconnect();res.json({ok:true});});
}
