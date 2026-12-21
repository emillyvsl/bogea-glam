import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';
import {BufferJSON,initAuthCreds,proto} from '@whiskeysockets/baileys';

export const baileysConfigured=()=>process.env.WHATSAPP_PROVIDER==='baileys'&&/^[a-f0-9]{64}$/i.test(process.env.BAILEYS_AUTH_ENCRYPTION_KEY||'');
function key(){
  if(!/^[a-f0-9]{64}$/i.test(process.env.BAILEYS_AUTH_ENCRYPTION_KEY||''))throw new Error('Configure BAILEYS_AUTH_ENCRYPTION_KEY com 64 caracteres hexadecimais.');
  return Buffer.from(process.env.BAILEYS_AUTH_ENCRYPTION_KEY,'hex');
}
export function encryptAuth(value){
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(),iv);
  const content=Buffer.concat([cipher.update(JSON.stringify(value,BufferJSON.replacer),'utf8'),cipher.final()]);
  return [iv,cipher.getAuthTag(),content].map(v=>v.toString('base64')).join('.');
}
export function decryptAuth(value){
  const [iv,tag,content]=value.split('.').map(v=>Buffer.from(v,'base64'));
  const decipher=createDecipheriv('aes-256-gcm',key(),iv);decipher.setAuthTag(tag);
  return JSON.parse(Buffer.concat([decipher.update(content),decipher.final()]).toString('utf8'),BufferJSON.reviver);
}
export async function databaseAuth(db,onFailure=()=>{},fence=async()=>{},onPersisted=()=>{},onRetry=()=>{}){
  const read=async id=>{const row=await db.baileysAuth.findUnique({where:{id}});if(!row)return null;
    try{return decryptAuth(row.encrypted);}
    catch{const error=Object.assign(new Error('Não foi possível ler a sessão salva.'),{invalidAuth:true});onFailure(error);throw error;}};
  const saved=await read('creds');
  if(saved&&(!saved.noiseKey?.private||!saved.signedIdentityKey?.private||!saved.signedPreKey?.keyPair?.private)){
    throw Object.assign(new Error('Credenciais incompletas.'),{invalidAuth:true});
  }
  const creds=saved||initAuthCreds();
  let writes=Promise.resolve(),closed=false,failure;
  async function retryWrite(operation,work){
    for(let n=0;;n++){
      try{return await work();}
      catch(error){
        if(n>=2||!['P1001','P1002','P1008','P1017','P2024','P2034'].includes(error.code))throw error;
        onRetry(operation+'.retry',error);
        await new Promise(resolve=>setTimeout(resolve,250*2**n));
      }
    }
  }
  const enqueue=(operation,work)=>{
    if(closed)return Promise.reject(new Error('Sessão encerrada.'));
    const result=writes.then(()=>{if(failure)throw failure;return retryWrite(operation,work).then(()=>onPersisted());});
    writes=result.catch(err=>{if(!failure){failure=err;onFailure(err,operation);}});
    return result;
  };
  return {
    saved:!!saved,
    state:{creds,keys:{
      async *listIds(type){
        const prefix=type+':';
        let after;
        do{
          await writes;
          if(failure)throw failure;
          if(closed)throw new Error('Sessão encerrada.');
          const rows=await db.baileysAuth.findMany({
            where:{id:{startsWith:prefix,...(after?{gt:after}:{})}},
            orderBy:{id:'asc'},select:{id:true},take:256
          });
          for(const row of rows)yield row.id.slice(prefix.length);
          after=rows.length===256?rows.at(-1).id:null;
        }while(after);
      },
      async get(type,ids){
        if(closed)throw new Error('Sessão encerrada.');
        await writes;
        if(failure)throw failure;
        const entries=await Promise.all(ids.map(async id=>{let value=await read(`${type}:${id}`);if(type==='app-state-sync-key'&&value)value=proto.Message.AppStateSyncKeyData.fromObject(value);return [id,value];}));
        return Object.fromEntries(entries);
      },
      set(data){
        // Snapshot caller-owned buffers before waiting on the previous transaction.
        const changes=[];
        for(const [type,entries] of Object.entries(data)){
          for(const [id,value] of Object.entries(entries)){
            if(value!==undefined)changes.push([{id:`${type}:${id}`},value===null?null:encryptAuth(value)]);
          }
        }
        return enqueue('auth.signal_keys',()=>db.$transaction(async tx=>{
          for(const [where,encrypted] of changes){
            if(encrypted===null)await tx.baileysAuth.deleteMany({where});
            else{
              const row=await tx.baileysAuth.upsert({where,create:{...where,encrypted},update:{encrypted}});
              if(row.encrypted!==encrypted)throw new Error('Falha ao persistir chaves.');
            }
          }
          await fence(tx);
        }));
      }
    }},
    saveCreds:()=>{
      const encrypted=encryptAuth(creds);
      return enqueue('auth.credentials',()=>db.$transaction(async tx=>{
        const row=await tx.baileysAuth.upsert({where:{id:'creds'},create:{id:'creds',encrypted},update:{encrypted}});
        if(row.encrypted!==encrypted)throw new Error('Falha ao persistir credenciais.');
        await fence(tx);
      }));
    },
    async close(){closed=true;await writes;if(failure)throw failure;}
  };
}
