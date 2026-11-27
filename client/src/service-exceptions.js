export const weekdays=['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'];
export function modernRule(rule){
  if(rule==null)return rule;
  const result={};
  if(rule.open!==undefined){result.open=rule.open;result.close=rule.close;}
  const extras=[...(rule.extras||[]),...(rule.extra?[rule.extra]:[])];
  if(rule.extraOpen<rule.open)extras.push({open:rule.extraOpen,close:rule.open,fee:rule.extraFee||0});
  if(rule.extraClose>rule.close)extras.push({open:rule.close,close:rule.extraClose,fee:rule.extraFee||0});
  if(extras.length)result.extras=extras.map(extra=>({...extra,fee:extra.fee||0}));
  return result;
}
export function exceptionGroups(hours={}){
  const groups=new Map();
  for(const [day,raw] of Object.entries(hours||{})){
    const rule=modernRule(raw);
    const parts=rule===null?[{type:'closed'}]:[
      ...(rule.open!==undefined?[{type:'custom',open:rule.open,close:rule.close}]:[]),
      ...(rule.extras||[]).map(extra=>({type:'extra',...extra}))
    ];
    for(const part of parts){const key=JSON.stringify(part);if(!groups.has(key))groups.set(key,{...part,key,days:[]});groups.get(key).days.push(Number(day));}
  }
  return [...groups.values()];
}
export function removeException(hours,group,salonHours){
  const result={...hours};
  for(const day of group.days){
    const rule=modernRule(result[day]);
    if(group.type==='closed'){delete result[day];continue;}
    if(!rule)continue;
    if(group.type==='custom'){
      delete rule.open;delete rule.close;
      if(salonHours){
        const normal=salonHours[day];
        rule.extras=(rule.extras||[]).flatMap(extra=>normal?[
          ...(extra.open<normal.open?[{...extra,close:Math.min(extra.close,normal.open)}]:[]),
          ...(extra.close>normal.close?[{...extra,open:Math.max(extra.open,normal.close)}]:[])
        ]:[]);
        rule.extras=rule.extras.map(extra=>extra.starts?{...extra,starts:extra.starts.filter(start=>start>=extra.open&&start<extra.close)}:extra).filter(extra=>!extra.starts||extra.starts.length);
      }
    }
    else rule.extras=(rule.extras||[]).filter(extra=>extra.open!==group.open||extra.close!==group.close||(extra.fee||0)!==(group.fee||0));
    if(!rule.extras?.length)delete rule.extras;
    if(Object.keys(rule).length)result[day]=rule;else delete result[day];
  }
  return result;
}
export function nextExtraSlot(hours,salonHours,day,duration,added=[]){
  if(!Number.isInteger(duration)||duration<15||duration>600)return null;
  const rule=modernRule(hours?.[day]),normal=rule?.open!==undefined?rule:salonHours[day];
  if(!normal)return null;
  const open=Math.max(normal.close,...(rule?.extras||[]).map(extra=>extra.close),...added.map(slot=>slot.close));
  return open+duration<=1440?{open,close:open+duration}:null;
}
export function slotsFromException(group,duration){
  if(!Number.isInteger(duration)||duration<15)return [];
  const starts=group.starts||Array.from({length:Math.floor((group.close-group.open)/duration)},(_,index)=>group.open+index*duration);
  return starts.filter(open=>open+duration<=group.close).map(open=>({open,close:open+duration}));
}
