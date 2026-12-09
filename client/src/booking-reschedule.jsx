import React,{useEffect,useState} from 'react';
import {api,money,today} from './api';
import BookingServiceDuration from './booking-service-duration';

export default function BookingReschedule({booking,save}){
  const [editing,setEditing]=useState(false),[date,setDate]=useState(''),[slots,setSlots]=useState([]),[start,setStart]=useState('');
  const [services,setServices]=useState([]),[storedDurations,setStoredDurations]=useState({}),[durationChanges,setDurationChanges]=useState(null);
  const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState('');

  useEffect(()=>{
    setSlots([]);setError('');setLoading(false);
    if(!editing||!date)return;
    const controller=new AbortController();
    const params=new URLSearchParams({date});
    if(durationChanges!==null)params.set('serviceDurations',JSON.stringify(durationChanges));
    setLoading(true);
    api('/bookings/'+booking.id+'/reschedule?'+params,{signal:controller.signal}).then(data=>{
      if(controller.signal.aborted)return;
      setSlots(data.slots);
      setServices(data.services);
      if(durationChanges===null)setStoredDurations(data.serviceDurations);
      setStart(current=>data.slots.some(slot=>String(slot.start)===current)?current:'');
    }).catch(error=>{
      if(!controller.signal.aborted)setError(error.message);
    }).finally(()=>{
      if(!controller.signal.aborted)setLoading(false);
    });
    return()=>controller.abort();
  },[editing,date,booking.id,durationChanges]);

  function open(){
    const bookingDate=booking.booking_date;
    setDate(bookingDate<today()?today():bookingDate);
    setStart(bookingDate<today()?'':String(booking.start_minute));
    setServices([]);setDurationChanges(null);setEditing(true);
  }
  function changeDuration(service,duration){
    const next={...(durationChanges??storedDurations)};
    if(duration===(next[service.id]??service.duration))return;
    if(duration===service.duration)delete next[service.id];
    else next[service.id]=duration;
    setSlots([]);
    setDurationChanges(next);
  }
  const slot=slots.find(item=>String(item.start)===start);

  async function submit(event){
    event.preventDefault();
    if(!slot||loading||saving)return;
    setSaving(true);
    const body={date,startMinute:slot.start,expectedTotalPrice:slot.totalPrice};
    if(durationChanges!==null)body.serviceDurations=durationChanges;
    try{
      if(await save('/bookings/'+booking.id+'/reschedule',body,'PATCH'))setEditing(false);
    }finally{setSaving(false);}
  }

  if(!editing)return <button type="button" className="outline-button booking-reschedule-button" onClick={open}>Alterar data, horário ou duração</button>;

  return <form className="booking-reschedule" onSubmit={submit}>
    <h4>Editar atendimento</h4>
    <label>Data<input type="date" min={today()} value={date} disabled={saving} onChange={event=>{
      const next=event.target.value;
      setSlots([]);setDate(next);setStart(next===booking.booking_date?String(booking.start_minute):'');
    }}/></label>
    <label>Horário<select value={start} disabled={loading||saving} onChange={event=>setStart(event.target.value)}>
      <option value="">Selecione um horário</option>
      {slots.map(slot=><option key={slot.start} value={slot.start}>
        {slot.label}–{slot.endLabel}{slot.surcharge?' · taxa '+money(slot.surcharge):''}
      </option>)}
    </select></label>
    {services.map(service=><BookingServiceDuration key={service.id} service={service}
      duration={(durationChanges??storedDurations)[service.id]??service.duration}
      disabled={saving} onChange={duration=>changeDuration(service,duration)}/>)}
    {loading&&<p role="status">Consultando horários…</p>}
    {error&&<p role="alert">{error}</p>}
    {!loading&&!error&&!slots.length&&<p>Nenhum horário disponível nesta data.</p>}
    {slot&&<p>Término previsto às {slot.endLabel} · Total {money(slot.totalPrice)}</p>}
    <div className="google-actions">
      <button type="submit" className="gold-button" disabled={!slot||loading||saving}>{saving?'Salvando…':'Salvar alterações'}</button>
      <button type="button" className="outline-button" disabled={saving} onClick={()=>setEditing(false)}>Cancelar</button>
    </div>
  </form>;
}
