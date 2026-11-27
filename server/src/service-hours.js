import {planAppointment,validDate,localNow} from './scheduling.js';

const range=value=>value&&Number.isInteger(value.open)&&Number.isInteger(value.close)&&value.open>=0&&value.close<=1440&&value.open<value.close;
const fee=value=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=99999&&Math.abs(value*100-Math.round(value*100))<0.000001;
export function validateServiceHours(hours,salonHours){
  if(hours==null)return;
  if(typeof hours!=='object'||Array.isArray(hours))throw new Error('Exceções do serviço inválidas.');
  for(const [day,rule] of Object.entries(hours)){
    if(!/^[0-6]$/.test(day))throw new Error('Dia do serviço inválido.');
    if(rule===null)continue;
    if(!rule||typeof rule!=='object'||Array.isArray(rule))throw new Error('Exceção do serviço inválida.');
    const hasNormal=rule.open!==undefined||rule.close!==undefined;
    if(hasNormal&&!range(rule))throw new Error('Confira o início e o fim do horário próprio.');
    const legacy=rule.extraOpen!==undefined||rule.extraClose!==undefined||rule.extraFee!==undefined;
    if(legacy&&(!hasNormal||!Number.isInteger(rule.extraOpen??rule.open)||!Number.isInteger(rule.extraClose??rule.close)||(rule.extraOpen??rule.open)<0||(rule.extraClose??rule.close)>1440||(rule.extraOpen??rule.open)>rule.open||(rule.extraClose??rule.close)<rule.close||!fee(rule.extraFee??0)))throw new Error('Confira o horário extra e sua taxa.');
    if(rule.extras!==undefined&&(!Array.isArray(rule.extras)||rule.extras.length>96))throw new Error('Use até 96 horários extras por dia.');
    const extras=rule.extras??(rule.extra!==undefined?[rule.extra]:[]);
    for(const extra of extras){
      if(legacy||!range(extra)||!fee(extra.fee??0)||Object.keys(extra).some(key=>!['open','close','fee','starts'].includes(key)))throw new Error('Informe um horário extra válido e uma taxa opcional de até R$ 99.999.');
      if(extra.starts!==undefined&&(!Array.isArray(extra.starts)||!extra.starts.length||extra.starts.length>96||new Set(extra.starts).size!==extra.starts.length||extra.starts.some(start=>!Number.isInteger(start)||start<extra.open||start>=extra.close)))throw new Error('Confira os horários de início adicionados.');
      const normal=hasNormal?rule:salonHours?.[day];
      if(salonHours&&!normal)throw new Error('Defina um horário próprio antes de adicionar horário extra em um dia fechado.');
      if(normal&&extra.open<normal.close&&extra.close>normal.open)throw new Error('A faixa extra deve ficar fora do horário normal do serviço.');
    }
    if(rule.extra!==undefined&&rule.extras!==undefined)throw new Error('Formato de faixa extra inválido.');
    if(extras.some((extra,index)=>extras.some((other,i)=>i<index&&extra.open<other.close&&extra.close>other.open)))throw new Error('As faixas extras não podem se sobrepor.');
    if(!hasNormal&&!extras.length)throw new Error('Escolha uma exceção para este dia.');
    if(Object.keys(rule).some(key=>!['open','close','extraOpen','extraClose','extraFee','extra','extras'].includes(key)))throw new Error('Regra de serviço inválida.');
  }
}

