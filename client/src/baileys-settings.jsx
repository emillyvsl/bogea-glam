import React,{useEffect,useState} from 'react';
import {api,send} from './api';
import {showError,showSuccess,confirmAction} from './alerts';

const labels={disconnected:'Desconectado',connecting:'Conectando…',reconnecting:'Reconectando…',qr:'Aguardando pareamento',invalid:'Sessão inválida',failed:'Falha na conexão',connected:'Conectado'};
export default function BaileysSettings({root=false}){
  const [data,setData]=useState(null),[busy,setBusy]=useState(false),[phone,setPhone]=useState(''),[loadError,setLoadError]=useState('');
  const operation=React.useRef(null);
  const stamp=value=>value?new Date(value).toLocaleString('pt-BR',{timeZone:'America/Rio_Branco'}):'sem registro';
  const [destination,setDestination]=useState(''),[text,setText]=useState(''),[result,setResult]=useState('');
  async function load(){setData(await api('/admin/whatsapp/baileys'));setLoadError('');}
  useEffect(()=>{
    let active=true;
    const refresh=()=>api('/admin/whatsapp/baileys').then(result=>{if(active){setData(result);setLoadError('');}}).catch(e=>{if(active)setLoadError(e.message);});
    refresh();const timer=setInterval(refresh,4000);return()=>{active=false;clearInterval(timer);};
  },[]);
  const inProgress=React.useRef(false);
  async function action(work){if(inProgress.current)return;inProgress.current=true;setBusy(true);try{await work();await load();}catch(e){showError(e.message);}finally{inProgress.current=false;setBusy(false);}}
  if(!data)return <section className="baileys-settings"><h3>WhatsApp com Baileys</h3>{loadError?<><p className="notice" role="alert">Não foi possível consultar a conexão. Confira se o backend foi atualizado. {loadError}</p><button type="button" className="outline-button" onClick={()=>load().catch(e=>setLoadError(e.message))}>Tentar novamente</button></>:<p>Carregando conexão do WhatsApp…</p>}</section>;
  const coolingDown=data.manualAfter&&new Date(data.manualAfter).getTime()>Date.now();
  const setup=data.setup||{},ready=!data.paused&&data.configured&&setup.databaseReady!==false,connected=data.status==='connected';
  const pending=[
    [setup.providerSelected??data.configured,'Selecionar Baileys no servidor','Defina WHATSAPP_PROVIDER=baileys e reinicie o backend.'],
    [setup.keyConfigured??data.configured,'Configurar chave de sessão','Defina BAILEYS_AUTH_ENCRYPTION_KEY com uma chave de 64 caracteres hexadecimais.'],
    [setup.databaseReady!==false,'Preparar o banco','Aplique a migração e gere o Prisma no backend.'],
    [connected,'Vincular o WhatsApp do salão','Clique em conectar e use o QR ou o código pelo telefone.']
  ];
  return <section className="baileys-settings"><header><h3>WhatsApp com Baileys</h3><span role="status">{labels[data.status]||data.status}{data.number?` · +${data.number}`:''}</span></header>
    <p role="status">Saúde operacional · {({healthy:'Saudável',degraded:'Degradada',unhealthy:'Falhas graves',unknown:'Sem evidência recente'})[data.health]||'Em avaliação'}</p>
    {root&&data.signalWindow&&<p>Janela atual de {Math.floor(data.signalWindow.windowMs/1000)} s · Bad MAC {data.signalWindow.badMac} · Falhas de descriptografia {data.signalWindow.decryptFailures} · IDs afetados {data.signalWindow.uniqueAffected}{data.signalWindow.uniqueCapped?'+':''} · Pedidos de recuperação {data.signalWindow.retries}</p>}
    {data.status==='reconnecting'&&<p role="status">WhatsApp temporariamente desconectado. Reconexão automática em andamento.</p>}
    <p>Última conexão {stamp(data.lastOpen)} · Última queda {stamp(data.lastClose?.at)} {data.lastClose?.reason} {data.lastClose?.code}</p>
    <p>{connected&&<>Conectado há {Math.floor(data.uptimeMs/60000)} min · </>}Tentativas {data.attempt??0} · Avisos na fila {data.pending??'—'}</p>
    {data.lastClose?.code===401&&data.status==='invalid'&&<p>O WhatsApp encerrou o vínculo. É necessária uma nova autenticação.</p>}
    {data.paused&&<p role="status">Conexões pausadas no servidor para manutenção.</p>}
    {coolingDown&&!connected&&<p role="status">Aguarde até {new Date(data.manualAfter).toLocaleTimeString('pt-BR',{timeZone:'America/Rio_Branco'})} para tentar novamente.</p>}
    {root&&!data.paused&&!connected&&!['invalid','reconnecting','connecting'].includes(data.status)&&<div className="baileys-checklist"><h4>O que falta para conectar</h4><ol>{pending.map(([done,title,help])=><li key={title} className={done?'complete':''}><strong>{done?'✓ ':''}{title}</strong>{!done&&<small>{help}</small>}</li>)}</ol>
    {!ready&&<details><summary>Como configurar no servidor</summary><p>Configure o provedor e a chave no ambiente do backend. Aplique a migração, gere o Prisma e reinicie o serviço.</p><pre>WHATSAPP_PROVIDER=baileys{'\n'}BAILEYS_AUTH_ENCRYPTION_KEY=sua_chave_de_64_caracteres{'\n'}BAILEYS_TYPING_DELAY_MS=3000</pre><p>Para gerar a chave, execute no servidor:</p><pre>node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"</pre><p>Na raiz do projeto:</p><pre>npm run db:deploy{'\n'}npm --prefix server run db:generate</pre><small>Mantenha a chave privada e a mesma nos próximos deploys. No Windows, pare o backend antes de gerar o Prisma.</small></details>}</div>}
    {loadError&&<p className="notice" role="alert">{loadError}</p>}{data.error&&<p className="notice" role="alert">{data.error}</p>}
    {data.status==='invalid'&&<p>As mensagens pendentes continuam na fila. A sessão foi preservada. Antes de remover o vínculo, confira a chave do servidor e os dispositivos conectados no WhatsApp.</p>}
    {root&&data.status==='invalid'&&<button type="button" className="outline-button" disabled={busy||coolingDown||!ready} onClick={()=>action(async()=>{
      if(await confirmAction('Testar a sessão salva?','Use após conferir a configuração. O sistema tentará recuperar o vínculo sem apagar os dados nem gerar um QR Code.','Testar sessão'))await send('/admin/whatsapp/baileys/retry-saved',{});
    })}>Testar sessão salva</button>}
    {data.retryAt&&<p role="status">Tentativa {data.attempt} prevista para {new Date(data.retryAt).toLocaleTimeString('pt-BR',{timeZone:'America/Rio_Branco'})} (Rio Branco).</p>}
    {root&&data.history?.length>0&&<details className="baileys-checklist">
      <summary>Histórico da conexão · horário de Rio Branco</summary>
      <p>Desde o início desta instância, {data.signal?.badMac||0} erros Bad MAC e {data.signal?.decryptFailures||0} falhas de leitura de mensagens.</p>
      {data.history.map((event,index)=><div key={event.at+'-'+index}>
        <strong>{new Date(event.at).toLocaleString('pt-BR',{timeZone:'America/Rio_Branco'})} · {labels[event.status]||event.status}</strong>
        <p>{event.reason}{event.code!=null?' ('+event.code+')':''}{event.attempt?' · Tentativa '+event.attempt:''}</p>
        {!!(event.badMac||event.decryptFailures)&&<small>Bad MAC {event.badMac} · Falhas de leitura {event.decryptFailures}</small>}
      </div>)}
    </details>}
    {data.qr&&<div className="baileys-qr"><img src={data.qr} width="280" height="280" alt="QR code para conectar o WhatsApp do salão"/><p>No WhatsApp, abra Configurações → Dispositivos conectados → Conectar dispositivo e escaneie este código.</p></div>}
    {data.status==='qr'&&<form onSubmit={e=>{e.preventDefault();action(()=>send('/admin/whatsapp/baileys/pairing',{phone}));}}><label>Conectar pelo próprio telefone<input type="tel" required value={phone} onChange={e=>setPhone(e.target.value)} placeholder="55 + DDD + número do salão"/></label><button type="submit" className="outline-button" disabled={busy}>Gerar código de conexão</button></form>}
    {data.code&&<div className="baileys-pairing"><strong>{data.code}</strong><p>No WhatsApp, escolha conectar dispositivo usando número de telefone e digite este código.</p></div>}
    <div className="google-actions"><button type="button" className="gold-button" disabled={busy||coolingDown||!ready||['connected','connecting','reconnecting','qr','invalid'].includes(data.status)} onClick={()=>action(()=>send('/admin/whatsapp/baileys/connect',{}))}>Conectar WhatsApp</button>
    {root&&!data.paused&&data.status!=='disconnected'&&<button type="button" className="outline-button" disabled={busy} onClick={()=>action(async()=>{if(await confirmAction('Desconectar WhatsApp?','Esta ação remove as credenciais salvas. Será necessário autorizar um novo pareamento. As mensagens pendentes continuarão na fila.','Desconectar'))await send('/admin/whatsapp/baileys',{},'DELETE');})}>Desconectar</button>}</div>
    {root&&<><form className="baileys-message" onSubmit={e=>{e.preventDefault();setResult('');action(async()=>{const response=await send('/admin/whatsapp/baileys/message',{phone:destination,text,operationId:operation.current??=crypto.randomUUID()});operation.current=null;setResult(response.message);showSuccess('Mensagem aceita pelo Baileys.');});}}>
      <h3>Enviar mensagem</h3><p>{connected?'Escolha o destino e escreva sua mensagem.':'Conecte o WhatsApp acima para liberar o envio.'}</p>
      <fieldset disabled={busy||!connected||!ready}><label>WhatsApp de destino<input type="tel" required autoComplete="tel" value={destination} onChange={e=>{operation.current=null;setDestination(e.target.value);}} placeholder="(68) 99999-9999"/></label><label>Mensagem<textarea required rows={5} maxLength={2000} value={text} onChange={e=>{operation.current=null;setText(e.target.value);}} placeholder="Escreva a mensagem para a cliente…"/></label><small>{text.length}/2000 caracteres · Digitando por {data.typingDelayMs/1000} segundos antes do envio.</small><button className="gold-button" disabled={!text.trim()}>{busy?'Enviando…':'Enviar pelo WhatsApp'}</button></fieldset>
      {result&&<p role="status">{result}</p>}
    </form><p className="baileys-privacy">Sem respostas automáticas nem marcação de mensagens como lidas.</p>
    {root&&data.recentDispatches?.length>0&&<details><summary>Últimas atualizações de envio</summary>
      {data.recentDispatches.map(({at,state},index)=><p key={index}>{stamp(at)} · {({accepted:'Submetida',server_ack:'Confirmada pelo servidor',delivered:'Entregue',read:'Lida',failed:'Falha',uncertain:'Resultado desconhecido'})[state]}</p>)}
    </details>}
    {data.lastSend&&<div className="baileys-checklist" role="status"><strong>Último envio · destino {data.lastSend.destination}</strong><p>{({sending:'Preparando e enviando…',accepted:'Aceita pelo Baileys. Aguardando confirmação do WhatsApp.',server_ack:'Recebida pelo servidor do WhatsApp. Aguardando entrega ao telefone.',read:'Leitura confirmada.',delivered:'Entrega confirmada pelo WhatsApp.',failed:'Falha no envio.',uncertain:'Envio inconclusivo. Confira o destino antes de repetir.'})[data.lastSend.status]}</p>{data.lastSend.error&&<p>{data.lastSend.error}</p>}{['accepted','server_ack'].includes(data.lastSend.status)&&<small>Se a mensagem não chegar, confira se o número de destino está correto e se o telefone está conectado à internet.</small>}</div>}
    </>}
    {!root&&!ready&&<p role="status">A conexão precisa ser preparada pelo administrador root.</p>}
  </section>;
}
