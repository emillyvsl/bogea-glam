import React,{useEffect,useRef,useState} from 'react';
import {X} from 'lucide-react';
import BookingCalendar from './booking-calendar';
import BookingServiceDuration from './booking-service-duration';
import {freeSlots} from './booking-slots.mjs';
import {api,dateLabel,money} from './api';
import {canComplement} from './service-complements';

export default function ManualAppointmentDialog({changeService,form,services,professionals,reserved,onDismiss,onApply}){
  const dialog=useRef(null);
  const title=useRef(null);
  const mainId=form.serviceIds[0];
  const [stage,setStage]=useState(changeService?'service':'date');
  const [ids,setIds]=useState(changeService?[]:[mainId]);
  const [professionalId,setProfessionalId]=useState(changeService?'':form.professionalId);
  const [durations,setDurations]=useState(changeService||!form.serviceDurations[mainId]?{}:{[mainId]:form.serviceDurations[mainId]});
  const [date,setDate]=useState(form.date);
  const [slots,setSlots]=useState(null);
  const [error,setError]=useState('');
  const [retry,setRetry]=useState(0);
  const selected=ids.map(id=>services.find(s=>s.id===id));
  const eligible=professionals.filter(p=>p.active&&(p.allServices||ids.every(id=>p.serviceIds.includes(id))));
  const professional=eligible.find(p=>String(p.id)===professionalId);
  const serviceIds=ids.join(',');
  const serviceDurations=JSON.stringify(durations);
  const available=freeSlots(slots||[],reserved,date);

  useEffect(()=>{
    const node=dialog.current;
    node.showModal();
    return ()=>node.close();
  },[]);
  useEffect(()=>{
    dialog.current.scrollTop=0;
    title.current.focus({preventScroll:true});
  },[stage]);
  useEffect(()=>{
    if(stage!=='time')return;
    const controller=new AbortController();
    setError('');
    setSlots(null);
    api('/admin/availability?'+new URLSearchParams({date,professionalId,serviceIds,serviceDurations}),{signal:controller.signal})
      .then(data=>{if(!controller.signal.aborted)setSlots(data.slots);})
      .catch(err=>{if(!controller.signal.aborted)setError(err.message);});
    return ()=>controller.abort();
  },[stage,date,professionalId,serviceIds,serviceDurations,retry]);

  function chooseServices(next){
    setIds(next);
    setDurations(Object.fromEntries(Object.entries(durations).filter(([id])=>next.includes(Number(id)))));
    if(!professional?.allServices&&!next.every(id=>professional?.serviceIds.includes(id)))setProfessionalId('');
  }
  function chooseDate(value){
    setDate(value);
    setSlots(null);
    setError('');
    setStage('time');
  }
  return <dialog className="manual-appointment-dialog" ref={dialog} aria-labelledby="new-appointment-title"
    onCancel={e=>{e.preventDefault();onDismiss();}}>
    <header>
      <div><small>Atendimento {reserved.length+1}</small>
        <h2 id="new-appointment-title" tabIndex={-1} ref={title}>
          {stage==='service'?'Escolha o serviço':stage==='date'?'Escolha o dia':'Escolha o horário'}
        </h2>
      </div>
      <button type="button" aria-label="Fechar" onClick={onDismiss}><X size={20}/></button>
    </header>
    {stage==='service'?<form className="manual-dialog-fields" onSubmit={e=>{e.preventDefault();if(professional&&ids.length)setStage('date');}}>
      <label>Serviço
        <select required value={ids[0]||''} onChange={e=>chooseServices([Number(e.target.value)])}>
          <option value="" disabled>Selecione um serviço</option>
          {services.filter(s=>s.category.trim().toUpperCase()!=='ADICIONAIS').map(s=>
            <option key={s.id} value={s.id}>{s.name} · {money(s.price)}</option>)}
        </select>
      </label>
      {services.filter(s=>canComplement(selected[0],s)).map(s=>
        <label className="check-label" key={s.id}>
          <input type="checkbox" checked={ids.includes(s.id)} onChange={e=>chooseServices(e.target.checked?[...ids,s.id]:ids.filter(id=>id!==s.id))}/>
          {s.name} · {money(s.price)}
        </label>)}
      <label>Profissional
        <select required disabled={!ids.length} value={professionalId} onChange={e=>setProfessionalId(e.target.value)}>
          <option value="">Selecione uma profissional</option>
          {eligible.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {!!ids.length&&!eligible.length&&<p role="alert">Nenhuma profissional ativa realiza esta seleção.</p>}
      {selected.map(s=><BookingServiceDuration key={s.id} service={s} duration={durations[s.id]??s.duration}
        onChange={value=>setDurations({...durations,[s.id]:value})}/>)}
      <button className="primary-button" disabled={!professional||!ids.length}>Escolher dia</button>
    </form>:<>
      <p>{selected.map(s=>s.name).join(' + ')} · {professional?.name}</p>
      {stage==='date'?<div className="manual-calendar">
        <BookingCalendar admin professionalId={professionalId} serviceId={serviceIds} serviceDurations={serviceDurations}
          selected={date} onChoose={chooseDate} onMonthChange={()=>setDate('')}/>
      </div>:<>
        <strong>{dateLabel(date)}</strong>
        {error?<p role="alert">{error} <button type="button" onClick={()=>setRetry(n=>n+1)}>Tentar novamente</button></p>
          :!slots?<p role="status">Buscando horários…</p>
          :!available.length?<p role="status">Nenhum horário disponível para esta reserva. Escolha outro dia.</p>
          :<div className="manual-dialog-slots">{available.map(slot=>
            <button type="button" key={slot.start} onClick={()=>onApply({serviceIds:ids,professionalId,serviceDurations:durations,date,startMinute:slot.start},slots)}>
              <strong>{slot.label}–{slot.endLabel}</strong>
              <small>{money(slot.totalPrice)}</small>
              {slot.overlapping&&<small>Encaixe</small>}
            </button>)}</div>}
      </>}
    </>}
    <footer>
      {stage!=='service'&&<button type="button" className="outline-button" onClick={()=>setStage(stage==='time'?'date':'service')}>
        {stage==='time'?'← Alterar dia':'← Serviço e profissional'}
      </button>}
      <button type="button" className="outline-button" onClick={onDismiss}>Cancelar</button>
    </footer>
  </dialog>;
}
