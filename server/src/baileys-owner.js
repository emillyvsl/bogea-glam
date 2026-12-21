import pg from 'pg';
import {setTimeout as wait} from 'node:timers/promises';

// One dedicated, session-affine PostgreSQL connection per owner. Not compatible
// with transaction pooling. Fail closed if PostgreSQL stops acknowledging us.
export async function acquireOwner(onLost,{url=process.env.DATABASE_URL,Client=pg.Client}={}){
  const client=new Client({connectionString:url,connectionTimeoutMillis:5000,query_timeout:3000,keepAlive:true});
  let active=false,heartbeat,probe,pruning,expiry;
  function clear(){
    active=false;
    clearInterval(heartbeat);
    clearInterval(pruning);
    clearTimeout(expiry);
  }
  function lost(stage,error){
    if(!active)return;
    clear();
    onLost(stage,error);
    client.end().catch(()=>{});
  }
  function verify(){
    if(!active)return Promise.reject(new Error('Sessão sem trava.'));
    if(!probe)probe=client.query(
      "SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=pg_backend_pid() AND classid=5241 AND objid=7001 AND objsubid=2 AND granted) AS held"
    ).then(({rows})=>{
      if(!active||!rows[0].held)throw new Error('Trava perdida.');
      clearTimeout(expiry);
      expiry=setTimeout(()=>lost('lock.heartbeat_timeout'),5000);
      expiry.unref();
    }).catch(error=>{lost('lock.verify',error);throw error;}).finally(()=>{probe=null;});
    return probe;
  }
  client.on('error',err=>lost('lock.connection_error',err));
  client.on('end',()=>lost('lock.connection_closed'));
  // The newest event is also the restart checkpoint, even after a long outage.
  const prune=()=>client.query("DELETE FROM baileys_connection_events WHERE created_at < now()-interval '90 days' AND id < (SELECT max(id) FROM baileys_connection_events)");
  try{
    await client.connect();
    const result=await client.query('SELECT pg_try_advisory_lock(5241, 7001) AS owner');
    if(!result.rows[0].owner){await client.end();return null;}
    active=true;
    await prune();
    const history=(await client.query(
      'SELECT created_at AS "at",status,reason,code,attempt,retry_at AS "retryAt",bad_mac AS "badMac",decrypt_failures AS "decryptFailures",recovery_required AS "recoveryRequired",last_manual_at AS "lastManualAt" FROM baileys_connection_events ORDER BY id DESC LIMIT 40'
    )).rows;
    // Status history is paged. Count the whole current recovery cycle.
    const badSessions=(await client.query(`
      SELECT count(*)::int AS failures FROM baileys_connection_events
      WHERE code=500 AND id>COALESCE((
        SELECT max(id) FROM baileys_connection_events
        WHERE reason IN ('Transporte aberto por 2 minutos','Conexão estável por 2 minutos','Desconexão manual autorizada')
      ),0)`)).rows[0].failures;
    await verify();
    heartbeat=setInterval(()=>verify().catch(()=>{}),1500);
    heartbeat.unref();
    pruning=setInterval(()=>prune().catch(err=>lost('lock.prune',err)),86400000);
    pruning.unref();
    // On an unclean handover allow the previous socket's five-second
    // watchdog to expire before granting a new transport access.
    if(['connected','connecting','reconnecting','qr'].includes(history[0]?.status)){
      await wait(6000);
      await verify();
    }
    return {
      history,badSessions,verify,
      async fence(tx){
        if(!active)throw new Error('Trava perdida.');
        const rows=await tx.$queryRaw`SELECT EXISTS(
          SELECT 1 FROM pg_locks WHERE locktype='advisory' AND pid=${client.processID}::integer
          AND classid=5241 AND objid=7001 AND objsubid=2 AND granted
        ) AS held`;
        if(!active||!rows[0]?.held){
          lost('lock.write_fence');
          throw new Error('Trava perdida durante gravação da sessão.');
        }
      },
      async record(event){
        const {status,reason,code,attempt,retryAt,badMac,decryptFailures,recoveryRequired,lastManualAt}=event;
        await verify();
        await client.query(
          'INSERT INTO baileys_connection_events(status,reason,code,attempt,retry_at,bad_mac,decrypt_failures,recovery_required,last_manual_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)',
          [status,reason,code,attempt,retryAt,badMac,decryptFailures,!!recoveryRequired,lastManualAt]);
      },
      async release(){
        clear();
        await client.end();
      }
    };
  }catch(error){
    clear();
    await client.end().catch(()=>{});
    throw error;
  }
}
