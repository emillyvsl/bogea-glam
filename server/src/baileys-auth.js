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
export async function databaseAuth(db,onFailure=()=>{},fence=async()=>{}){
  const read=async id=>{const row=await db.baileysAuth.findUnique({where:{id}});if(!row)return null;
    try{return decryptAuth(row.encrypted);}
    catch{const error=Object.assign(new Error('Não foi possível ler a sessão salva.'),{invalidAuth:true});onFailure(error);throw error;}};
  const saved=await read('creds');
  if(saved&&(!saved.noiseKey?.private||!saved.signedIdentityKey?.private||!saved.signedPreKey?.keyPair?.private)){
    throw Object.assign(new Error('Credenciais incompletas.'),{invalidAuth:true});
  }
  const creds=saved||initAuthCreds();
  let writes=Promise.resolve(),closed=false,failure;
  const enqueue=work=>{
    if(closed)return Promise.reject(new Error('Sessão encerrada.'));
    const result=writes.then(()=>{if(failure)throw failure;return work();});
    writes=result.catch(err=>{if(!failure){failure=err;onFailure(err);}});
    return result;
  };
  return {
    saved:!!saved,
    state:{creds,keys:{
      async get(type,ids){
        await writes;
        if(failure)throw failure;
        const entries=await Promise.all(ids.map(async id=>{let value=await read(`${type}:${id}`);if(type==='app-state-sync-key'&&value)value=proto.Message.AppStateSyncKeyData.fromObject(value);return [id,value];}));
        return Object.fromEntries(entries);
      },
      set(data){return enqueue(()=>db.$transaction(async tx=>{
        for(const [type,entries] of Object.entries(data))for(const [id,value] of Object.entries(entries)){
          const where={id:`${type}:${id}`};
          if(value==null)await tx.baileysAuth.deleteMany({where});
          else {const encrypted=encryptAuth(value);const row=await tx.baileysAuth.upsert({where,create:{...where,encrypted},update:{encrypted}});if(row.encrypted!==encrypted)throw new Error("Falha ao persistir chaves.");}
        }
        await fence(tx);
      }));}
    }},
    saveCreds:()=>enqueue(()=>db.$transaction(async tx=>{
      const encrypted=encryptAuth(creds);
      const row=await tx.baileysAuth.upsert({where:{id:'creds'},create:{id:'creds',encrypted},update:{encrypted}});
      if(row.encrypted!==encrypted)throw new Error('Falha ao persistir credenciais.');
      await fence(tx);
    })),
    async close(){closed=true;await writes;if(failure)throw failure;}
  };
}
