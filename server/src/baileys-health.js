// Counts only. Never pass Baileys objects, errors or logger bindings to stdout.
import {classify,libraryEvent} from './baileys-diagnostics.js';
export function monitorSignal(counts,now=Date.now,report=()=>{}){
  const initial=()=>({at:now(),mac:counts.badMac,fail:counts.decryptFailures,
    decryptByCause:{},envelopes:0,retries:0,limits:0,writesFailed:0,mappingErrors:0,receipts:0,acks:0,historyReceipts:0});
  let window=initial(),previous=null,lastActivity=null,lastWrite=null,writeFailures=0;
  const affected=new Set();
  const limit=10000;
  function sample(){
    const {at,mac,fail,...stats}=window;
    return {...stats,windowMs:now()-at,badMac:counts.badMac-mac,decryptFailures:counts.decryptFailures-fail,
      uniqueAffected:affected.size,uniqueCapped:affected.size===limit};
  }
  function rotate(){
    previous=sample();
    window=initial();
    affected.clear();
    return previous;
  }
  function health(connected,held){
    const frames=[sample(),previous].filter(Boolean);
    if(frames.some(s=>s.writesFailed||s.decryptFailures>=10||s.envelopes>=10||s.badMac>=100))return 'unhealthy';
    if(!connected)return 'unknown';
    if(!held)return 'unhealthy';
    if(frames.some(s=>s.decryptFailures||s.badMac||s.envelopes||s.retries||s.limits||s.mappingErrors))return 'degraded';
    return lastActivity!==null&&now()-lastActivity<120000&&lastWrite!==null?'healthy':'unknown';
  }
  function logger(active){
    // 7.2.4 ILogger. Only aggregate known events, never forward raw context.
    return {
      level:'debug',child(){return this;},trace(){},
      debug(ctx,msg){
        if(!active())return;
        if(msg==='reached retry limit with new retry manager'||msg==='reached retry limit')window.limits++;
        if(msg==='sending receipt for messages'){
          const type=ctx?.attrs?.type;
          if(type==='hist_sync')window.historyReceipts++;
          if(type===undefined||type==='inactive'){window.receipts++;lastActivity=now();}
        }
      },
      info(ctx,msg){if(active()&&msg==='sent retry receipt')window.retries++;},
      warn(ctx,msg){
        if(!active())return;
        if(msg==='Failed to store LID mapping')window.mappingErrors++;
        const stage=libraryEvent(ctx,msg);
        if(stage)report(stage,ctx?.err??ctx?.error);
      },
      error(ctx,msg){
        if(!active())return;
        if(msg!=='failed to decrypt message'){
          const stage=libraryEvent(ctx,msg);
          if(stage)report(stage,ctx?.err??ctx?.error);
          return;
        }
        window.envelopes++;
        // libsignal 7 reports one structured failure, not the old console burst.
        counts.decryptFailures++;
        const {code}=classify(ctx?.err,true);
        window.decryptByCause[code]=(window.decryptByCause[code]??0)+1;
        if(code==='BAD_MAC')counts.badMac++;
        const id=ctx?.key?.id;
        if(typeof id==='string'&&id.length>0&&id.length<=256&&affected.size<limit)affected.add(id);
      }
    };
  }
  return {logger,sample,rotate,health,
    opened(){lastActivity=null;},
    confirmed(){window.acks++;lastActivity=now();},
    persisted(){lastWrite=new Date(now());},
    failed(){window.writesFailed++;writeFailures++;},
    metrics(){return {lastWrite,writeFailures,badMacTotal:counts.badMac,decryptFailuresTotal:counts.decryptFailures};}
  };
}
