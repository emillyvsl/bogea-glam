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
test('consent is required; offline connection keeps cancellation queued',async()=>{
  const first=fixture({...booking(),whatsappConsent:false});await queueCancellation(first.db,first.value);assert.equal(first.rows.length,0);
  const {db,rows,value}=fixture();await queueCancellation(db,value);
  await processNotifications({db,includeReminders:false,isBaileysConnected:()=>false,sendBaileys:async()=>assert.fail('Must not send offline')});
  assert.equal(rows[0].status,'Na fila');
  value.whatsappConsent=false;
  await run(db,async()=>assert.fail('Must not send without consent'));assert.equal(rows[0].status,'Cancelada');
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
