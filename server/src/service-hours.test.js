import test from 'node:test';
import assert from 'node:assert/strict';
import {servicePlan,validateServiceHours} from './service-hours.js';
const now=new Date('2026-11-23T12:00:00Z'),date='2031-11-14';
const hours=Object.fromEntries(Array.from({length:7},(_,day)=>[day,day===0?null:{open:480,close:1080,lunchStart:720,lunchEnd:780}]));
const context=(services=[{price:100,duration:60}],professionalHours=null)=>({services,duration:services.reduce((sum,s)=>sum+s.duration,0),salon:{hours},professional:{hours:professionalHours}});
const extended={5:{open:480,close:1080,extraOpen:480,extraClose:1140,extraFee:20}};
test('unchanged services inherit the salon and its closed days',()=>{
  assert.equal(servicePlan(context(),date,1020,now).totalPrice,100);
  assert.equal(servicePlan(context(),date,1080,now),null);
  assert.equal(servicePlan(context(),'2031-11-16',480,now),null);
});
test('added extra slots release only their exact starts, including 45-minute services',()=>{
  const service={price:100,duration:60,hours:{5:{extras:[{open:1080,close:1140,fee:20,starts:[1080]},{open:1140,close:1200,fee:20,starts:[1140]}]}}};
  const ctx=context([service],hours);
  assert.equal(servicePlan(ctx,date,1080,now).surcharge,20);
  assert.equal(servicePlan(ctx,date,1140,now).end,1200);
  assert.equal(servicePlan(ctx,date,1110,now),null);
  assert.equal(servicePlan(ctx,date,1050,now),null);
  const quarter=context([{...service,duration:45,hours:{5:{extras:[{open:1080,close:1125,starts:[1080]},{open:1125,close:1170,starts:[1125]}]}}}],hours);
  assert.equal(servicePlan(quarter,date,1125,now).end,1170);
  assert.equal(servicePlan(quarter,date,1110,now),null);
  assert.throws(()=>validateServiceHours({5:{extras:[{open:1080,close:1140,starts:[1050]}]}},hours));
});
test('exact starts are enforced for the service within a combination',()=>{
  const corte={price:30,duration:45};
  const escova={price:100,duration:60,hours:{5:{extras:[{open:1080,close:1140,fee:20,starts:[1080]}]}}};
  const plan=servicePlan(context([corte,escova],hours),date,1035,now);
  assert.equal(plan.serviceSegments[1].start,1080);assert.equal(plan.surcharge,20);
  assert.equal(servicePlan(context([corte,escova],hours),date,1020,now),null);
});
test('service can block Friday and Saturday without closing other services',()=>{
  const ctx=context([{price:100,duration:60,hours:{5:null,6:null}}]);
  assert.equal(servicePlan(ctx,date,480,now),null);
  assert.equal(servicePlan(ctx,'2031-11-15',480,now),null);
  assert.ok(servicePlan(ctx,'2031-11-13',480,now));
  assert.ok(servicePlan(context(),date,480,now));
});
test('extra fee applies only beyond normal hours, once, with correct total and deposit',()=>{
  const ctx=context([{price:100,duration:60,hours:extended}]);
  const regular=servicePlan(ctx,date,1020,now),extra=servicePlan(ctx,date,1080,now);
  assert.equal(regular.surcharge,0);assert.equal(regular.totalPrice,100);
  assert.equal(extra.end,1140);assert.equal(extra.surcharge,20);assert.equal(extra.totalPrice,120);assert.equal(extra.deposit,36);
  assert.equal(servicePlan(ctx,date,1140,now),null);
  const crosses=servicePlan(context([{price:100,duration:90,hours:extended}]),date,1020,now);
  assert.equal(crosses.surcharge,20);assert.equal(crosses.end,1110);
});
test('extra availability may be free and custom normal hours may be narrower',()=>{
  assert.equal(servicePlan(context([{price:100,duration:60,hours:{5:{...extended[5],extraFee:0}}}]),date,1080,now).surcharge,0);
  const ctx=context([{price:100,duration:60,hours:{5:{open:540,close:960}}}]);
  assert.equal(servicePlan(ctx,date,480,now),null);assert.equal(servicePlan(ctx,date,960,now),null);
});
test('extra extends only its service beyond professional hours while pauses and other service limits remain',()=>{
  const service={price:100,duration:60,hours:extended};
  assert.equal(servicePlan(context([service],hours),date,1080,now).surcharge,20);
  assert.equal(servicePlan(context([service]),date,720,now),null);
  const long=servicePlan(context([{...service,duration:300}]),date,540,now);
  assert.deepEqual(long.segments,[{start:540,end:720},{start:780,end:900}]);
  assert.equal(servicePlan(context([service,{price:30,duration:30}]),date,1020,now),null);
  assert.equal(servicePlan(context([service,{price:30,duration:30,hours:{5:null}}]),date,540,now),null);
});
test('half-hour starts match all four examples and preserve professional days off',()=>{
  const normal={...hours,5:{...hours[5],close:1140}},service={id:1,name:'Escova',price:100,duration:60,hours:{5:{extras:[{open:1140,close:1200,fee:20}]}}};
  const ctx={...context([service],normal),salon:{hours:normal}};
  for(const [start,surcharge] of [[1080,0],[1110,20],[1140,20]])assert.equal(servicePlan(ctx,date,start,now).surcharge,surcharge);
  assert.equal(servicePlan(ctx,date,1170,now),null);
  assert.equal(servicePlan({...ctx,professional:{hours:{...normal,5:null}}},date,1140,now),null);
  assert.equal(servicePlan({...ctx,services:[{...service,hours:{}}]},date,1140,now),null);
});
test('fees follow each service actual occupied minutes, not the combined appointment',()=>{
  const normal={...hours,5:{...hours[5],close:1140}};
  const escova={id:1,name:'Escova',price:100,duration:60,hours:{5:{extras:[{open:1140,close:1200,fee:20}]}}};
  const corte={id:2,name:'Corte',price:30,duration:30,hours:{5:{extras:[{open:1140,close:1200,fee:0}]}}};
  const ctx={...context([escova,corte],normal),salon:{hours:normal}};
  const before=servicePlan(ctx,date,1080,now);
  assert.equal(before.end,1170);assert.equal(before.surcharge,0);assert.equal(before.totalPrice,130);
  const after=servicePlan({...ctx,services:[{...corte,hours:{}},escova]},date,1110,now);
  assert.equal(after.surcharge,20);assert.equal(after.end,1200);assert.equal(after.serviceSegments[1].start,1140);
  assert.equal(servicePlan({...ctx,services:[escova,{...corte,hours:{}}]},date,1110,now),null);
  assert.equal(servicePlan({...ctx,services:[escova,{...corte,hours:{5:null}}]},date,1080,now),null);
});
test('service sequencing carries over lunch and supports quarter-hour service durations',()=>{
  const services=[{price:50,duration:45},{price:30,duration:30}];
  assert.equal(servicePlan(context(services),date,540,now).end,615);
  const lunch=servicePlan(context([{price:50,duration:60},{price:30,duration:60}]),date,660,now);
  assert.deepEqual(lunch.segments,[{start:660,end:720},{start:780,end:840}]);
});
test('extra ranges validate outside normal time, gaps stay unavailable and empty fee is zero',()=>{
  const rules={5:{extras:[{open:1140,close:1200}]}};
  assert.doesNotThrow(()=>validateServiceHours(rules,hours));
  const ctx=context([{price:100,duration:60,hours:rules}]);
  assert.equal(servicePlan(ctx,date,1080,now),null);
  assert.equal(servicePlan(ctx,date,1140,now).surcharge,0);
  assert.throws(()=>validateServiceHours({5:{extras:[{open:1020,close:1140,fee:20}]}},hours));
  assert.throws(()=>validateServiceHours({5:{extras:[{open:1080,close:1200},{open:1140,close:1260}]}},hours));
});
test('explicit service days can open on salon closed days, within professional limits',()=>{
  const service={price:100,duration:60,hours:{0:{open:540,close:720}}};
  assert.ok(servicePlan(context([service]),'2031-11-16',540,now));
  assert.equal(servicePlan(context([service],hours),'2031-11-16',540,now),null);
});
test('invalid rules, negative or fractional-cent fees are rejected',()=>{
  for(const invalid of [[],{7:null},{5:{open:1080,close:480}},{5:{open:480,close:1080,extraClose:1000}},{5:{open:480,close:1080,extraFee:-1}},{5:{open:480,close:1080,extraFee:1.001}},{5:{open:480,close:1080,extraFee:'20'}}])assert.throws(()=>validateServiceHours(invalid));
  for(const valid of [null,{},extended,{5:null,6:null}])assert.doesNotThrow(()=>validateServiceHours(valid));
});
