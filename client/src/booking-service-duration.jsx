import React,{useEffect,useState} from 'react';

const durationLabel=minutes=>minutes<60
  ? minutes+' min'
  : Math.floor(minutes/60)+'h'+(minutes%60?' '+minutes%60+' min':'');

export default function BookingServiceDuration({service,duration,disabled,onChange}){
  const extra=duration-service.duration;
  const [draft,setDraft]=useState(extra>0?String(extra):'');

  useEffect(()=>{setDraft(extra>0?String(extra):'');},[extra]);

  return <label>Minutos extras · {service.name}
    <input type="number" inputMode="numeric" min={0} max={1440-service.duration} step={1}
      placeholder="0" value={draft} disabled={disabled} onChange={event=>{
        const input=event.currentTarget;
        setDraft(input.value);
        if(input.validity.valid)onChange(service.duration+Number(input.value));
      }}/>
    <small>Padrão: {durationLabel(service.duration)} · Total neste atendimento: {durationLabel(duration)}</small>
  </label>;
}
