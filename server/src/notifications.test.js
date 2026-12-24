import {completeAppointments,dueForCompletion} from './automatic-completion.js';
import {followUpPlan,skipFollowUp,queueFollowUps} from './follow-ups.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {queueCancellation,queueConfirmation,processNotifications} from './notifications.js';
import {bookingWhatsAppText} from './baileys-text.js';
import {queueGoogleCalendar} from './google-calendar.js';
import {queueBookingEmail} from './booking-email.js';

test.beforeEach(()=>{
  process.env.WHATSAPP_PROVIDER='baileys';
  process.env.BAILEYS_AUTH_ENCRYPTION_KEY='ab'.repeat(32);
});
test('test bookings cannot queue WhatsApp, email or Google events',async()=>{
  const sample={...booking(),isTest:true,status:'Confirmado',clientEmail:'example@example.test'};
  process.env.GOOGLE_CALENDAR_ENABLED='true';process.env.EMAIL_ENABLED='true';
  await queueConfirmation({},sample);await queueBookingEmail({},sample);await queueGoogleCalendar({},sample);
  const {db,rows,value}=fixture({...sample,status:'Cancelado'});
  await queueCancellation(db,value);assert.equal(rows.length,0);
  rows.push({id:1,bookingId:1,kind:'cancellation-client',status:'Na fila',scheduledAt:new Date(0),booking:value});
  await run(db,async()=>assert.fail('Test booking must not send'));
  assert.equal(rows[0].status,'Cancelada');
  delete process.env.GOOGLE_CALENDAR_ENABLED;delete process.env.EMAIL_ENABLED;
});
const booking=()=>({id:1,status:'Cancelado',clientName:'Maria',whatsapp:'68999999999',whatsappConsent:true,serviceNames:['Escova','Corte'],professional:{name:'Vitória'},bookingDate:new Date('2020-01-01'),startMinute:540,protocol:'BG-TEST',cancellationReason:'Anotação interna privada'});
function fixture(value=booking()){
  const rows=[];
  const matches=(row,where)=>Object.entries(where||{}).every(([key,filter])=>{
    if(key==='kind'&&typeof filter==='object')return filter.not?row.kind!==filter.not:!filter.notIn.includes(row.kind);
    if(key==='scheduledAt')return row.scheduledAt<=filter.lte;
    if(key==='claimedAt')return row.claimedAt&&row.claimedAt<filter.lt;
    return row[key]===filter;
  });
  const db={notification:{
    async updateMany({where,data}){const targets=rows.filter(row=>matches(row,where));targets.forEach(row=>Object.assign(row,data));return {count:targets.length};},
    async upsert({where,create}){let row=rows.find(row=>row.bookingId===where.bookingId_kind.bookingId&&row.kind===where.bookingId_kind.kind);if(!row){row={id:rows.length+1,status:'Na fila',...create,booking:value};rows.push(row);}return row;},
    async findFirst({where}){return rows.find(row=>matches(row,where))||null;},
    async update({where,data}){const row=rows.find(row=>row.id===where.id);Object.assign(row,data);return row;}
  }};
  return {db,rows,value};
}
const run=(db,sendBaileys)=>processNotifications({db,includeReminders:false,isBaileysConnected:()=>true,sendBaileys});
test('new online bookings receive service messages without recording opt-in',async()=>{
  const {db,value,rows}=fixture({...booking(),customerId:7,termsVersion:'2026-12-23',whatsappConsent:false,
    status:'Confirmado',bookingDate:new Date('2032-01-10')});
  db.salon={findUnique:async()=>null};
  await queueConfirmation(db,value);
  assert.deepEqual(rows.map(row=>row.kind),['confirmation-client','reminder-24h-client','reminder-2h-client']);
  const send=async()=>({status:'Aceita pelo Baileys',sid:'test'});
  await run(db,send);
  assert.equal(rows[0].sid,'test');
  value.status='Cancelado';
  await queueCancellation(db,value);
  await run(db,send);
  assert.equal(rows.at(-1).kind,'cancellation-client');
  assert.equal(rows.at(-1).sid,'test');
  assert.equal(value.whatsappConsent,false);
});
test('older public bookings also receive cancellation notices',async()=>{
  const {db,value,rows}=fixture({...booking(),customerId:7,termsVersion:'2026-11-08',whatsappConsent:false});
  await queueCancellation(db,value);
  assert.deepEqual(rows.map(row=>row.kind),['cancellation-client']);
});
test('periodic reminder scan includes manual bookings without permission and does not repeat confirmations',async()=>{
  const {db,value,rows}=fixture({...booking(),status:'Confirmado',customerId:null,termsVersion:null,whatsappConsent:false,bookingDate:new Date('2032-02-01')});
  db.booking={findMany:async({where})=>{
    assert.equal(where.isTest,false);
    assert.equal(where.whatsappConsent,undefined);
    assert.equal(where.OR,undefined);
    return [value];
  }};
  db.salon={findUnique:async()=>null};
  for(let i=0;i<2;i++)await processNotifications({db,includeReminders:true,isBaileysConnected:()=>true,sendBaileys:async()=>assert.fail('premature send')});
  assert.deepEqual(rows.map(row=>row.kind),['reminder-24h-client','reminder-2h-client']);
});
test('cancellation queues once and cancels old confirmation and reminders',async()=>{
  const {db,rows,value}=fixture();
  rows.push({id:1,bookingId:1,kind:'reminder-24h-client',status:'Na fila',scheduledAt:new Date(0),booking:value});
  await queueCancellation(db,value);await queueCancellation(db,value);
  assert.equal(rows[0].status,'Cancelada');assert.equal(rows.filter(row=>row.kind==='cancellation-client').length,1);
  let count=0;
  await run(db,async(to,text)=>{count++;assert.equal(to,value.whatsapp);assert.match(text,/Agendamento cancelado/);return {status:'Aceita pelo Baileys',sid:'cancel-1'};});
  await run(db,async()=>assert.fail('Duplicate cancellation'));
  assert.equal(count,1);assert.equal(rows[1].sid,'cancel-1');
});
test('manual cancellation without consent stays queued offline and sends after recovery',async()=>{
  const {db,rows,value}=fixture({...booking(),whatsappConsent:false});await queueCancellation(db,value);
  await processNotifications({db,includeReminders:false,isBaileysConnected:()=>false,sendBaileys:async()=>assert.fail('Must not send offline')});
  assert.equal(rows[0].status,'Na fila');
  await run(db,async()=>({status:'Aceita pelo Baileys',sid:'recovered'}));
  assert.equal(rows[0].sid,'recovered');
});
test('cancellation can be sent after the appointment date; uncertain response is not retried',async()=>{
  const {db,rows,value}=fixture();await queueCancellation(db,value);
  await run(db,async()=>{throw Object.assign(new Error('Lost response'),{uncertain:true});});
  assert.equal(rows[0].status,'Inconclusiva');
  await run(db,async()=>assert.fail('Must not retry unknown delivery'));
});
test('cancellation template includes appointment data without disclosing internal reason or amounts',()=>{
  const text=bookingWhatsAppText(booking(),'cancellation-client');
  assert.match(text,/Agendamento cancelado/);assert.match(text,/Maria/);assert.match(text,/Vitória/);
  assert.match(text,/Escova \+ Corte/);assert.match(text,/01\/01\/2020, às 09h/);assert.match(text,/BG-TEST/);
  assert.doesNotMatch(text,/Anotação interna|Sinal|Total|R\$|estorno/i);
});

