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
import {protectSignalLogs} from './signal-log-privacy.js';

protectSignalLogs();

export function createBaileys({db=prisma,makeSocket=makeWASocket,loadAuth=databaseAuth,qrImage=value=>QRCode.toDataURL(value,{width:280,margin:2})}={}){
  let socket=null,auth=null,starting=null,retry=null,stopped=false,qr=null,code=null,status='disconnected',error=null,attempt=0;
  let sends=Promise.resolve(),pairing=null,cleanup=Promise.resolve(),lastPairAt=0;
  let lastSend=null;
  // Only our own outgoing messages are cached, for protocol-requested retries.
  const outgoing=new Map();
  function remember(message){
    if(!message?.key?.id||!message.message)return;
    outgoing.set(message.key.id,{message:message.message,time:Date.now()});
    for(const [id,item] of outgoing)if(Date.now()-item.time>3600000||outgoing.size>100)outgoing.delete(id);
  }
  const snapshot=()=>({configured:baileysConfigured(),status,qr,code,error,lastSend,typingDelayMs:typingDelay(),number:socket?.user?.id?.split(':')[0]?.split('@')[0]||null});
  const fail=()=>{error='Não foi possível conectar o WhatsApp. Tente reconectar.';};
  async function connect(){
    if(!baileysConfigured())throw new Error('Ative o Baileys e configure a chave de criptografia no servidor.');
    if(starting)return starting;
    if(socket)return snapshot();
    stopped=false;clearTimeout(retry);status='connecting';error=null;
    starting=(async()=>{
      await cleanup;
      auth=await loadAuth(db);
      const store=auth;
      const waWeb = await fetchLatestWaWebVersion({
        signal: AbortSignal.timeout(8000),
      });
      console.info('[baileys] versão WhatsApp Web', {
        origem: waWeb.isLatest ? 'consulta ao WhatsApp' : 'padrão do pacote',
        versao: waWeb.version.join('.'),
      });
      const current=makeSocket({auth:store.state,version:waWeb.version,logger:pino({level:'silent'}),browser:Browsers.ubuntu('Chrome'),markOnlineOnConnect:false,syncFullHistory:false,shouldSyncHistoryMessage:()=>false,connectTimeoutMs:20000,defaultQueryTimeoutMs:20000,
        getMessage:async key=>{const item=outgoing.get(key.id);return item&&Date.now()-item.time<=3600000?item.message:undefined;}
      });
      socket=current;
      // Delivery status only, restricted to our own most recent outgoing ID.
      // Never read update.message, consume incoming chats or call readMessages.
      current.ev.on('messages.update',updates=>{
        if(socket!==current)return;
        for(const {key,update} of updates){
          if(!lastSend?.sid||key.id!==lastSend.sid||key.fromMe!==true||typeof update.status!=='number')continue;
          if(update.status>=3)lastSend={...lastSend,status:'delivered'};
          else if(update.status===2&&lastSend.status!=='delivered')lastSend={...lastSend,status:'server_ack'};
          else if(update.status===0&&lastSend.status!=='delivered')lastSend={...lastSend,status:'failed',error:'O WhatsApp informou falha no envio.'};
        }
      });
      current.ev.on('creds.update',()=>store.saveCreds().catch(()=>{fail();current.end(new Error('Falha ao salvar sessão.'));}));
      current.ev.on('connection.update',update=>{
        if(socket!==current||stopped)return;
        if(update.qr){
          status='qr';
          qrImage(update.qr).then(value=>{if(socket===current&&status==='qr')qr=value;}).catch(fail);
        }
        if(update.connection==='open'){status='connected';qr=null;code=null;error=null;attempt=0;}
        if(update.connection==='close'){
          socket=null;qr=null;code=null;status='disconnected';
          const reason=update.lastDisconnect?.error?.output?.statusCode;
          console.warn('[baileys] conexão fechada', {
            statusCode: reason ?? null,
            motivo: DisconnectReason[reason] ?? 'sem código',
            tentativasAnteriores: attempt,
          });
          cleanup=store.close();
          if(reason===DisconnectReason.loggedOut){
            stopped=true;error='Sessão encerrada no WhatsApp. Conecte novamente.';
            cleanup=cleanup.then(()=>db.baileysAuth.deleteMany({}));
          }else if(reason===DisconnectReason.connectionReplaced){stopped=true;error='A conexão foi substituída. Use apenas uma instância do Baileys.';}
          else if(attempt++<8){status='reconnecting';retry=setTimeout(()=>connect().catch(fail),Math.min(30000,1000*2**attempt));retry.unref?.();}
          else fail();
          cleanup=cleanup.catch(fail);
        }
      });
      return snapshot();
    })();
    try{return await starting;}catch(e){
      console.error('[baileys] falha ao iniciar conexão', {
        tipo: e?.name,
        codigo: e?.code,
      });
      status='disconnected';fail();throw new Error(error);
    }finally{starting=null;}
  }
  async function disconnect(){
    stopped=true;clearTimeout(retry);
    if(starting)await starting.catch(()=>{});
    const current=socket;socket=null;
    if(current){try{await current.logout();}catch{current.end(new Error('Desconectado pelo gerenciador.'));}}
    if(auth)await auth.close();
    await cleanup;
    await db.baileysAuth.deleteMany({});
    status='disconnected';qr=null;code=null;error=null;
    outgoing.clear();lastSend=null;
  }
  return {
    status:snapshot,connect,disconnect,
    async resume(){if(baileysConfigured()&&await db.baileysAuth.findUnique({where:{id:'creds'}}))await connect();},
    async pairingCode(phone){
      if(pairing)return pairing;
      if(status!=='qr'||!socket)throw new Error('Clique em conectar e aguarde antes de gerar o código.');
      if(Date.now()-lastPairAt<60000)throw new Error('Aguarde um minuto para gerar outro código.');
      const current=socket,number=whatsappNumber(phone);
      lastPairAt=Date.now();
      pairing=(async()=>{code=await current.requestPairingCode(number);qr=null;return snapshot();})();
      try{return await pairing;}finally{pairing=null;}
    },
    send(to,text){
      const run=async()=>{
        if(status!=='connected'||!socket)throw Object.assign(new Error('WhatsApp desconectado. Reconecte no gerenciador.'),{uncertain:false});
        const state={status:'sending',startedAt:new Date().toISOString(),destination:'…'+whatsappNumber(to).slice(-4)};
        lastSend=state;
        try{
          const result=await sendWithTyping(socket,to,text,{onSent:message=>{remember(message);lastSend={...state,status:'accepted',sid:message.key.id};}});
          return result;
        }catch(error){lastSend={...state,status:error.uncertain?'uncertain':'failed',error:error.message};throw error;}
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
  const publicStatus=state=>({status:state.status,number:state.number,qr:state.qr,code:state.code,configured:state.configured});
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
  app.post('/api/admin/whatsapp/baileys/connect',requireManagement,async(req,res)=>res.json(present(req,await baileys.connect())));
  app.post('/api/admin/whatsapp/baileys/pairing',requireManagement,async(req,res)=>res.json(present(req,await baileys.pairingCode(req.body.phone))));
  app.delete('/api/admin/whatsapp/baileys',requireRoot,async(_req,res)=>{await baileys.disconnect();res.json({ok:true});});
}
