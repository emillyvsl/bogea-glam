import pg from 'pg';

// The app stores one WhatsApp account per database. The lock must stay on
// one dedicated PostgreSQL connection, never on a transaction pool.
export async function acquireOwner(onLost,{url=process.env.DATABASE_URL,Client=pg.Client}={}){
  const client=new Client({connectionString:url,connectionTimeoutMillis:8000,query_timeout:10000,keepAlive:true});
  let active=false,heartbeat,checking=false;
  function lost(){
    if(!active)return;
    active=false;
    clearInterval(heartbeat);
    onLost();
    client.end().catch(()=>{});
  }
  client.on('error',lost);
  client.on('end',lost);
  const recent=async()=> (await client.query(
    'SELECT created_at AS "at",status,reason,code,attempt,retry_at AS "retryAt",bad_mac AS "badMac",decrypt_failures AS "decryptFailures" FROM baileys_connection_events ORDER BY id DESC LIMIT 40'
  )).rows;
  try{
    await client.connect();
    const result=await client.query('SELECT pg_try_advisory_lock(5241, 7001) AS owner');
    if(!result.rows[0].owner){await client.end();return null;}
    active=true;
    const history=await recent();
    if(!active)throw new Error('Conexão com o banco interrompida.');
    heartbeat=setInterval(async()=>{
      if(checking||!active)return;
      checking=true;
      try{await client.query('SELECT 1');}catch{lost();}finally{checking=false;}
    },10000);
    heartbeat.unref();
    return {
      history,
      async record(event){
        const {status,reason,code,attempt,retryAt,badMac,decryptFailures}=event;
        await client.query(
          'INSERT INTO baileys_connection_events(status,reason,code,attempt,retry_at,bad_mac,decrypt_failures) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [status,reason,code,attempt,retryAt,badMac,decryptFailures]);
      },
      async release(){
        active=false;
        clearInterval(heartbeat);
        await client.end();
      }
    };
  }catch(error){
    active=false;
    await client.end().catch(()=>{});
    throw error;
  }
}
