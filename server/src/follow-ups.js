import {frontendOrigin} from './config.js';

export function retouchText(booking,service){
  const origin=new URL(frontendOrigin());
  const site=['localhost','127.0.0.1','[::1]'].includes(origin.hostname)?'https://bogeaglam.com.br':origin.origin;
  const link=new URL('/agendar',site);
  link.searchParams.set('busca',service);
  const name=booking.clientName.trim().split(/\s+/)[0];
  const message=service==='selagem'
    ?'Está chegando a hora do retoque de raiz da sua selagem.'
    :'Já faz quatro meses que fizemos suas mechas. Que tal agendar um retoque?';
  return `Oi, ${name}! Aqui é do Bogéa Glam. 💛 ${message}\n\nEscolha o melhor dia e horário para você pelo nosso site 👇\n${link.href}`;
}
const day=86400000;
const normalize=value=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
function servicesFor(booking){
  const names=booking.serviceNames.map(normalize).filter(name=>!/(curso|aula|teste|automaquiagem)/.test(name));
  return ['maquiagem','penteado','selagem','mechas'].filter(service=>
    names.some(name=>new RegExp('\\b'+(service==='maquiagem'?'(maquiagem|make)':service)+'\\b').test(name)));
}

// Work on the salon's calendar date before converting Rio Branco time to UTC.
function dueDate(booking,days,months=0){
  const date=new Date(booking.bookingDate);
  const originalDay=date.getUTCDate();
  date.setUTCMonth(date.getUTCMonth()+months,1);
  const last=new Date(Date.UTC(date.getUTCFullYear(),date.getUTCMonth()+1,0));
  date.setUTCDate(Math.min(originalDay,last.getUTCDate())+days);
  date.setUTCMinutes(booking.endMinute+300);
  return date;
}

export function followUpPlan(bookings){
  const visits=bookings.filter(b=>b.status==='Concluído'&&!b.isTest&&b.followUpConsent);
  if(!visits.length)return [];
  const services=new Set(visits.flatMap(servicesFor));
  const last=visits.reduce((a,b)=>a.endMinute>b.endMinute?a:b);
  const intro='Oi, '+last.clientName.trim().split(/\s+/)[0]+'! Aqui é do Bogéa Glam. 💛 ';
  const rows=[];
  const add=(kind,scheduledAt,text)=>rows.push({kind:'followup-'+kind,scheduledAt,body:intro+text});
  const look=[services.has('maquiagem')&&'da maquiagem',services.has('penteado')&&'do penteado'].filter(Boolean);
  if(look.length)add('look',dueDate(last,1),'O que você achou '+look.join(' e ')+'? Como foi a duração ao longo do evento? Adoraríamos saber!');
  const hair=[services.has('selagem')&&'da selagem',services.has('mechas')&&'das mechas'].filter(Boolean);
  if(hair.length)add('hair',dueDate(last,7),'Já faz uma semana que cuidamos do seu cabelo. O resultado '+hair.join(' e ')+' ficou como você queria?');
  for(const [service,months] of [['selagem',3],['mechas',4]]){
    if(services.has(service))rows.push({kind:'followup-'+service,scheduledAt:dueDate(last,0,months),body:retouchText(last,service)});
  }
  return rows;
}

export async function queueFollowUps(db,booking){
  if(booking.isTest||!booking.followUpConsent||booking.status!=='Concluído')return;
  const visits=booking.groupId?await db.booking.findMany({where:{
    groupId:booking.groupId,bookingDate:booking.bookingDate,whatsapp:booking.whatsapp,
    followUpConsent:true,isTest:false,status:'Concluído'
  }}):[booking];
  for(const row of followUpPlan(visits)){
    const prior=await db.notification.findFirst({where:{bookingId:{in:visits.map(b=>b.id)},kind:row.kind}});
    if(prior){
      if(prior.status==='Na fila')await db.notification.updateMany({where:{id:prior.id,status:'Na fila'},data:row});
      continue;
    }
    await db.notification.create({data:{...row,phone:booking.whatsapp,bookingId:booking.id}});
  }
}

export async function skipFollowUp(db,entry){
  const b=entry.booking;
  if(b.isTest||b.status!=='Concluído'||!b.followUpConsent||b.whatsapp!==entry.phone)return true;
  const service=entry.kind.slice('followup-'.length);
  const retouch=['selagem','mechas'].includes(service);
  if(Date.now()-entry.scheduledAt.getTime()>(retouch?14:2)*day)return true;
  if(!retouch)return false;
  const later=await db.booking.findMany({where:{
    whatsapp:b.whatsapp,isTest:false,status:{in:['Confirmado','Em atendimento','Concluído']},
    bookingDate:{gt:b.bookingDate}
  },select:{serviceNames:true}});
  return later.some(visit=>servicesFor(visit).includes(service));
}
