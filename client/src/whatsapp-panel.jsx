import BaileysSettings from './baileys-settings';
import React,{useState} from 'react';
import {send} from './api';
import {showError,showSuccess} from './alerts';
const followUpLabels={
  'followup-look':'Avaliação · Maquiagem e penteado (24h)',
  'followup-hair':'Avaliação · Selagem e mechas (7 dias)',
  'followup-selagem':'Retoque · Selagem (3 meses)',
  'followup-mechas':'Retoque · Mechas (4 meses)'
};
export default function WhatsAppPanel({workspace,save,root=false}){
  const [phone,setPhone]=useState(''),[busy,setBusy]=useState(false),[result,setResult]=useState('');
  const baileys=workspace.integrations.whatsappProvider==='baileys';
  const meta=workspace.integrations.whatsappProvider==='meta';
  const test=async event=>{
    event.preventDefault();setBusy(true);setResult('');
    try{const data=await send('/admin/notifications/test',{phone});setResult(data.message);showSuccess(baileys?'Mensagem aceita pelo Baileys.':'Solicitação aceita pela Meta.');}
    catch(error){setResult(error.message);showError(error.message);}
    finally{setBusy(false);}
  };
  if(!root)return <section className="editor"><BaileysSettings root={false}/></section>;
  return <section className="editor"><BaileysSettings root={root}/>{!baileys&&workspace.confirmationDraft&&<section className="final-whatsapp-preview"><h3>Modelo para o cliente final</h3><p>Exemplo em português. O modelo <strong>{workspace.confirmationDraft.name}</strong> precisa ser cadastrado e aprovado na Meta antes de ser ativado para envio.</p><pre>{workspace.confirmationDraft.text}</pre><small>Os dados serão preenchidos com o atendimento e os valores reais.</small></section>}{workspace.integrations.whatsappDemo&&<p className="manual-whatsapp-demo">Modo de teste: as confirmações usam o modelo de demonstração em inglês da Meta.</p>}<p>Integração selecionada: <strong>{baileys?'Baileys':meta?'WhatsApp da Meta':'Twilio'}</strong>. Confirmações automáticas: {workspace.integrations.whatsapp?'configuradas':baileys?'aguardando configuração da sessão':'aguardando credenciais e modelo de confirmação'}. Executor periódico: {workspace.integrations.reminders?'ativado enquanto o servidor estiver rodando':'desativado'}.</p>{meta&&<form className="whatsapp-test-form" onSubmit={test}><h3>Enviar mensagem de teste</h3>{meta&&<p>O número precisa estar autorizado no painel da Meta ao usar um remetente de teste. A aceitação pela API não comprova entrega ou leitura.</p>}<label>WhatsApp de destino<input type="tel" required value={phone} onChange={e=>setPhone(e.target.value)} placeholder="DDD + número ou DDI + DDD + número"/></label><button className="gold-button" disabled={busy}>{busy?'Enviando…':baileys?'Enviar teste pelo WhatsApp':'Enviar teste pela Meta'}</button>{result&&<p role="status">{result}</p>}</form>}<p>Links manuais abrem uma conversa; você ainda precisa enviar a mensagem.</p><button className="outline-button" onClick={()=>save('/admin/notifications/run',{})}>Processar fila agora</button>{workspace.notifications.map(n=><article className="appointment" key={n.id}><span>#{n.bookingId} · {followUpLabels[n.kind]||n.kind} · {n.status}<small>{new Date(n.scheduledAt).toLocaleString('pt-BR',{timeZone:'America/Rio_Branco'})}</small></span>{followUpLabels[n.kind]&&<p>{n.body}</p>}<span>{n.error||n.sid}</span></article>)}</section>;
}
