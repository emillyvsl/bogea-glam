import test from 'node:test';
import assert from 'node:assert/strict';
import {groupClients} from '../../client/src/client-records.mjs';

test('new booking replaces customer data regardless of appointment date or input order',()=>{
  const old={id:1,created_at:'2026-12-01T10:00:00Z',client_name:'Teste',whatsapp:'(68) 99999-9999',client_email:'old@example.com',birth_date:'1990-01-01',booking_date:'2027-02-01',start:'10:00'};
  const latest={...old,id:2,created_at:'2026-12-01T11:00:00Z',client_name:'Maria Correta',whatsapp:'5568999999999',client_email:'new@example.com',birth_date:'1991-02-02',booking_date:'2026-12-02'};
  for(const bookings of [[old,latest],[latest,old]]){
    const clients=groupClients(bookings);
    assert.equal(clients.length,1);
    assert.equal(clients[0].name,'Maria Correta');
    assert.equal(clients[0].email,'new@example.com');
    assert.equal(clients[0].birthDate,'1991-02-02');
    assert.equal(clients[0].phone,'5568999999999');
    assert.equal(clients[0].records.length,2);
    assert.equal(clients[0].records[0].id,1);
    assert.equal(old.client_name,'Teste');
  }
});

test('missing optional data preserves latest known values, common email links changed phone',()=>{
  const clients=groupClients([
    {id:1,client_name:'Teste',whatsapp:'68999999999',client_email:'Maria@EXAMPLE.com',birth_date:'1990-01-01',booking_date:'2026-12-01',start:'10:00'},
    {id:2,client_name:'Maria',whatsapp:'68988888888',client_email:'maria@example.com',birth_date:null,booking_date:'2026-12-02',start:'10:00'},
    {id:3,client_name:'Maria Corrigida',whatsapp:'5568988888888',client_email:'',birth_date:null,booking_date:'2026-12-03',start:'10:00'}
  ]);
  assert.equal(clients.length,1);
  assert.equal(clients[0].name,'Maria Corrigida');
  assert.equal(clients[0].email,'maria@example.com');
  assert.equal(clients[0].birthDate,'1990-01-01');
});