// Normalize old saved rules too; no migration or loss of existing exceptions.
export function serviceDayRule(service,day,baseline){
  const custom=service.hours&&Object.hasOwn(service.hours,day)?service.hours[day]:undefined;
  if(custom===null)return null;
  const normal=custom?.open!==undefined?{open:custom.open,close:custom.close}:baseline;
  const extras=[];
  if(custom?.extra)extras.push({...custom.extra,fee:custom.extra.fee??0});
  if(custom?.extras)extras.push(...custom.extras.map(extra=>({...extra,fee:extra.fee??0})));
  if(custom?.open!==undefined){
    if(custom.extraOpen<custom.open)extras.push({open:custom.extraOpen,close:custom.open,fee:custom.extraFee??0});
    if(custom.extraClose>custom.close)extras.push({open:custom.close,close:custom.extraClose,fee:custom.extraFee??0});
  }
  return normal?{normal,extras}:null;
}
export function candidateStarts({services,salon,professional},date){
  const day=new Date(`${date}T12:00:00Z`).getUTCDay(),baseline=salon.hours[day];
  const starts=new Set(Array.from({length:48},(_,index)=>index*30));
  const pauses=merge([baseline,professional.hours?.[day]].filter(h=>h?.lunchStart!=null).map(h=>({open:h.lunchStart,close:h.lunchEnd})));
  let offsets=[0];
  for(const pause of pauses)offsets=[...offsets,...offsets.map(value=>value+pause.close-pause.open)];
  let prior=0;
  for(const service of services){
    const rule=serviceDayRule(service,day,baseline);
    for(const extra of rule?.extras||[])for(const start of extra.starts||[])for(const pause of offsets)starts.add(start-prior-pause);
    prior+=service.duration;
  }
  return [...starts].filter(start=>Number.isInteger(start)&&start>=0&&start<1440).sort((a,b)=>a-b);
}
function merge(ranges){
  const result=[];
  for(const value of ranges.filter(r=>r.open<r.close).sort((a,b)=>a.open-b.open)){
    const last=result.at(-1);
    if(last&&value.open<=last.close)last.close=Math.max(last.close,value.close);
    else result.push({open:value.open,close:value.close});
  }
  return result;
}
export function servicePlan(ctx,date,start,now=new Date()){
  const {services,salon,professional}=ctx;
  if(!validDate(date)||!Number.isInteger(start)||!services.length||!candidateStarts(ctx,date).includes(start))return null;
  const current=localNow(now);
  if(date<current.date||(date===current.date&&start<=current.minute))return null;
  const day=new Date(`${date}T12:00:00Z`).getUTCDay(),baseline=salon.hours[day];
  if(professional.hours&&!professional.hours[day])return null;
  let cursor=start,surchargeCents=0;
  const segments=[],serviceSegments=[];
  for(const service of services){
    const rule=serviceDayRule(service,day,baseline);
    if(!rule)return null;
    const own=professional.hours?.[day]||rule.normal;
    const allowed=merge([{open:Math.max(rule.normal.open,own.open),close:Math.min(rule.normal.close,own.close)},...rule.extras]);
    if(!allowed.length)return null;
    const pauses=merge([baseline,own].filter(h=>h?.lunchStart!=null).map(h=>({open:h.lunchStart,close:h.lunchEnd})));
    if(serviceSegments.length)for(const pause of pauses)if(cursor>=pause.open&&cursor<pause.close)cursor=pause.close;
    const bounds={open:allowed[0].open,close:allowed.at(-1).close,...(baseline?.lunchStart!=null?{lunchStart:baseline.lunchStart,lunchEnd:baseline.lunchEnd}:{})};
    // Extend only this service's working interval; keep the professional's pauses.
    const ownWithExtra={...own,open:bounds.open,close:bounds.close};
    const plan=planAppointment(date,cursor,service.duration,now,{[day]:bounds},{[day]:ownWithExtra},1);
    if(!plan||plan.segments.some(segment=>!allowed.some(window=>segment.start>=window.open&&segment.end<=window.close)))return null;
    const usedExtra=rule.extras.filter(extra=>plan.segments.some(segment=>{
      const from=Math.max(segment.start,extra.open),to=Math.min(segment.end,extra.close);
      return from<to&&(from<rule.normal.open||to>rule.normal.close);
    }));
    if(usedExtra.some(extra=>extra.starts&&!extra.starts.includes(plan.start)))return null;
    const charge=usedExtra.length?Math.round(Math.max(...usedExtra.map(extra=>extra.fee))*100):0;
    surchargeCents+=charge;
    serviceSegments.push({serviceId:service.id,name:service.name,start:plan.start,end:plan.end,segments:plan.segments,surcharge:charge/100});
    for(const part of plan.segments){const last=segments.at(-1);if(last&&last.end===part.start)last.end=part.end;else segments.push({...part});}
    cursor=plan.end;
  }
  const totalCents=services.reduce((sum,service)=>sum+Math.round(Number(service.price)*100),0)+surchargeCents;
  return {start,end:cursor,segments,serviceSegments,surcharge:surchargeCents/100,totalPrice:totalCents/100,deposit:Math.round(totalCents*.3)/100};
}
