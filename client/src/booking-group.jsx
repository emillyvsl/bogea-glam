import React from 'react';
import {dateLabel,money,time} from './api';

export function appointment({date,professionalId,serviceIds,serviceDurations},slot,services,professionals){
  if(!slot)return null;
  return {date,professionalId:Number(professionalId),serviceIds,serviceDurations,
    startMinute:slot.start,end:slot.end,expectedTotalPrice:slot.totalPrice,
    label:services.map(s=>s.name).join(', '),professional:professionals.find(p=>p.id===Number(professionalId))?.name};
}


export default function BookingGroup({items,setItems,current,onRemoveCurrent,onAdd,busy,extraServices}){
  function remove(index){
    if(index===items.length)onRemoveCurrent();
    else setItems(items.filter((_,n)=>n!==index));
  }
  const rows=current?[...items,current]:items;
  if(!rows.length)return null;
  const cents=rows.reduce((sum,i)=>sum+Math.round(i.expectedTotalPrice*100),0);
  return <section className="booking-group" aria-label="Resumo da reserva">
    <strong>{rows.length} {rows.length===1?'atendimento':'atendimentos'}</strong>
    {rows.map((i,index)=><div className="group-line" key={index}>
      <div><b>{i.label}</b><br/>{dateLabel(i.date)} · {time(i.startMinute)}–{time(i.end)} · {i.professional}</div>
      <div>{money(i.expectedTotalPrice)} <button type="button" className="back-button" disabled={busy} aria-label={`Remover ${i.label} às ${time(i.startMinute)}`} onClick={()=>remove(index)}>Remover</button></div>
    </div>)}
    <strong>Total {money(cents/100)} · Sinal de 30% {money(Math.round(cents*.3)/100)}</strong>
    {current&&onAdd&&rows.length<30&&<div className="group-actions">
      <button type="button" className="outline-button" disabled={busy} onClick={()=>onAdd(false)}>+ Outro horário para o mesmo serviço</button>
      {extraServices?<select className="extra-service-select" aria-label="Adicionar outro serviço" value="" disabled={busy} onChange={e=>onAdd(Number(e.target.value))}>
        <option value="" disabled>+ Adicionar outro serviço</option>
        {extraServices.map(s=><option key={s.id} value={s.id}>{s.name} · {money(s.price)} · {s.duration} min</option>)}
      </select>:<button type="button" className="outline-button" disabled={busy} onClick={()=>onAdd(true)}>+ Adicionar outro serviço</button>}
    </div>}
  </section>;
}
