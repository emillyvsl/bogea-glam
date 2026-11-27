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
export async function databaseAuth(db){
  const read=async id=>{const row=await db.baileysAuth.findUnique({where:{id}});return row?decryptAuth(row.encrypted):null;};
  const creds=await read('creds')||initAuthCreds();
  let writes=Promise.resolve(),closed=false;
  const enqueue=work=>{
    if(closed)return Promise.reject(new Error('Sessão encerrada.'));
    const result=writes.then(work);writes=result.catch(()=>{});return result;
  };
  const put=(id,value)=>db.baileysAuth.upsert({where:{id},create:{id,encrypted:encryptAuth(value)},update:{encrypted:encryptAuth(value)}});
  return {
    state:{creds,keys:{
      async get(type,ids){
        await writes;
        const entries=await Promise.all(ids.map(async id=>{let value=await read(`${type}:${id}`);if(type==='app-state-sync-key'&&value)value=proto.Message.AppStateSyncKeyData.fromObject(value);return [id,value];}));
        return Object.fromEntries(entries);
      },
      set(data){return enqueue(()=>db.$transaction(async tx=>{
        for(const [type,entries] of Object.entries(data))for(const [id,value] of Object.entries(entries)){
          const where={id:`${type}:${id}`};
          if(value==null)await tx.baileysAuth.deleteMany({where});
          else {const encrypted=encryptAuth(value);await tx.baileysAuth.upsert({where,create:{...where,encrypted},update:{encrypted}});}
        }
      }));}
    }},
    saveCreds:()=>enqueue(()=>put('creds',creds)),
    async close(){closed=true;await writes;}
  };
}
