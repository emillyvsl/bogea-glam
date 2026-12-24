import test from 'node:test';
import assert from 'node:assert/strict';
import {validateBirthDate,birthdayContacts,processBirthdays} from './birthdays.js';

test('birth dates reject future dates and invalid calendar dates',()=>{
  assert.equal(validateBirthDate('2000-02-29','2026-11-27').toISOString().slice(0,10),'2000-02-29');
  for(const value of ['',undefined,'2001-02-29','2027-01-01','1899-12-31'])assert.throws(()=>validateBirthDate(value,'2026-11-27'));
});
const birthDate=new Date('2000-11-27T00:00:00Z');
const bookings=[
  {id:1,whatsapp:'(68) 99999-9999',clientEmail:' OLD@example.com ',birthDate,birthdayConsent:true,clientName:'Maria'},
  {id:2,whatsapp:'5568999999999',clientEmail:'new@example.com',birthDate,birthdayConsent:true,clientName:'Maria'},
  {id:3,whatsapp:'68988888888',clientEmail:'NEW@example.com',birthDate,birthdayConsent:true,clientName:'Maria'}
];
test('phone normalization and shared emails associate all bookings transitively, excluding tests',()=>{
  const groups=birthdayContacts([...bookings,{...bookings[0],id:4,isTest:true,clientName:'Test'}]);
  assert.equal(groups.length,1);assert.equal(groups[0].aliases.size,4);assert.equal(groups[0].latest.id,3);
});
test('birthday scheduler sends once per year regardless of consent, respects local time and never retries uncertain sends',async()=>{
  const receipts=[],sent=[];
  const db={booking:{findMany:async()=>bookings},birthdayGreeting:{
    findFirst:async({where})=>receipts.find(r=>r.year===where.year&&r.aliases.some(a=>where.aliases.hasSome.includes(a))),
    create:async({data})=>{const row={id:receipts.length+1,...data};receipts.push(row);return row;},
    update:async({where,data})=>Object.assign(receipts.find(r=>r.id===where.id),data)
  },$executeRaw:async()=>{}};
  db.$transaction=fn=>fn(db);
  const options={db,provider:'baileys',connected:()=>true,now:new Date('2026-11-27T14:00:00Z'),send:async(phone,text)=>{sent.push({phone,text});return {status:'Aceita pelo Baileys',sid:'test'};}};
  await processBirthdays({...options,now:new Date('2026-11-27T13:59:00Z')});assert.equal(sent.length,0);
  await processBirthdays({...options,connected:()=>false});assert.equal(sent.length,0);
  await processBirthdays(options);await processBirthdays(options);assert.equal(sent.length,1);assert.equal(sent[0].phone,'5568988888888');
  await processBirthdays({...options,now:new Date('2027-11-27T14:00:00Z'),send:async()=>{throw Error('lost response');}});
  await processBirthdays({...options,now:new Date('2027-11-27T14:00:00Z')});assert.equal(sent.length,1);assert.equal(receipts[1].status,'Inconclusiva');
  bookings[2].birthdayConsent=false;
  await processBirthdays({...options,now:new Date('2028-11-27T14:00:00Z')});assert.equal(receipts.length,3);
  assert.equal(sent.length,2);
  bookings[2].birthdayConsent=true;
});
