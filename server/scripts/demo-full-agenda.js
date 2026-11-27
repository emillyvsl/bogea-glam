// Disposable, local-only demo. It never seeds or migrates the application database.
import 'dotenv/config';
import pg from 'pg';
import express from 'express';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {localNow,validDate} from '../src/scheduling.js';
import {servicePlan} from '../src/service-hours.js';

const month=process.argv.find(value=>value.startsWith('--month='))?.slice(8)||localNow().date.slice(0,7);
if(!/^\d{4}-\d{2}$/.test(month)||!validDate(month+'-01'))throw new Error('Use --month=AAAA-MM.');
const port=Number(process.env.AGENDA_DEMO_PORT||5180),origin=`http://localhost:${port}`;
const databaseName=`bogea_agenda_demo_${month.replace('-','')}_${randomBytes(4).toString('hex')}`;
const databaseUrl=new URL(process.env.DATABASE_URL);
const admin=new pg.Client({connectionString:databaseUrl.toString(),connectionTimeoutMillis:5000});
const email='agenda.teste@example.test',password='AgendaTeste2026!';
let created=false,prisma,server,closing=false;
const cleanupName=process.argv.find(value=>value.startsWith('--cleanup='))?.slice(10);
if(cleanupName){
  assert.ok(/^bogea_agenda_demo_\d{6}_[a-f0-9]{8}$/.test(cleanupName)&&databaseUrl.pathname!==`/${cleanupName}`,'A limpeza aceita apenas um banco separado de demonstração.');
  await admin.connect();await admin.query(`DROP DATABASE IF EXISTS "${cleanupName}" WITH (FORCE)`);await admin.end();
  console.log('Banco de demonstração removido.');process.exit(0);
}
async function cleanup(){
  if(closing)return;closing=true;
  if(server)await new Promise(resolve=>server.close(resolve));
  if(prisma)await prisma.$disconnect();
  if(created&&/^bogea_agenda_demo_\d{6}_[a-f0-9]{8}$/.test(databaseName))await admin.query(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
  await admin.end();
}
try{
  // Build a separate client using the same-origin API, never the production .env.
  process.env.VITE_API_URL='';
  const {build}=await import('../../client/node_modules/vite/dist/node/index.js');
  await build({root:fileURLToPath(new URL('../../client/',import.meta.url)),mode:'demo',build:{outDir:'dist-demo'},logLevel:'warn'});
  const dist=fileURLToPath(new URL('../../client/dist-demo/',import.meta.url));
  const index=await readFile(new URL('../../client/dist-demo/index.html',import.meta.url),'utf8');
  await admin.connect();await admin.query(`CREATE DATABASE "${databaseName}"`);created=true;
  databaseUrl.pathname='/'+databaseName;
  Object.assign(process.env,{DATABASE_URL:databaseUrl.toString(),NODE_ENV:'development',APP_ORIGIN:origin,FRONTEND_URL:origin,COOKIE_SAME_SITE:'lax',WHATSAPP_PROVIDER:'twilio',TWILIO_ENABLED:'false',META_WHATSAPP_ENABLED:'false',EMAIL_ENABLED:'false',GOOGLE_CALENDAR_ENABLED:'false',REMINDERS_ENABLED:'false',INFINITEPAY_HANDLE:'',INFINITEPAY_API_KEY:'',RESEND_API_KEY:''});
  const migration=spawnSync(process.execPath,['node_modules/prisma/build/index.js','migrate','deploy'],{env:process.env,encoding:'utf8',stdio:'pipe'});
  assert.equal(migration.status,0,'Não foi possível aplicar as migrações no banco de demonstração.');
  ({prisma}=await import('../src/db.js'));
  const {hashPassword}=await import('../src/password.js');
  const {app}=await import('../src/app.js');
  const hours=Object.fromEntries(Array.from({length:7},(_,day)=>[day,day<2?null:{open:480,close:day===5?1140:day===6?960:1080,lunchStart:720,lunchEnd:780}]));
  await prisma.salon.create({data:{id:1,name:'Bogéa Glam — DEMONSTRAÇÃO',address:'Ambiente de testes, sem clientes reais',hours}});
  const user=await prisma.user.create({data:{name:'AMBIENTE DE TESTE',email,passwordHash:await hashPassword(password),role:'ROOT'}});
  for(const name of ['ESCOVA','CORTE','COR'])await prisma.category.create({data:{name}});
  const services=[];
  for(const data of [
    {name:'TESTE — Escova de 30 minutos',category:'ESCOVA',duration:30,price:60,hours:{5:{extras:[{open:1140,close:1170,fee:20,starts:[1140]},{open:1170,close:1200,fee:20,starts:[1170]}]}}},
    {name:'TESTE — Corte de 1 hora',category:'CORTE',duration:60,price:120},
    {name:'TESTE — Mechas de 3 horas',category:'COR',duration:180,price:450,hours:{5:null,6:null}}
  ])services.push(await prisma.service.create({data:{...data,description:'Serviço fictício para testar agenda cheia.'}}));
  const people=[];
  for(const letter of ['A','B','C'])people.push(await prisma.professional.create({data:{name:`TESTE — Profissional ${letter}`,email:`profissional-${letter.toLowerCase()}@example.test`,...(letter==='A'?{userId:user.id}:{})}}));
  const last=new Date(month+'-01T12:00:00Z');last.setUTCMonth(last.getUTCMonth()+1);last.setUTCDate(0);
  const beforeMonth=new Date(month+'-01T00:00:00Z');beforeMonth.setUTCDate(beforeMonth.getUTCDate()-1);
  const current=localNow(),records=[],dayStats=[];let sequence=0;
  for(let day=1;day<=last.getUTCDate();day++){
    const date=`${month}-${String(day).padStart(2,'0')}`,weekday=new Date(date+'T12:00:00Z').getUTCDay(),h=hours[weekday];
    if(!h)continue;
    for(let personIndex=0;personIndex<people.length;personIndex++){
      const person=people[personIndex];let cursor=h.open,count=0,occupied=0;
      while(cursor<(weekday===5?1200:h.close)){
        if(cursor>=h.lunchStart&&cursor<h.lunchEnd){cursor=h.lunchEnd;continue;}
        const order=personIndex===0?[services[0]]:personIndex===1?[services[1],services[0]]:[services[2],services[1],services[0]];
        let choice;
        for(const service of order){const plan=servicePlan({services:[service],salon:{hours},professional:person},date,cursor,beforeMonth);if(plan){choice={service,plan};break;}}
        assert.ok(choice,`Buraco na agenda de teste: ${date}, profissional ${person.id}, minuto ${cursor}`);
        const {service,plan}=choice;sequence++;count++;occupied+=service.duration;
        records.push({clientName:`TESTE — Cliente ${String(sequence).padStart(3,'0')}`,clientEmail:`cliente-${sequence}@example.test`,whatsapp:'00000000000',professionalId:person.id,serviceIds:[service.id],serviceNames:[service.name],bookingDate:new Date(date+'T00:00:00Z'),startMinute:cursor,endMinute:plan.end,totalMinutes:service.duration,totalPrice:plan.totalPrice,surcharge:plan.surcharge,deposit:plan.deposit,segments:plan.segments,status:date<current.date?'Concluído':'Confirmado',paid:true,whatsappConsent:false,protocol:`BG-TESTE-${String(sequence).padStart(5,'0')}`});
        cursor=plan.end;
      }
      const expected=h.close-h.open-(h.lunchEnd-h.lunchStart)+(weekday===5?60:0);
      assert.equal(occupied,expected,'Há minutos de atendimento não preenchidos.');
      dayStats.push({date,professionalId:person.id,bookings:count,occupiedMinutes:occupied});
    }
  }
  await prisma.booking.createMany({data:records});
  console.log(`Carga criada: ${records.length} agendamentos, ${people.length} profissionais, ${dayStats.length/people.length} dias de funcionamento. Todos os minutos úteis preenchidos, inclusive extras de sexta.`);
  const banner='<div class="agenda-demo-banner">AMBIENTE DE TESTE — dados fictícios · mensagens e pagamentos desativados</div><style>.agenda-demo-banner{position:fixed;inset:0 0 auto;z-index:9000;background:#7b5021;color:white;font:12px/1.4 Arial,sans-serif;padding:8px 12px;text-align:center}.manager-shell,.manager-login{padding-top:34px}.manager-topbar{top:34px!important}.manager-sidebar{top:34px!important}</style>';
  app.use(express.static(dist,{index:false}));
  app.get('*',(_req,res)=>res.type('html').send(index.replace('<body>','<body>'+banner)));
  server=await new Promise((resolve,reject)=>{const running=app.listen(port,'127.0.0.1',()=>resolve(running));running.on('error',reject);});
  const api=`http://127.0.0.1:${port}/api`;
  const login=await fetch(api+'/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password})});
  assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];
  const headers={'Content-Type':'application/json',Cookie:cookie};
  let sampleDate=dayStats.find(row=>row.date>current.date)?.date||dayStats.at(-1).date;
  let apiTime=0;
  for(const person of people){
    const started=performance.now();const response=await fetch(api+`/availability/dates?month=${month}&professionalId=${person.id}&serviceIds=${services[0].id}`);
    assert.equal(response.status,200);assert.ok((await response.json()).days.every(day=>!day.available));apiTime+=performance.now()-started;
    const responseDay=await fetch(api+`/availability?date=${sampleDate}&professionalId=${person.id}&serviceIds=${services[0].id}`);
    assert.equal((await responseDay.json()).slots.length,0);
    console.log(`API: profissional ${person.id}, mês sem vagas e dia cheio validados.`);
  }
  const chosen=records.find(row=>row.bookingDate.toISOString().slice(0,10)===sampleDate&&row.professionalId===people[0].id);
  if(sampleDate>current.date){
    const body={clientName:'TESTE — Nova cliente',whatsapp:'68999999999',whatsappConsent:false,professionalId:chosen.professionalId,serviceIds:chosen.serviceIds,date:sampleDate,startMinute:chosen.startMinute};
    const duplicate=await fetch(api+'/bookings/manual',{method:'POST',headers,body:JSON.stringify(body)});assert.equal(duplicate.status,409);
    const original=await prisma.booking.findFirst({where:{professionalId:chosen.professionalId,bookingDate:chosen.bookingDate,startMinute:chosen.startMinute}});
    const cancelled=await fetch(api+`/bookings/${original.id}/status`,{method:'PATCH',headers,body:JSON.stringify({status:'Cancelado',cancellationReason:'TESTE — liberar e preencher novamente o horário'})});assert.equal(cancelled.status,200);
    const reopened=await fetch(api+`/availability?date=${sampleDate}&professionalId=${chosen.professionalId}&serviceIds=${services[0].id}`);assert.ok((await reopened.json()).slots.some(slot=>slot.start===chosen.startMinute));
    const refill=await fetch(api+'/bookings/manual',{method:'POST',headers,body:JSON.stringify(body)});assert.equal(refill.status,201);
    console.log('API: conflito recusado, cancelamento liberou o horário e nova reserva preencheu novamente.');
  }
  assert.equal(await prisma.notification.count(),0);assert.equal(await prisma.payment.count(),0);assert.equal(await prisma.bookingEmail.count(),0);
  await fetch(api+'/auth/logout',{method:'POST',headers,body:'{}'});
  console.log(JSON.stringify({demoUrl:`${origin}/admin?data=${sampleDate}&profissional=${people[0].id}`,email,password,month,databaseName,bookings:await prisma.booking.count(),activeBookings:await prisma.booking.count({where:{status:{not:'Cancelado'}}}),professionals:people.length,workdays:dayStats.length/people.length,occupiedMinutes:dayStats.reduce((sum,row)=>sum+row.occupiedMinutes,0),meanCalendarApiMs:Math.round(apiTime/people.length),sampleDate,externalMessages:0}));
  console.log(`Demonstração pronta. Ctrl+C encerra a prévia. Se o Windows interromper a limpeza automática, remova apenas este banco com: npm run demo:agenda -- --cleanup=${databaseName}`);
  process.once('SIGINT',()=>cleanup().then(()=>process.exit(0)));
  process.once('SIGTERM',()=>cleanup().then(()=>process.exit(0)));
}catch(error){console.error('Falha na demonstração:',error.message);await cleanup();process.exitCode=1;}
