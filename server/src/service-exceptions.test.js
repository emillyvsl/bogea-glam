import test from 'node:test';
import assert from 'node:assert/strict';
import {exceptionGroups,modernRule,removeException,nextExtraSlot,slotsFromException} from '../../client/src/service-exceptions.js';

test('only explicit exceptions appear and identical weekdays are grouped',()=>{
  assert.deepEqual(exceptionGroups(),[]);
  const groups=exceptionGroups({5:null,6:null});
  assert.equal(groups.length,1);assert.deepEqual(groups[0].days,[5,6]);
});
test('adding times uses service duration and appends at closing or after existing extras',()=>{
  const salon={5:{open:480,close:1080},6:{open:480,close:960}};
  const first=nextExtraSlot({},salon,5,60);
  assert.deepEqual(first,{open:1080,close:1140});
  assert.deepEqual(nextExtraSlot({},salon,5,60,[first]),{open:1140,close:1200});
  assert.deepEqual(nextExtraSlot({},salon,6,45),{open:960,close:1005});
  assert.deepEqual(nextExtraSlot({5:{extras:[{open:1080,close:1140,fee:20,starts:[1080]}]}},salon,5,60),{open:1140,close:1200});
  assert.equal(nextExtraSlot({},salon,5,0),null);
  assert.equal(nextExtraSlot({},salon,0,60),null);
  assert.equal(nextExtraSlot({},salon,5,120,[{open:1320,close:1380}]),null);
});
test('editing splits old ranges into complete appointments and preserves exact starts',()=>{
  assert.deepEqual(slotsFromException({open:1080,close:1200},60),[{open:1080,close:1140},{open:1140,close:1200}]);
  assert.deepEqual(slotsFromException({open:1080,close:1200,starts:[1140]},60),[{open:1140,close:1200}]);
});
test('legacy custom hours and extras are retained when grouping and removing',()=>{
  const original={5:{open:480,close:1140,extraOpen:480,extraClose:1200,extraFee:20}};
  assert.deepEqual(modernRule(original[5]),{open:480,close:1140,extras:[{open:1140,close:1200,fee:20}]});
  const groups=exceptionGroups(original);
  const removed=removeException(original,groups.find(group=>group.type==='extra'));
  assert.deepEqual(removed,{5:{open:480,close:1140}});
  assert.equal(original[5].extraClose,1200);
});
test('removing a grouped exception restores inheritance without touching other days',()=>{
  const hours={5:null,6:null,2:{open:600,close:960}};
  const result=removeException(hours,exceptionGroups(hours).find(group=>group.type==='closed'));
  assert.deepEqual(result,{2:{open:600,close:960}});
});
test('removing custom normal hours keeps only extras outside inherited salon hours',()=>{
  const hours={5:{open:600,close:960,extras:[{open:960,close:1200,fee:20}]}};
  const group=exceptionGroups(hours).find(group=>group.type==='custom');
  assert.deepEqual(removeException(hours,group,{5:{open:480,close:1140}}),{5:{extras:[{open:1140,close:1200,fee:20}]}});
});