const visit=()=>({...booking(),followUpConsent:false,whatsappConsent:false,status:'Concluído',bookingDate:new Date('2031-01-31'),endMinute:600});
test('one feedback per visit, local end time and calendar months',()=>{
  const b=visit();
  const rows=followUpPlan([{...b,serviceNames:['Maquiagem social','Selagem raiz']},
    {...b,endMinute:660,serviceNames:['Penteado com escova','Mechas loiras']}]);
  assert.deepEqual(rows.map(r=>r.scheduledAt.toISOString()),[
    '2031-02-01T16:00:00.000Z','2031-02-07T16:00:00.000Z',
    '2031-04-30T16:00:00.000Z','2031-05-31T16:00:00.000Z'
  ]);
  assert.match(rows[0].body,/da maquiagem e do penteado/);
  assert.match(rows[1].body,/da selagem e das mechas/);
  assert.match(rows[2].body,/\/agendar\?busca=selagem$/);
  assert.match(rows[3].body,/\/agendar\?busca=mechas$/);
  assert.doesNotMatch(rows[2].body+rows[3].body,/localhost/);
  for(const patch of [{isTest:true},{status:'Cancelado'},{status:'Confirmado'},{serviceNames:['Curso de maquiagem profissional','Teste de mechas']}]){
    assert.deepEqual(followUpPlan([{...b,serviceNames:['Selagem total'],...patch}]),[]);
  }
});
test('follow-up sends queued text once without a separate permission',async()=>{
  const b={...visit(),serviceNames:['Maquiagem express']};
  const {db,rows}=fixture(b);
  const [row]=followUpPlan([b]);
  rows.push({...row,id:1,booking:b,phone:b.whatsapp,status:'Na fila',scheduledAt:new Date(Date.now()-500)});
  const sent=[];
  const send=async(phone,text)=>{sent.push([phone,text]);return {status:'Enviada',sid:'test'}};
  await run(db,send);
  await run(db,send);
  assert.deepEqual(sent,[[b.whatsapp,row.body]]);
});
test('group completion updates the same queued feedback and avoids a redundant retouch',async()=>{
  const first={...visit(),groupId:'group',serviceNames:['Maquiagem social']};
  const visits=[first],rows=[];
  const db={booking:{findMany:async()=>visits},notification:{
    findFirst:async({where})=>rows.find(r=>r.kind===where.kind),
    create:async({data})=>rows.push({...data,id:1,status:'Na fila'}),
    updateMany:async({data})=>Object.assign(rows[0],data)
  }};
  await queueFollowUps(db,first);
  visits.push({...first,id:2,serviceNames:['Penteado'],endMinute:720});
  await queueFollowUps(db,visits[1]);
  assert.equal(rows.length,1);
  assert.match(rows[0].body,/penteado/);
  assert.equal(rows[0].scheduledAt.toISOString(),'2031-02-01T17:00:00.000Z');
  const entry={booking:first,phone:first.whatsapp,kind:'followup-selagem',scheduledAt:new Date()};
  assert.equal(await skipFollowUp(db,entry),false);
  visits.push({serviceNames:['Selagem raiz']});
  assert.equal(await skipFollowUp(db,entry),true);
  assert.equal(await skipFollowUp(db,{...entry,booking:{...first,followUpConsent:false}}),true);
});

