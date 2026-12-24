import {freeSlots} from '../../client/src/booking-slots.mjs';
import {assignService} from './service-team.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {availablePlan,bookingContext,createBooking} from './salon.js';
import {overlapLayout} from '../../client/src/agenda-overlaps.mjs';
const date='2031-11-14',now=new Date('2031-11-01');
test('manager can book extras alone or with any service, public rules still apply',async()=>{
  const services=[
    {id:1,name:'Grampo',category:'ADICIONAIS',duration:15,price:10},
    {id:2,name:'Corte',category:'CABELO',duration:30,price:50},
    {id:3,name:'Babyliss',category:'ADICIONAIS',duration:20,price:30}
  ];
  const db={salon:{findUnique:async()=>({hours})},professional:{findUnique:async()=>({active:true,allServices:true})},
    service:{findMany:async({where})=>services.filter(s=>where.id.in.includes(s.id))},
    booking:{findMany:async()=>[]},block:{findMany:async()=>[]}};
  for(const ids of [[1],[1,3],[2,1],[1,2]]){
    await assert.rejects(()=>bookingContext(db,date,1,ids),/adiciona/i);
    const ctx=await bookingContext(db,date,1,ids,null,true);
    assert.deepEqual(ctx.services.map(s=>s.id),ids);
    assert.equal(availablePlan(ctx,date,600,null,now,true).totalPrice,ctx.services.reduce((sum,s)=>sum+s.price,0));
  }
});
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

test('group reserves repeated and different services with gaps and one rounded deposit',async t=>{
  const rows=[];
  const tx={
    $executeRaw:async()=>{},
    salon:{findUnique:async()=>({hours})},
    professional:{findUnique:async()=>({active:true,allServices:true})},
    service:{findMany:async({where})=>where.id.in.map(id=>({id,name:'Serviço '+id,category:'MAKE',duration:45,price:100.01}))},
    block:{findMany:async()=>[]},
    booking:{findMany:async({where})=>rows.filter(r=>r.professionalId===where.professionalId),create:async({data})=>{
      const row={...data,id:rows.length+1};
      rows.push(row);
      return row;
    }}
  };
  const reserve=(body,user)=>createBooking(body,user,false,work=>work(tx));
  const items=[480,600,900].map((startMinute,i)=>({date,professionalId:1,serviceIds:[i===2?2:1],startMinute,expectedTotalPrice:100.01}));
  const body={items,clientName:'Responsável',whatsapp:'68999999999',clientEmail:'teste@example.org',birthDate:'1990-01-01',termsAccepted:true,termsVersion:'2026-12-23'};
  const user={id:1,role:'CLIENT'};
  const result=await reserve(body,user);
  assert.equal(result.totalPrice,300.03);
  assert.equal(result.deposit,90.01);
  assert.equal(rows.reduce((n,r)=>n+Math.round(r.deposit*100),0),9001);
  assert.equal(rows.length,3);
  assert.ok(rows.every(r=>r.groupId&&r.groupId===result.groupId&&r.clientName===body.clientName&&r.expiresAt===result.expiresAt));
  rows.length=0;
  await assert.rejects(()=>reserve({...body,items:[items[0],items[0]]},user),{status:409});
  rows.length=0;
  const other={...items[0],professionalId:2,startMinute:510};
  await assert.rejects(()=>reserve({...body,items:[items[0],other]},user),{status:409,message:/coincide/});
  rows.length=0;
  await reserve({...body,items:[items[0],{...other,startMinute:540}]},user);
  assert.equal(rows.length,2);
  await assert.rejects(()=>reserve({...body,items:[]},user),{status:400});
});

test('service editor changes only the selected service and respects protected accounts',async()=>{
  const team=[
    {id:1,allServices:true,serviceIds:[]},
    {id:2,allServices:false,serviceIds:[3]},
    {id:3,allServices:false,serviceIds:[3,5],user:{role:'ROOT'}}
  ];
  const tx={
    service:{findMany:async({where})=>[3,4,5].filter(id=>id!==where.id.not).map(id=>({id}))},
    professional:{
      findMany:async({where})=>team.filter(p=>where.id.in.includes(p.id)),
      update:async({where,data})=>Object.assign(team.find(p=>p.id===where.id),data)
    }
  };
  await assignService(tx,5,[{id:1,enabled:false},{id:2,enabled:true}]);
  assert.deepEqual(team[0],{id:1,allServices:false,serviceIds:[3,4]});
  assert.deepEqual(team[1].serviceIds,[3,5]);
  await assert.rejects(()=>assignService(tx,5,[{id:3,enabled:false}]),{status:403});
  await assert.rejects(()=>assignService(tx,5,[{id:7,enabled:true}]),{status:409});
  await assignService(tx,5,[{id:3,enabled:false}],true);
  assert.deepEqual(team[2].serviceIds,[3]);
});

test('two consecutive makeups block overlapping 90-minute slots for any professional in this reservation',()=>{
  const items=[480,540].map(startMinute=>({date,professionalId:1,startMinute,end:startMinute+60}));
  const slots=[390,450,480,540,570,600].map(start=>({start,end:start+90,professionalId:2}));
  assert.deepEqual(freeSlots(slots,items,date).map(s=>s.start),[390,600]);
  assert.deepEqual(freeSlots(slots,items,'2031-11-15'),slots);
});
