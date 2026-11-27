// Explicit local-only fixture loader. All generated appointments are marked isTest.
import 'dotenv/config';
import assert from 'node:assert/strict';
import {mkdir,writeFile} from 'node:fs/promises';
import {localNow,validDate} from '../src/scheduling.js';
import {candidateStarts} from '../src/service-hours.js';
import {prisma} from '../src/db.js';
import {availablePlan,activeWhere} from '../src/salon.js';

const email=process.argv.find(arg=>arg.startsWith('--employee='))?.slice(11);
const month=process.argv.find(arg=>arg.startsWith('--month='))?.slice(8)||localNow().date.slice(0,7);
const cleanup=process.argv.includes('--cleanup');
assert.ok(['localhost','127.0.0.1','[::1]'].includes(new URL(process.env.DATABASE_URL).hostname),'Este teste só pode preencher um banco local.');
assert.ok(email&&/^\d{4}-\d{2}$/.test(month)&&validDate(month+'-01'),'Use --employee=EMAIL --month=AAAA-MM.');
try{
  const professional=await prisma.professional.findFirst({where:{OR:[{email:{equals:email,mode:'insensitive'}},{user:{email:{equals:email,mode:'insensitive'}}}]}});
  assert.ok(professional?.active,'Profissional não encontrada ou inativa.');
  const first=new Date(month+'-01T00:00:00Z'),after=new Date(first);after.setUTCMonth(after.getUTCMonth()+1);
  const prefix=`BG-TESTE-CARGA-${month.replace('-','')}-P${professional.id}-`;
  const owned={professionalId:professional.id,isTest:true,protocol:{startsWith:prefix},bookingDate:{gte:first,lt:after}};
  const result=await prisma.$transaction(async db=>{
    await db.$executeRaw`SELECT pg_advisory_xact_lock(5241, 1)`;
    const previous=await db.booking.findMany({where:owned,select:{id:true}}),ids=previous.map(row=>row.id);
    if(ids.length){
      const linked=await Promise.all([db.notification.count({where:{bookingId:{in:ids}}}),db.payment.count({where:{bookingId:{in:ids}}}),db.bookingEmail.count({where:{bookingId:{in:ids}}}),db.googleCalendarSync.count({where:{bookingId:{in:ids}}})]);
      assert.ok(linked.every(count=>count===0),'Um registro de teste possui integração vinculada. Nenhum dado foi removido.');
      await db.booking.deleteMany({where:owned});
    }
    if(cleanup)return {removed:ids.length};
    const salon=await db.salon.findUnique({where:{id:1}});assert.ok(salon,'Configure o funcionamento do salão.');
    const services=(await db.service.findMany({where:{active:true,...(professional.allServices?{}:{id:{in:professional.serviceIds}})},orderBy:[{duration:'asc'},{id:'asc'}]})).filter(service=>service.category.trim().toUpperCase()!=='ADICIONAIS'&&service.duration%30===0&&!/teste/i.test(service.name));
    assert.ok(services.length,'Não há serviços principais compatíveis para gerar os testes.');
    const existing=await db.booking.findMany({where:{professionalId:professional.id,bookingDate:{gte:first,lt:after},...activeWhere(new Date())}});
    const blocks=await db.block.findMany({where:{date:{lt:after},endDate:{gte:first},OR:[{professionalId:null},{professionalId:professional.id}]}});
    const originalIds=existing.filter(row=>!row.isTest).map(row=>row.id);
    const fakeNow=new Date(first);fakeNow.setUTCDate(fakeNow.getUTCDate()-1);
    const current=localNow(),records=[],days=[];
    const long=services.filter(service=>service.duration>=60&&service.duration<=180);
    for(let day=1;day<=new Date(after.getTime()-1).getUTCDate();day++){
      const date=`${month}-${String(day).padStart(2,'0')}`,base={salon,professional,bookings:existing.filter(row=>row.bookingDate.toISOString().slice(0,10)===date),blocks};
      const starts=[...new Set(services.flatMap(service=>candidateStarts({...base,services:[service]},date)))].sort((a,b)=>a-b);
      let count=0;
      for(const start of starts){
        const choices=records.length%5===0&&long.length?[...long,...services]:services;
        let chosen;
        for(const service of choices){const ctx={...base,services:[service]};const plan=availablePlan(ctx,date,start,null,fakeNow);if(plan){chosen={service,plan};break;}}
        if(!chosen)continue;
        const {service,plan}=chosen,index=records.length+1;
        const row={isTest:true,clientName:`TESTE AGENDA — Cliente ${String(index).padStart(3,'0')}`,whatsapp:'00000000000',whatsappConsent:false,clientEmail:null,professionalId:professional.id,serviceIds:[service.id],serviceNames:[service.name],bookingDate:new Date(date+'T00:00:00Z'),startMinute:start,endMinute:plan.end,totalMinutes:service.duration,totalPrice:plan.totalPrice,surcharge:plan.surcharge,deposit:plan.deposit,segments:plan.segments,status:date<current.date?'Concluído':'Confirmado',paid:false,protocol:prefix+String(index).padStart(4,'0')};
        records.push(row);const occupied={...row,id:-index};existing.push(occupied);base.bookings.push(occupied);count++;
      }
      for(const service of services)for(const start of candidateStarts({...base,services:[service]},date))assert.equal(availablePlan({...base,services:[service]},date,start,null,fakeNow),null,`Restou horário livre em ${date}.`);
      days.push({date,created:count});
    }
    assert.ok(records.length,'Nenhum horário livre para preencher.');
    await db.booking.createMany({data:records});
    assert.equal(await db.booking.count({where:{id:{in:originalIds}}}),originalIds.length,'Os agendamentos reais precisam ser preservados.');
    return {professionalId:professional.id,name:professional.name,email:professional.email,month,created:records.length,realBookingsPreserved:originalIds.length,services:services.length,days,sampleDate:days.find(day=>day.date>=current.date&&day.created>0)?.date||days.find(day=>day.created>0)?.date,prefix};
  },{maxWait:10000,timeout:60000});
  if(cleanup){console.log(JSON.stringify(result));}
  else {
    const testIds=(await prisma.booking.findMany({where:owned,select:{id:true}})).map(row=>row.id);
    const queues=await Promise.all([prisma.notification.count({where:{bookingId:{in:testIds}}}),prisma.payment.count({where:{bookingId:{in:testIds}}}),prisma.bookingEmail.count({where:{bookingId:{in:testIds}}}),prisma.googleCalendarSync.count({where:{bookingId:{in:testIds}}})]);
    assert.ok(queues.every(value=>value===0),'Os testes não podem criar filas externas.');
    const report={...result,url:`http://localhost:5173/admin?data=${result.sampleDate}&profissional=${professional.id}`,externalQueues:0,cleanup:`npm run demo:agenda:local -- --employee=${email} --month=${month} --cleanup`};
    await mkdir(new URL('../../artifacts/',import.meta.url),{recursive:true});
    await writeFile(new URL('../../artifacts/carga-agenda-local.json',import.meta.url),JSON.stringify(report,null,2));
    console.log(JSON.stringify(report));
  }
}finally{await prisma.$disconnect();}
