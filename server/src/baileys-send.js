import {setTimeout as sleep} from 'node:timers/promises';
export function typingDelay(){
  const value=Number(process.env.BAILEYS_TYPING_DELAY_MS??3000);
  return Number.isFinite(value)?Math.min(10000,Math.max(1000,value)):3000;
}
export function whatsappNumber(value){
  const digits=String(value||'').replace(/\D/g,'');
  const number=digits.length===10||digits.length===11?'55'+digits:digits;
  if(!/^\d{12,15}$/.test(number))throw Object.assign(new Error('Informe DDI, DDD e número válidos.'),{uncertain:false});
  return number;
}
export async function sendWithTyping(socket,to,text,{delayMs=typingDelay(),wait=sleep,beforeSend=async()=>{},onSent=()=>{}}={}){
  const number=whatsappNumber(to);
  let jid=number+'@s.whatsapp.net';
  let attempted=false;
  try{
    if(socket.onWhatsApp){
      const contacts=await socket.onWhatsApp(number);
      const contact=contacts?.find(value=>value.exists&&value.jid);
      if(!contact)throw Object.assign(new Error('Este número não foi encontrado no WhatsApp. Confira DDI, DDD e número.'),{invalidDestination:true});
      jid=contact.jid;
    }
    await socket.sendPresenceUpdate('composing',jid);
    await wait(delayMs);
    await socket.sendPresenceUpdate('paused',jid);
    await beforeSend();
    attempted=true;
    const result=await socket.sendMessage(jid,{text});
    if(!result?.key?.id)throw new Error('Envio sem confirmação.');
    onSent(result);
    return {status:'Aceita pelo Baileys',sid:result.key.id};
  }catch(error){
    throw Object.assign(new Error(error.invalidDestination?error.message:attempted?'Resposta de envio desconhecida. Confira no WhatsApp antes de repetir.':'Não foi possível preparar o envio pelo Baileys. Confira a conexão e tente novamente.'),{uncertain:attempted,status:attempted?502:422});
  }finally{
    await socket.sendPresenceUpdate('paused',jid).catch(()=>{});
  }
}
