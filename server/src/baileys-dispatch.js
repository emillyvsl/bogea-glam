// Reserve before handing the message to the transport. A crash at this
// boundary is ambiguous, so the same operation must never send again.
export async function reserve(db,operation,sid){
  const count=await db.$executeRaw`INSERT INTO baileys_dispatch(operation,sid)
    VALUES (${operation},${sid}) ON CONFLICT(operation) DO NOTHING`;
  if(!count)throw Object.assign(new Error('Operação já registrada. Confira o histórico antes de repetir.'),{status:409,duplicate:true,uncertain:true});
}
export function receipt(db,sid,state){
  return db.$executeRaw`UPDATE baileys_dispatch SET state=${state},updated_at=now()
    WHERE sid=${sid} AND state<>${state} AND (
      state='uncertain' OR state='accepted' OR
      (state='server_ack' AND ${state} IN ('failed','delivered','read')) OR
      (state='failed' AND ${state} IN ('delivered','read')) OR
      (state='delivered' AND ${state}='read')
    )`;
}
