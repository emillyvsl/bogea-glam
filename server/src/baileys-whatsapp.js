import {reserve,receipt} from './baileys-dispatch.js';
import {isRoot} from './auth.js';
import makeWASocket, {
  Browsers,generateMessageIDV2,
  DisconnectReason,
  fetchLatestWaWebVersion,
} from '@whiskeysockets/baileys';
import {monitorSignal} from './baileys-health.js';
import {classify,diagnosticLog} from './baileys-diagnostics.js';
import {retryCache} from './baileys-retries.js';
import QRCode from 'qrcode';
import {prisma} from './db.js';
import {baileysConfigured,databaseAuth} from './baileys-auth.js';
import {sendWithTyping,typingDelay,whatsappNumber} from './baileys-send.js';
import {acquireOwner} from './baileys-owner.js';
import {protectSignalLogs,signalCounts} from './signal-log-privacy.js';

protectSignalLogs();

const instance=process.env.RAILWAY_REPLICA_ID||crypto.randomUUID();
const MANUAL_INTERVAL=60000;
const CONNECT_DEADLINE=45000;
const paused=()=>String(process.env.BAILEYS_AUTO_RESUME??'true').trim().toLowerCase()!=='true';
const conflict=(message,status=409)=>Object.assign(new Error(message),{status});
const ATTENTION='Sessão requer verificação. Reconexão automática suspensa. O administrador deve verificar os dispositivos vinculados e a configuração da sessão.';
const TEMPORARY=new Set([408,428,503,515]);
export function createBaileys({
  db=prisma,makeSocket=makeWASocket,loadAuth=databaseAuth,claim=acquireOwner,
  random=Math.random,latest=fetchLatestWaWebVersion,qrImage=value=>QRCode.toDataURL(value,{width:280,margin:2}),
  later=setTimeout,cancel=clearTimeout,counts=signalCounts,
  deliver=sendWithTyping,clock=Date.now,sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
}={}){
  let watchdog=null,recoveryRequired=false,lastManualAt=null,nextSend=0,brokenJournal=false;
  let socket=null,auth=null,starting=null,retry=null,stable=null,owner=null,ownerToken=null;
  let status='disconnected',error=null,attempt=0,qr=null,code=null,retryAt=null;
  let generation=0,shutdown=false,closing=null,history=[],journal=Promise.resolve();
  let sends=Promise.resolve(),pairing=null,cleanup=Promise.resolve(),lastPairAt=0,lastSend=null;
  const diagnostics=diagnosticLog(()=>({instance,sha,socketId,status,attempt,held:!!owner}),clock);
  const {report}=diagnostics;
  const monitor=monitorSignal(counts,clock,report);
  const retryCounters=retryCache(clock);
  const sha=/^[a-f0-9]{7,64}$/i.test(process.env.RAILWAY_GIT_COMMIT_SHA||'')?process.env.RAILWAY_GIT_COMMIT_SHA:null;
  let activeListeners=0,badSessions=0;
  let baseline={...counts},metricsTimer=null;
  let socketId=0,pending=null,receiptErrors=0;
  const receipts=new Set();
  let detach=null;
  let lastOpen=null,lastClose=null,lastSaved=null,downSince=null,recoveryMs=null,reconnects=0;
  const telemetry=()=>({sha,activeListeners,activeSockets:Number(!!socket),badSessions,
    health:['failed','invalid'].includes(status)?'unhealthy':monitor.health(status==='connected',!!owner),...monitor.metrics(),instance,pending,socketId,lastOpen,lastClose,lastSaved,recoveryMs,reconnects,
    held:!!owner,uptimeMs:lastOpen&&status==='connected'?Date.now()-lastOpen:0});
  const outgoing=new Map();
  function remember(message){
    if(!message?.key?.id||!message.message)return;
    outgoing.set(message.key.id,{message:message.message,remoteJid:message.key.remoteJid,time:Date.now()});
    for(const [id,item] of outgoing)if(Date.now()-item.time>3600000||outgoing.size>100)outgoing.delete(id);
  }
  const snapshot=()=>({...telemetry(),signalWindow:monitor.sample(),phase:shutdown||closing?'stopping':status==='qr'?'authentication_required':status==='invalid'?'session_invalid':status,configured:baileysConfigured(),status,qr,code,error,lastSend,attempt,retryAt,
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
  function record(reason,number=null,interval=undefined){
    const target=owner;
    if(status==='invalid')recoveryRequired=true;
    const event={...telemetry(),interval,at:new Date(),status,reason,code:number,attempt,retryAt,recoveryRequired,lastManualAt,
      badMac:counts.badMac-baseline.badMac,decryptFailures:counts.decryptFailures-baseline.decryptFailures};
    baseline={...counts};
    history=[event,...history].slice(0,40);
    console.info('[baileys]',JSON.stringify(event));
    if(target&&!brokenJournal)journal=journal.then(async()=>{
      if(owner===target&&!brokenJournal)await target.record(event);
    }).catch(err=>{
      if(owner!==target||brokenJournal)return;
      brokenJournal=true;
      report('postgres.journal',err);
      if(!['invalid','failed'].includes(status)&&!shutdown&&!closing){
        const token=ownerToken;
        lost(token);
        cleanup=Promise.all([cleanup,target.release().catch(()=>{})]);
      }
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
    detach?.();detach=null;
    socket=auth=qr=code=pairing=null;
    if(store)cleanup=Promise.all([cleanup,store.close()]).then(()=>{},()=>{
      error='Falha ao finalizar gravações da sessão.';
      if(status!=='invalid'&&owner){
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
    const canResume=!['invalid','failed'].includes(status);
    if(status!=='invalid'){
      status='failed';error='Trava perdida. Envios suspensos.';
    }
    brokenJournal=false;
    if(canResume&&!shutdown&&!closing&&!recoveryRequired)temporary('Trava do banco perdida');
    else record('Trava do banco perdida');
    endTransport(old,true);
  }
  function schedule(delay){
    const expected=generation;
    cancel(retry);
    status='reconnecting';error=null;
    retryAt=new Date(Date.now()+delay);
    retry=timer(()=>{
      if(expected!==generation||shutdown||closing)return;
      if(!retry)return;
      retry=null;
      start(false).catch(()=>{});
    },delay);
  }
  function temporary(reason,number=null){
    if(recoveryRequired){halt('invalid',ATTENTION,reason,number);return;}
    attempt=Math.min(1000000,attempt+1);
    const base=number===515&&attempt===1?250:Math.min(60000,2000*2**Math.min(5,attempt-1));
    schedule(Math.round(base*(0.8+random()*0.4)));
    record(reason,number);
  }
  async function takeOwnership(){
    if(owner)return true;
    const token=ownerToken={};
    const acquired=await claim((stage,err)=>{
      if(token===ownerToken)report(stage||'lock.lost',err);
      lost(token);
    });
    if(!acquired)return false;
    if(token!==ownerToken){await acquired.release();return false;}
    owner=acquired;
    brokenJournal=false;
    history=acquired.history;
    badSessions=acquired.badSessions??0;
    if(acquired.badSessions==null){
      for(const event of history){
        if(event.reason==='Transporte aberto por 2 minutos'||event.reason==='Desconexão manual autorizada')break;
        if(event.code===500)badSessions++;
      }
    }
    lastOpen??=history.find(e=>e.reason==='Conexão aberta')?.at||null;
    const recent=history.find(e=>e.code!=null);
    if(recent&&!lastClose)lastClose={at:recent.at,reason:recent.reason,code:recent.code};
    const previous=history[0];
    attempt=Math.max(attempt,previous?.attempt||0);
    lastManualAt=previous?.lastManualAt?new Date(previous.lastManualAt):null;
    recoveryRequired=previous?.status==='invalid'||!!previous?.recoveryRequired;
    if(recoveryRequired){
      status='invalid';error=ATTENTION;
    }else if(previous?.status==='failed'){
      status='failed';error='Reconexão suspensa. Verifique o histórico e tente manualmente.';
    }
    metricsTimer=setInterval(()=>{
      diagnostics.flush();
      if(db.notification)db.notification.count({where:{status:'Na fila'}}).then(count=>{
        if(pending!==count||receiptErrors){
          console.info('[baileys]',JSON.stringify({at:new Date(),instance,pending:count,receiptErrors}));
          receiptErrors=0;pending=count;
        }
      }).catch(err=>{pending=null;report('postgres.queue_count',err);});
      if(socket?.ws?.isOpen===false&&status==='connected'){
        lastClose={at:new Date(),reason:'Transporte fechado',code:428};
        downSince??=Date.now();
        endTransport(stopSocket(),true);
        temporary(lastClose.reason,428);
      }
      const interval=monitor.rotate();
      if(interval.badMac||interval.decryptFailures||interval.envelopes||interval.retries||interval.writesFailed||interval.limits||interval.mappingErrors){
        record('Resumo de falhas de mensagens',null,interval);
      }else if(status==='connected')console.info('[baileys]',JSON.stringify({...telemetry(),at:new Date(),interval}));
    },60000);
    metricsTimer.unref();
    return true;
  }
  function attach(current,store,manual,epoch){
    const active=()=>epoch===generation&&socket===current&&!shutdown&&!closing;
    const handlers=[];
    function listen(event,handler){
      current.ev.on(event,handler);
      handlers.push([event,handler]);activeListeners++;
    }
    detach=()=>{activeListeners=0;for(const [event,handler] of handlers)current.ev.off(event,handler);};
    let qrSequence=0;
    listen('messages.update',updates=>{
      if(!active())return;
      for(const {key,update} of updates){
        if(!key?.id||key.fromMe!==true||typeof update.status!=='number')continue;
        const state=['failed',null,'server_ack','delivered','read','read'][update.status];
        if(!state)continue;
        if(db.$executeRaw){
          const task=receipt(db,key.id,state).catch(err=>{
            receiptErrors++;report('postgres.delivery_receipt',err);
          }).finally(()=>receipts.delete(task));
          receipts.add(task);
        }
        if(update.status>=2&&(lastSend?.sid===key.id||outgoing.has(key.id)))monitor.confirmed();
        if(lastSend?.sid!==key.id||lastSend.status==='read')continue;
        if(lastSend.status==='delivered'&&state!=='read')continue;
        if(lastSend.status==='failed'&&state==='server_ack')continue;
        lastSend={...lastSend,status:state};
      }
    });
    listen('creds.update',patch=>{
      if(epoch!==generation||socket!==current)return;
      Object.assign(store.state.creds,patch);
      store.saveCreds().then(()=>{if(active())lastSaved=new Date();}).catch(()=>{if(active())halt('failed','Falha ao salvar credenciais. Verifique o banco.');});
    });
    listen('connection.update',update=>{
      if(epoch!==generation||socket!==current)return;
      if(!active()){
        const code=update.lastDisconnect?.error?.output?.statusCode;
        if(update.connection==='close'&&[401,411].includes(code)){
          status='invalid';error=ATTENTION;record(DisconnectReason[code],code);
        }
        return;
      }
      if(update.connection==='close'){
        const cause=update.lastDisconnect?.error;
        const raw=cause?.output?.statusCode;
        const reason=Number.isInteger(raw)&&raw>=100&&raw<=999?raw:null;
        const name=reason===408?'connectionLost/timedOut':DisconnectReason[reason]||'Conexão fechada sem código';
        lastClose={at:new Date(),reason:name,code:reason,transportCode:classify(cause).code,activeMs:status==='connected'&&lastOpen?Date.now()-lastOpen:0};
        downSince??=Date.now();
        const waiting=status==='qr';
        // Reuse the persisted retry count. A short-lived open must not replenish it.
        const retryBadSession=reason===500&&!recoveryRequired&&store.state.creds.me?.id;
        const previous=stopSocket();
        if(previous.ws&&!previous.ws.isClosed)endTransport(previous);
        if(retryBadSession&&++badSessions>5){
          status='failed';error='Código 500 repetido. Verifique a sessão e a persistência antes de tentar novamente.';
          record('Limite de recuperação para badSession',reason);
        }else if(retryBadSession){
          temporary('badSession: nova tentativa com a sessão salva',reason);
        }else if(recoveryRequired||[401,500,411].includes(reason)){
          status='invalid';error=reason===401?'Vínculo encerrado pelo WhatsApp. Nova autenticação necessária.':ATTENTION;record(name,reason);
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
        monitor.opened();lastOpen=new Date();
        if(downSince!=null){recoveryMs=Date.now()-downSince;downSince=null;reconnects++;}
        record('Conexão aberta');
        stable=timer(()=>{
          if(!active())return;
          attempt=0;badSessions=0;recoveryRequired=false;record('Transporte aberto por 2 minutos');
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
    let stage='socket.cleanup';
    try{
      await cleanup;
      if(!active())return;
      stage='lock.acquire';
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
      stage='auth.lookup';
      if(!manual&&!await db.baileysAuth.findUnique({where:{id:'creds'},select:{id:true}})){
        const orphaned=recoveryRequired||await db.baileysAuth.count?.();
        if(active()&&orphaned)halt('invalid',ATTENTION,'Credenciais ausentes ou incompletas');
        else if(active()){status='disconnected';record('Sem credenciais salvas');}
        return;
      }
      if(!active())return;
      stage='auth.load';
      const store=await loadAuth(db,(err,operation)=>{
        if(active())report(err.invalidAuth?'auth.decode':operation||'auth.write',err);
        if(active()&&!err.invalidAuth)monitor.failed();
        if(active())halt(err.invalidAuth?'invalid':'failed',err.invalidAuth?ATTENTION:'Falha ao persistir a sessão. Verifique o banco.',err.invalidAuth?'Chaves ilegíveis':'Falha de gravação');
      },owner.fence,()=>{if(active())monitor.persisted();},(op,err)=>{if(active())report(op,err);});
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
      stage='web.version';
      const waWeb=await latest({signal:AbortSignal.timeout(8000)});
      if(waWeb.error&&active())report(stage,waWeb.error);
      if(!active())return;
      stage='lock.verify';
      await owner.verify?.();
      if(!active())return;
      stage='socket.create';
      socketId=epoch;
      socket=makeSocket({auth:store.state,version:waWeb.version,logger:monitor.logger(active),
        msgRetryCounterCache:retryCounters,
        browser:Browsers.ubuntu('Chrome'),markOnlineOnConnect:false,syncFullHistory:false,
        shouldSyncHistoryMessage:()=>false,connectTimeoutMs:20000,defaultQueryTimeoutMs:20000,
        getMessage:async key=>{
          if(!active()||key.fromMe===false)return;
          const item=outgoing.get(key.id);
          if(!item||item.remoteJid!==key.remoteJid||Date.now()-item.time>3600000)return;
          return item.message;
        }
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
      report(stage,err);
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
      await Promise.allSettled([...receipts]);
      if(permanent){
        if(!owner)throw new Error('Trava da sessão indisponível.');
        const held=owner;
        await held.verify?.();
        await db.$transaction(async tx=>{
          await tx.baileysAuth.deleteMany({});
          await held.fence?.(tx);
        });
        recoveryRequired=false;lastManualAt=null;badSessions=0;
        status='disconnected';error=null;attempt=0;
        outgoing.clear();retryCounters.flushAll();lastSend=null;
        record('Desconexão manual autorizada');
      }else{
        clearInterval(metricsTimer);
        diagnostics.flush();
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
    send(to,text,operation){
      const run=async()=>{
        if(status!=='connected'||!socket||socket.ws?.isOpen===false||closing||shutdown)throw Object.assign(new Error('WhatsApp desconectado. Reconecte no gerenciador.'),{uncertain:false,offline:true,status:503});
        const source=socket;
        const wait=nextSend-clock();
        if(wait>0)await sleep(wait);
        if(socket!==source||status!=='connected'||closing||shutdown)throw Object.assign(new Error('Envio suspenso.'),{offline:true,uncertain:false,status:503});
        nextSend=clock()+3000;
        const state={status:'sending',startedAt:new Date().toISOString(),destination:'…'+whatsappNumber(to).slice(-4)};
        lastSend=state;
        const channel=socket;
        const messageId=operation?generateMessageIDV2(channel.user?.id):undefined;
        const verify=async()=>{
          await owner?.verify?.();
          if(!owner||closing||shutdown||channel.ws?.isOpen===false||socket!==channel||status!=='connected')throw new Error('Conexão substituída.');
        };
        try{
          const result=await deliver(channel,to,text,{messageId,report,beforeSend:async()=>{
            await verify();
            if(operation){
              await reserve(db,operation,messageId);
              try{await verify();}
              catch(error){
                await db.$executeRaw`DELETE FROM baileys_dispatch WHERE operation=${operation} AND sid=${messageId} AND state='uncertain'`;
                throw error;
              }
              lastSend={...state,sid:messageId};
            }
          },onSent:async message=>{
            remember(message);
            if(lastSend?.status==='sending')lastSend={...state,status:'accepted',sid:message.key.id};
            if(operation)await receipt(db,messageId,'accepted');
          }});
          return result;
        }catch(error){if(!error.uncertain&&socket!==channel)error.offline=true;if(lastSend?.status==='sending')lastSend={...lastSend,status:error.uncertain?'uncertain':'failed',error:error.message};throw error;}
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
export function operationKey(req){
  const key=req.body?.operationId??req.get?.('Idempotency-Key');
  if(typeof key!=='string'||!/^[a-zA-Z0-9_-]{16,80}$/.test(key))throw conflict('Informe uma chave de operação válida.',400);
  return key;
}
export function registerBaileys(app,requireRoot,requireManagement=requireRoot){
  const publicStatus=state=>({status:state.status,health:state.health,phase:state.phase,lastOpen:state.lastOpen,lastClose:state.lastClose,attempt:state.attempt,retryAt:state.retryAt,uptimeMs:state.uptimeMs,pending:state.pending,paused:state.paused,manualAfter:state.manualAfter,number:state.number,qr:state.qr,code:state.code,configured:state.configured,...(state.status==='invalid'?{error:ATTENTION}:{})});
  const present=(req,state)=>isRoot(req.user)?state:publicStatus(state);
  app.get('/api/admin/whatsapp/baileys',requireManagement,async(req,res)=>{
    const state=baileys.status(),setup=await baileysReadiness();
    if(state.pending==null)state.pending=await prisma.notification.count({where:{status:'Na fila'}}).catch(()=>null);
    if(isRoot(req.user)&&setup.databaseReady){
      state.recentDispatches=await prisma.$queryRaw`SELECT state,updated_at AS "at" FROM baileys_dispatch ORDER BY updated_at DESC LIMIT 5`.catch(()=>null);
    }
    res.json(isRoot(req.user)?{...state,setup}:{...publicStatus(state),setup:{databaseReady:setup.databaseReady}});
  });
  app.post('/api/admin/whatsapp/baileys/message',requireRoot,async(req,res)=>{
    const text=typeof req.body?.text==='string'?req.body.text.trim():'';
    if(!text||text.length>2000)return res.status(400).json({error:'Escreva uma mensagem de até 2.000 caracteres.'});
    if(!baileysConfigured()||baileys.status().status!=='connected')return res.status(409).json({error:'Conecte o WhatsApp pelo Baileys antes de enviar.'});
    whatsappNumber(req.body.phone);
    const key=operationKey(req);
    const result=await baileys.send(req.body.phone,text,'manual:'+key);
    res.json({...result,message:'Mensagem aceita pelo Baileys. Confira o recebimento no destino.'});
  });
  app.post('/api/admin/whatsapp/baileys/retry-saved',requireRoot,async(_req,res)=>res.json(await baileys.retrySaved()));
  app.post('/api/admin/whatsapp/baileys/connect',requireManagement,async(req,res)=>res.json(present(req,await baileys.connect())));
  app.post('/api/admin/whatsapp/baileys/pairing',requireManagement,async(req,res)=>res.json(present(req,await baileys.pairingCode(req.body.phone))));
  app.delete('/api/admin/whatsapp/baileys',requireRoot,async(_req,res)=>{await baileys.disconnect();res.json({ok:true});});
}
