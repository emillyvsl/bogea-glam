import {setTimeout as sleep} from 'node:timers/promises';
export function typingDelay(){
  const value=Number(process.env.BAILEYS_TYPING_DELAY_MS??3000);
  return Number.isFinite(value)?Math.min(10000,Math.max(1000,value)):3000;
}
export function whatsappNumber(value){
  const digits=typeof value==='string'&&/^\+?[\d ().-]+$/.test(value.trim())?value.replace(/\D/g,''):'';
  const number=digits.length===10||digits.length===11?'55'+digits:digits;
  if(!/^[1-9]\d{11,14}$/.test(number))throw Object.assign(new Error('Informe DDI, DDD e número válidos.'),{uncertain:false,status:400});
  return number;
}
export async function sendWithTyping(socket,to,text,{messageId,delayMs=typingDelay(),wait=sleep,beforeSend=async()=>{},onSent=()=>{},report=()=>{}}={}){
  if(typeof text!=='string'||!text.trim()||text.length>2000)throw Object.assign(new Error('Mensagem inválida.'),{uncertain:false,status:400});
  const number=whatsappNumber(to);
  let jid=number+'@s.whatsapp.net';
  let attempted=false,stage='send.lookup';
  try{
    if(socket.onWhatsApp){
      const contacts=await socket.onWhatsApp(number);
      if(!Array.isArray(contacts))throw new Error('Consulta de destino indisponível.');
      const contact=contacts.find(value=>value.exists&&value.jid);
      if(!contact||!/^\d+(?::\d+)?@(s\.whatsapp\.net|lid)$/.test(contact.jid))throw Object.assign(new Error('Este número não foi encontrado no WhatsApp. Confira DDI, DDD e número.'),{invalidDestination:true});
      jid=contact.jid;
    }
    stage='send.typing';
    let composing=false;
    try{await socket.sendPresenceUpdate('composing',jid);composing=true;}catch(err){report('presence.composing',err);}
    try{await wait(delayMs);}
    finally{if(composing)try{await socket.sendPresenceUpdate('paused',jid);}catch(err){report('presence.paused',err);}}
    stage='send.preflight';
    if(socket.ws?.isOpen===false)throw new Error('Socket fechado.');
    await beforeSend();
    attempted=true;
    stage='send.outcome_unknown';
    const result=await socket.sendMessage(jid,{text},messageId?{messageId}:{});
    if(!result?.key?.id)throw new Error('Envio sem confirmação.');
    stage='send.submitted_persistence';
    try{await onSent(result);}
    catch(cause){throw Object.assign(new Error('Mensagem submetida, mas o registro falhou. Confira antes de repetir.',{cause}),{submitted:true,uncertain:true,status:502});}
    return {status:'Aceita pelo Baileys',sid:result.key.id};
  }catch(error){
    report(stage,error);
    if(error.duplicate||error.submitted)throw error;
    throw Object.assign(new Error(error.invalidDestination?error.message:attempted?'Resposta de envio desconhecida. Confira no WhatsApp antes de repetir.':'Não foi possível preparar o envio pelo Baileys. Confira a conexão e tente novamente.',{cause:error}),{uncertain:attempted,offline:!attempted&&!error.invalidDestination,status:attempted?502:error.invalidDestination?422:503});
  }
}
