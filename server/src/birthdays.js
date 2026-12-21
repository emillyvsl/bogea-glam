import {prisma} from './db.js';
import {localNow,validDate} from './scheduling.js';
import {baileys} from './baileys-whatsapp.js';

export function validateBirthDate(value,today=localNow().date){
  if(!validDate(value)||value>today||value<'1900-01-01')throw Object.assign(new Error('Informe uma data de nascimento válida, sem datas futuras.'),{status:400});
  return new Date(value+'T00:00:00Z');
}
export function contactAliases(booking){
  let digits=String(booking.whatsapp||'').replace(/\D/g,'');
  if(digits.length===10||digits.length===11)digits='55'+digits;
  const email=String(booking.clientEmail||'').trim().toLowerCase();
  return [...(digits?['phone:'+digits]:[]),...(email?['email:'+email]:[])];
}
// Connected components also associate old contacts when a later booking changes one contact.
export function birthdayContacts(bookings){
  const groups=[];
  for(const booking of bookings.filter(b=>!b.isTest).sort((a,b)=>a.id-b.id)){
    const aliases=new Set(contactAliases(booking));
    const matching=groups.filter(g=>[...aliases].some(key=>g.aliases.has(key)));
    const group={aliases,bookings:[booking]};
    for(const old of matching){for(const key of old.aliases)aliases.add(key);group.bookings.push(...old.bookings);groups.splice(groups.indexOf(old),1);}
    groups.push(group);
  }
  return groups.map(g=>({...g,latest:g.bookings.sort((a,b)=>b.id-a.id)[0],birth:g.bookings.filter(b=>b.birthDate).sort((a,b)=>b.id-a.id)[0]?.birthDate}));
}
export const birthdayText=name=>`*Bogéa Glam | Feliz aniversário!* 🎉\n\nOi, ${name}! Hoje é o seu dia! Desejamos muita saúde, alegria e momentos especiais. Que seu novo ciclo seja cheio de realizações e beleza. ✨\n\nCom carinho, equipe Bogéa Glam 💛`;

export async function processBirthdays({db=prisma,now=new Date(),connected=()=>baileys.status().status==='connected',send=(...args)=>baileys.send(...args),provider=process.env.WHATSAPP_PROVIDER}={}){
  const local=localNow(now),year=Number(local.date.slice(0,4));
  if(provider!=='baileys'||!connected()||local.minute<9*60)return {processed:0};
  const bookings=await db.booking.findMany({where:{isTest:false},select:{id:true,clientName:true,whatsapp:true,clientEmail:true,birthDate:true,birthdayConsent:true,isTest:true}});
  let processed=0;
  for(const group of birthdayContacts(bookings)){
    const client=group.latest;
    if(!client.birthdayConsent||!group.birth||group.birth.toISOString().slice(5,10)!==local.date.slice(5))continue;
    const aliases=[...group.aliases],phone=contactAliases(client).find(key=>key.startsWith('phone:'))?.slice(6);
    if(!phone)continue;
    const entry=await db.$transaction(async tx=>{
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(5241, 2)`;
      const existing=await tx.birthdayGreeting.findFirst({where:{year,aliases:{hasSome:aliases}}});
      if(existing){
        if(existing.status!=='Na fila')return null;
        return tx.birthdayGreeting.update({where:{id:existing.id},data:{status:'Enviando',phone}});
      }
      return tx.birthdayGreeting.create({data:{year,aliases,phone}});
    });
    if(!entry)continue;
    try{
      const result=await send(phone,birthdayText(client.clientName),'birthday:'+entry.id);
      await db.birthdayGreeting.update({where:{id:entry.id},data:{status:result.status,sid:result.sid,error:null}});
      processed++;
    }catch(error){
      if(error.offline&&!error.uncertain){
        await db.birthdayGreeting.update({where:{id:entry.id},data:{status:'Na fila'}});
        break;
      }
      // Never repeat an ambiguous send, including after a process restart.
      await db.birthdayGreeting.update({where:{id:entry.id},data:{status:error.uncertain===false?'Falhou':'Inconclusiva',error:'Envio não concluído. Conferir no WhatsApp antes de qualquer novo envio.'}});
    }
  }
  return {processed};
}