test('automatic completion follows the Rio Branco end minute and only eligible statuses',async()=>{
  const now=new Date('2031-02-01T04:59:00Z');
  const where=dueForCompletion(now);
  assert.equal(where.OR[1].bookingDate.toISOString(),'2031-01-31T00:00:00.000Z');
  assert.equal(where.OR[1].endMinute.lte,1439);
  assert.equal(where.OR[0].bookingDate.lt.toISOString(),'2031-01-31T00:00:00.000Z');
  assert.deepEqual(where.status.in,['Confirmado','Em atendimento']);
  assert.equal(where.isTest,false);
  assert.equal(where.autoComplete,true);
  const b={...visit(),status:'Confirmado',serviceNames:['Selagem raiz']};
  const messages=[];
  const db={
    booking:{findMany:async()=>b.status==='Confirmado'?[b]:[],update:async({data})=>Object.assign(b,data)},
    notification:{findFirst:async()=>null,create:async({data})=>messages.push(data)},
    googleCalendarSync:{upsert:async()=>{}}
  };
  assert.equal(await completeAppointments(now,work=>work(db)),1);
  assert.equal(b.status,'Concluído');
  assert.equal(await completeAppointments(now,work=>work(db)),0);
  assert.deepEqual(messages.map(m=>m.kind),['followup-hair','followup-selagem']);
});

test('connection lost before sending keeps the message queued; ambiguous sends are never replayed',async()=>{
  const {db,rows,value}=fixture();
  await queueCancellation(db,value);
  await run(db,async()=>{throw Object.assign(new Error('offline'),{offline:true,uncertain:false});});
  assert.equal(rows[0].status,'Na fila');
  assert.equal(rows[0].claimedAt,null);
  await run(db,async()=>{throw Object.assign(new Error('unknown'),{offline:true,uncertain:true});});
  assert.equal(rows[0].status,'Inconclusiva');
  await run(db,async()=>assert.fail('Repeated an ambiguous send'));
});

test('simultaneous workers claim one pending notification once',async()=>{
  const {db,rows,value}=fixture();
  await queueCancellation(db,value);
  let count=0;
  const send=async()=>{count++;await new Promise(resolve=>setImmediate(resolve));return {status:'Aceita pelo Baileys',sid:'test'};};
  await Promise.all(Array.from({length:10},()=>run({...db},send)));
  assert.equal(count,1);
  assert.equal(rows[0].sid,'test');
});
