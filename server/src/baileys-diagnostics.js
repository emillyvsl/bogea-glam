// Never serialize errors, library bindings, SQL, socket frames or message keys.
const allowed=new Set([
  'NO_SESSION','INVALID_SESSION','INVALID_KEY','INVALID_MESSAGE','DUPLICATE_MESSAGE',
  'MISSING_PRE_KEY','INVALID_BUNDLE','SENDER_KEY_ERROR','UNTRUSTED_IDENTITY',
  'LEGACY_SESSION_IMPORT_LIMIT','LEGACY_FORMAT_UNREPRESENTABLE','PROTOCOL_ERROR',
  'ECONNRESET','ECONNREFUSED','ECONNABORTED','EPIPE','ETIMEDOUT','EAI_AGAIN',
  'ENOTFOUND','ENETUNREACH','EHOSTUNREACH','CERT_HAS_EXPIRED','UND_ERR_CONNECT_TIMEOUT',
  'P1000','P1001','P1002','P1008','P1017','P2002','P2010','P2021','P2022','P2024','P2028','P2034',
  '08006','08003','23505','40001','40P01','42P01','53300','57014','57P01','57P03'
]);
export function classify(error,signal=false){
  let code='UNKNOWN',statusCode=null;
  for(let e=error,i=0;e&&i<4;e=e.cause,i++){
    const status=e.output?.statusCode??e.statusCode;
    if(Number.isInteger(status)&&status>=100&&status<=599)statusCode??=status;
    if(code!=='UNKNOWN')continue;
    if(e.invalidAuth)code='AUTH_UNREADABLE';
    else if(e.invalidDestination)code='DESTINATION_NOT_FOUND';
    else if(e.duplicate)code='DUPLICATE_OPERATION';
    else if(signal&&typeof e.message==='string'&&/BadMac|Bad MAC|authentication failed/i.test(e.message))code='BAD_MAC';
    else if(allowed.has(e.code))code=e.code;
    else if(e.name==='TimeoutError'||e.message==='Query read timeout')code='TIMEOUT';
    else if(e.name==='AbortError')code='ABORTED';
    else if(e.message==='Socket fechado.'||e.message==='Conexão substituída.')code='SOCKET_UNAVAILABLE';
    else if(e.message==='Envio sem confirmação.')code='MISSING_MESSAGE_ID';
  }
  return {code,statusCode};
}

const events=new Map([
  ['error in sending keep alive','keepalive.failed'],
  ['keep alive called when WS not open','keepalive.closed'],
  ['error in validating connection','connection.validation'],
  ['stream errored out','connection.stream'],
  ['error in decoding frame','frame.decode'],
  ['error in handling received frame','frame.receive'],
  ['failed to request offline batch','offline.batch'],
  ['Failed to store LID mapping','lid.mapping'],
  ['Failed to create own LID session','lid.own_session'],
  ['Failed to upload pre-keys to server','prekeys.upload'],
  ['Failed to check/upload pre-keys during initialization','prekeys.initialize'],
  ['sent retry receipt, but failed to save its keys','retry.persist_keys'],
  ['failed to process sender key distribution message','signal.sender_key']
]);
export function libraryEvent(ctx,msg){
  if(typeof ctx==='string'&&ctx.includes('DISABLING ALL SYNC BY shouldSyncHistoryMsg'))return 'config.initial_lid_sync_disabled';
  return events.get(msg);
}

// One immediate example per category, followed by counts only.
export function diagnosticLog(context,clock=Date.now,emit=event=>console.warn('[baileys]',JSON.stringify(event))){
  const seen=new Map();
  let since=clock();
  function flush(){
    const repeated={};
    for(const [key,count] of seen)if(count>1)repeated[key]=count-1;
    if(Object.keys(repeated).length)emit({...context(),at:new Date(clock()),event:'diagnostic.summary',windowMs:clock()-since,repeated});
    seen.clear();since=clock();
  }
  function report(stage,error){
    if(clock()-since>=60000)flush();
    const {code,statusCode}=classify(error);
    const key=stage+'.'+code;
    const count=(seen.get(key)||0)+1;
    seen.set(key,count);
    if(count===1)emit({...context(),at:new Date(clock()),event:'diagnostic',stage,code,statusCode});
  }
  return {report,flush};
}
