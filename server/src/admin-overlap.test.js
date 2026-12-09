import test from 'node:test';
import assert from 'node:assert/strict';
import {availablePlan,bookingContext} from './salon.js';
import {overlapLayout} from '../../client/src/agenda-overlaps.mjs';
const date='2031-11-14',now=new Date('2031-11-01');
const hours=Object.fromEntries(Array.from({length:7},(_,i)=>[i,i===0?null:{open:480,close:1080}]));
test('overlap explicitly ignores bookings while respecting blocks and opening hours',()=>{
  const ctx={services:[{duration:30,price:0}],duration:30,salon:{hours},professional:{hours:null},bookings:[{id:1,bookingDate:new Date(date),startMinute:600,endMinute:720}],blocks:[]};
  assert.equal(availablePlan(ctx,date,600,null,now),null);
  assert.equal(availablePlan(ctx,date,600,null,now,true).totalPrice,0);
  assert.equal(availablePlan(ctx,date,1080,null,now,true),null);
  ctx.blocks=[{date:new Date(date),endDate:new Date(date),start:600,end:630}];
  assert.equal(availablePlan(ctx,date,600,null,now,true),null);
});
test('public context filters internal services, administrative context can select them',async()=>{
  const service={id:1,name:'Teste de mecha',category:'TESTES',duration:30,price:0,managerOnly:true};
  const db={salon:{findUnique:async()=>({hours})},professional:{findUnique:async()=>({active:true,allServices:true})},service:{findMany:async({where})=>where.managerOnly===false?[]:[service]},booking:{findMany:async()=>[]},block:{findMany:async()=>[]}};
  await assert.rejects(()=>bookingContext(db,date,1,[1]));
  assert.equal((await bookingContext(db,date,1,[1],null,true)).services[0].price,0);
  const adjusted=await bookingContext(db,date,1,[1],null,true,{1:120});
  assert.equal(adjusted.duration,120);
  assert.equal(availablePlan(adjusted,date,600,null,now,true).end,720);
  assert.equal((await bookingContext(db,date,1,[1],null,true)).duration,30);
  await assert.rejects(()=>bookingContext(db,date,1,[1],null,true,{1:0}));
  await assert.rejects(()=>bookingContext(db,date,1,[1],null,true,{2:120}));
});
test('simultaneous bookings occupy separate columns and adjacent bookings reuse space',()=>{
  const layout=overlapLayout([{id:1,start_minute:600,end_minute:720},{id:2,start_minute:630,end_minute:660},{id:3,start_minute:660,end_minute:690},{id:4,start_minute:720,end_minute:750}]);
  assert.equal(layout.get(1).count,2);assert.notEqual(layout.get(1).lane,layout.get(2).lane);
  assert.equal(layout.get(2).lane,layout.get(3).lane);assert.equal(layout.get(4).count,1);
});

test('editing duration at the same start saves the new end and retains the override',async t=>{
  const {app}=await import('./app.js');
  const {prisma}=await import('./db.js');
  const booking={id:101,status:'Confirmado',bookingDate:new Date(date),professionalId:1,serviceIds:[1],serviceDurations:{},startMinute:600,endMinute:720,totalMinutes:120,totalPrice:200,surcharge:0,paid:false,isTest:true};
  function stub(target,method,implementation){
    const original=target[method];
    target[method]=implementation;
    t.after(()=>{target[method]=original;});
  }
  stub(prisma.session,'findUnique',async()=>({expiresAt:new Date(Date.now()+60000),user:{active:true,role:'ADMIN'}}));
  stub(prisma.booking,'findUnique',async()=>booking);
  stub(prisma.booking,'findMany',async()=>[booking,{...booking,id:102}]);
  stub(prisma.booking,'update',async({data})=>Object.assign(booking,data));
  stub(prisma.salon,'findUnique',async()=>({hours}));
  stub(prisma.professional,'findUnique',async()=>({active:true,allServices:true}));
  stub(prisma.service,'findMany',async()=>[{id:1,name:'Service',category:'Cabelo',duration:120,price:200}]);
  stub(prisma.block,'findMany',async()=>[]);
  stub(prisma,'$transaction',async work=>work({
    salon:prisma.salon,professional:prisma.professional,service:prisma.service,
    booking:prisma.booking,block:prisma.block,$executeRaw:async()=>0,
  }));

  const server=app.listen(0,'127.0.0.1');
  t.after(()=>{server.closeAllConnections();server.close();});
  await new Promise(resolve=>server.once('listening',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/api/bookings/101/reschedule';
  const headers={Cookie:'bogea_session=test','Content-Type':'application/json'};
  const serviceDurations={1:180};
  const params=new URLSearchParams({date,serviceDurations:JSON.stringify(serviceDurations)});
  const preview=await fetch(url+'?'+params,{headers});
  const previewBody=await preview.json();
  assert.equal(preview.status,200,previewBody.error);
  assert.equal(previewBody.slots.find(slot=>slot.start===600).endLabel,'13:00');
  const patch=await fetch(url,{method:'PATCH',headers,body:JSON.stringify({date,startMinute:600,expectedTotalPrice:200,serviceDurations})});
  assert.equal(patch.status,200,await patch.text());
  assert.deepEqual([booking.startMinute,booking.endMinute,booking.totalMinutes],[600,780,180]);
  const reopened=await fetch(url+'?'+new URLSearchParams({date}),{headers});
  assert.deepEqual((await reopened.json()).serviceDurations,serviceDurations);
});
