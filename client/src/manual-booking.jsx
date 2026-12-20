import ManualAppointmentDialog from './manual-appointment-dialog';
import {freeSlots} from './booking-slots.mjs';
import BookingGroup,{appointment} from './booking-group';
import {formatWhatsApp} from './phone';
import BookingCalendar from './booking-calendar';
import BookingServiceDuration from './booking-service-duration';
import React,{useEffect,useState} from 'react';
import {Search,X,Plus,ChevronDown} from 'lucide-react';
import {api,money,dateLabel,time} from './api';

const normalized=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export default function ManualBooking({workspace,save,onCancel}){
  const [items,setItems]=useState([]);
  const [form,setForm]=useState({clientName:'',internalNotes:'',birthDate:'',birthdayConsent:false,whatsapp:'',clientEmail:'',serviceIds:[],serviceDurations:{},professionalId:'',date:'',startMinute:null,whatsappConsent:false,followUpConsent:false,depositReceived:false});
  const [slots,setSlots]=useState([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[query,setQuery]=useState(''),[refresh,setRefresh]=useState(0);
  const [clientOptions,setClientOptions]=useState([]),[clientSearchOpen,setClientSearchOpen]=useState(false),[clientSearchBusy,setClientSearchBusy]=useState(false),[clientSearchError,setClientSearchError]=useState('');
  useEffect(()=>{
    setClientOptions([]);setClientSearchError('');setClientSearchBusy(false);
    if(!clientSearchOpen||form.clientName.trim().length<2)return;
    const controller=new AbortController();setClientSearchBusy(true);
    const timer=setTimeout(()=>api('/admin/clients/search?'+new URLSearchParams({q:form.clientName.trim()}),{signal:controller.signal}).then(data=>{if(!controller.signal.aborted)setClientOptions(data.clients);}).catch(error=>{if(!controller.signal.aborted)setClientSearchError(error.message);}).finally(()=>{if(!controller.signal.aborted)setClientSearchBusy(false);}),250);
    return()=>{clearTimeout(timer);controller.abort();};
  },[form.clientName,clientSearchOpen]);
  function selectClient(client){
    setForm(current=>({...current,clientName:client.name,followUpConsent:false,whatsapp:formatWhatsApp(client.whatsapp),clientEmail:client.email,birthDate:client.birthDate,birthdayConsent:client.birthdayConsent===true,whatsappConsent:client.whatsappConsent===true}));
    setClientSearchOpen(false);setClientOptions([]);
  }
  const services=workspace.services.filter(s=>s.active),selected=form.serviceIds.map(id=>services.find(s=>s.id===id)).filter(Boolean);
  const eligible=workspace.professionals.filter(p=>p.active&&(p.allServices||form.serviceIds.every(id=>p.serviceIds.includes(id))));
  const available=freeSlots(slots,items,form.date);
  const chosenSlot=available.find(value=>value.start===form.startMinute);
  const current=appointment(form,chosenSlot,selected,workspace.professionals);
  function removeCurrent(){
    const previous=items.at(-1);
    setItems(items.slice(0,-1));
    setSlots([]);
    setForm({...form,serviceIds:previous?.serviceIds??[],serviceDurations:previous?.serviceDurations??{},
      professionalId:previous?String(previous.professionalId):'',date:previous?.date??'',startMinute:previous?.startMinute??null});
    setRefresh(value=>value+1);
    setQuery('');
  }
  const [dialog,setDialog]=useState(null);
  const addedSlots=React.useRef(null);
  function addAppointment(changeService){
    setDialog({changeService});
  }
  function applyAppointment(selection,daySlots){
    addedSlots.current=daySlots;
    setItems([...items,current]);
    setForm({...form,...selection});
    setSlots(daySlots);
    setRefresh(n=>n+1);
    setQuery('');
    setDialog(null);
    requestAnimationFrame(()=>document.querySelector('.manual-booking .booking-group')?.scrollIntoView({block:'center'}));
  }
  const serviceKey=form.serviceIds.join(',');
  const serviceDurations=JSON.stringify(form.serviceDurations);
  const filtered=services.filter(s=>normalized(`${s.name} ${s.category}`).includes(normalized(query)));
  function toggleService(id){
    setForm(current=>{
      const serviceIds=current.serviceIds.includes(id)?current.serviceIds.filter(value=>value!==id):[...current.serviceIds,id];
      const professional=workspace.professionals.find(p=>String(p.id)===current.professionalId);
      const compatible=professional?.active&&(professional.allServices||serviceIds.every(value=>professional.serviceIds.includes(value)));
      const serviceDurations={...current.serviceDurations};
      delete serviceDurations[id];
      return {...current,serviceIds,serviceDurations,professionalId:compatible?current.professionalId:'',date:'',startMinute:null};
    });
  }
  useEffect(()=>{
    if(addedSlots.current){
      addedSlots.current=null;
      return;
    }
    setSlots([]);setError('');setBusy(false);
    if(!serviceKey||!form.professionalId||!/^\d{4}-\d{2}-\d{2}$/.test(form.date))return;
    const controller=new AbortController();setBusy(true);
    api(`/admin/availability?${new URLSearchParams({date:form.date,professionalId:form.professionalId,serviceIds:serviceKey,serviceDurations})}`,{signal:controller.signal})
      .then(data=>{
        if(controller.signal.aborted)return;
        setSlots(data.slots);
        setForm(current=>data.slots.some(slot=>slot.start===current.startMinute)?current:{...current,startMinute:null});
      })
      .catch(err=>{if(!controller.signal.aborted)setError(err.message);})
      .finally(()=>{if(!controller.signal.aborted)setBusy(false);});
    return()=>controller.abort();
  },[form.date,form.professionalId,serviceKey,serviceDurations,refresh]);
  async function submit(event){
    event.preventDefault();
    if(!chosenSlot){setError('Escolha um horário disponível antes de confirmar.');return;}
    if(await save('/bookings/manual',{...form,items:[...items,current],expectedTotalPrice:chosenSlot?.totalPrice,professionalId:Number(form.professionalId)})){
      setItems([]);
      setForm(current=>({...current,clientName:'',internalNotes:'',birthDate:'',birthdayConsent:false,whatsapp:'',clientEmail:'',serviceDurations:{},startMinute:null,whatsappConsent:false,followUpConsent:false,depositReceived:false}));setRefresh(value=>value+1);
    }
  }
  return <><form className="editor manual-booking" onSubmit={submit}><h3 className="manual-section-title">Dados da responsável</h3>

    <div className="form-grid"><div className="client-autocomplete"><label>Cliente<input placeholder="Digite o nome para buscar ou cadastrar" autoComplete="off" required value={form.clientName} aria-expanded={clientSearchOpen&&clientOptions.length>0} aria-controls="manual-client-options" onFocus={()=>setClientSearchOpen(true)} onKeyDown={e=>{if(e.key==='Escape')setClientSearchOpen(false);}} onChange={e=>{setForm({...form,clientName:e.target.value});setClientSearchOpen(true);}}/></label>{clientSearchOpen&&form.clientName.trim().length>=2&&<div id="manual-client-options" className="client-suggestions">{clientSearchBusy?<p role="status">Buscando clientes…</p>:clientSearchError?<p role="alert">{clientSearchError}</p>:clientOptions.length?<><p>Selecione uma cliente para preencher os dados.</p>{clientOptions.map(client=><button type="button" key={client.id} onClick={()=>selectClient(client)}><strong>{client.name}</strong><span>{formatWhatsApp(client.whatsapp)}{client.email?` · ${client.email}`:''}</span></button>)}</>:<p role="status">Nenhuma cliente encontrada. Continue preenchendo para cadastrar.</p>}<button type="button" className="client-search-dismiss" onClick={()=>setClientSearchOpen(false)}>Fechar sugestões</button></div>}</div><label>WhatsApp com DDD<input placeholder="(68) 99999-9999" autoComplete="tel" type="tel" inputMode="numeric" pattern="\([0-9]{2}\) [0-9]{4,5}-[0-9]{4}" title="Informe o DDD e o número do WhatsApp" required value={form.whatsapp} onChange={e=>setForm({...form,whatsapp:formatWhatsApp(e.target.value)})}/></label></div>
    <label>Data de nascimento (opcional)<input type="date" autoComplete="bday" value={form.birthDate||''} onChange={e=>setForm({...form,birthDate:e.target.value})}/></label><label className="check-label"><input type="checkbox" checked={form.birthdayConsent===true} onChange={e=>setForm({...form,birthdayConsent:e.target.checked})}/>Cliente autoriza receber felicitações de aniversário pelo WhatsApp.</label><label>E-mail da cliente (opcional)<input placeholder="cliente@email.com" autoComplete="email" type="email" maxLength={254} value={form.clientEmail} onChange={e=>setForm({...form,clientEmail:e.target.value})}/></label>
    <label>Observação interna (opcional)<textarea rows={3} maxLength={2000} value={form.internalNotes||''} onChange={e=>setForm({...form,internalNotes:e.target.value})} placeholder="Ex.: permuta, indicação da Maria ou detalhes do atendimento"/><small>Visível apenas no gerenciador. Não será enviada à cliente.</small></label>
    <fieldset className="manual-service-picker"><legend className="manual-section-title">Serviços do atendimento</legend>
      <div className="manual-service-field">
        <label className="manual-service-add"><Plus size={18} aria-hidden="true"/><span>{selected.length?'Adicionar outro serviço':'Escolher serviço'}</span><ChevronDown size={17} aria-hidden="true"/><select aria-label="Adicionar serviço" value="" onChange={e=>{const id=Number(e.target.value);if(!id)return;toggleService(id);setQuery('');}}>
          <option value="">Selecione um serviço</option>
          {filtered.filter(service=>!form.serviceIds.includes(service.id)).map(service=><option key={service.id} value={service.id}>{service.name} · {service.category} · {money(service.price)}</option>)}
        </select></label>
        <details className="manual-service-filter"><summary><Search size={14} aria-hidden="true"/>Buscar por nome ou categoria</summary><div className="manual-service-input"><Search size={18} aria-hidden="true"/><input type="search" aria-label="Buscar serviço ou categoria" value={query} placeholder="Nome do serviço ou categoria" onChange={e=>setQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}}/></div>{query&&<small>Abra “Escolher serviço” para ver os resultados.</small>}</details>
        {!filtered.length&&<p role="status">Nenhum serviço encontrado.</p>}
      </div>
      {!!selected.length&&<div className="manual-service-tags" aria-label="Serviços selecionados">{form.serviceIds.map(id=>services.find(service=>service.id===id)).filter(Boolean).map(service=><button type="button" key={service.id} onClick={()=>toggleService(service.id)} aria-label={`Remover ${service.name}`}><span>{service.name}</span><X size={14}/></button>)}</div>}
      {!!selected.length&&<small>{selected.length} serviço(s) · Total {money(selected.reduce((sum,service)=>sum+Number(service.price),0))}</small>}
    </fieldset>
    <h3 className="manual-section-title">Profissional e data</h3><div className="form-grid"><label>Profissional<select required disabled={!form.serviceIds.length} value={form.professionalId} onChange={e=>setForm({...form,professionalId:e.target.value,date:'',startMinute:null})}><option value="">Selecione</option>{eligible.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label></div>
    {!!serviceKey&&!!form.professionalId&&<div className="manual-calendar"><BookingCalendar admin serviceDurations={serviceDurations} key={form.professionalId+':'+serviceKey+':'+refresh} professionalId={form.professionalId} serviceId={serviceKey} selected={form.date} onChoose={date=>setForm(current=>({...current,date,startMinute:null}))} onMonthChange={()=>setForm(current=>({...current,date:'',startMinute:null}))}/></div>}
    {!!form.date&&<p className="manual-selected-date">Data selecionada: <strong>{dateLabel(form.date)}</strong></p>}
    {!!form.serviceIds.length&&!eligible.length&&<p role="status">Nenhuma profissional ativa realiza todos os serviços selecionados. Revise a seleção ou o cadastro da equipe.</p>}
    <fieldset className="manual-time-picker"><legend>Horários disponíveis</legend>{busy?<p role="status">Buscando horários…</p>:error?<p role="alert">{error}</p>:!form.serviceIds.length||!form.professionalId?<p>Selecione os serviços e a profissional para consultar os horários.</p>:!form.date?<p>Escolha a data do atendimento.</p>:available.length?<div className="slots">{available.map(s=><button type="button" aria-pressed={form.startMinute===s.start} className={form.startMinute===s.start?'slot selected':'slot'} key={s.start} onClick={()=>setForm({...form,startMinute:s.start})}>{s.label}<small>até {s.endLabel}</small>{s.surcharge>0&&<small>+ {money(s.surcharge)} de horário extra</small>}</button>)}</div>:<p role="status">Não há horários disponíveis nesta data para os serviços selecionados. Escolha outra data.</p>}{!!serviceKey&&!!form.professionalId&&!!form.date&&!busy&&<button type="button" className="outline-button" onClick={()=>setRefresh(value=>value+1)}>Atualizar horários</button>}</fieldset>
    {!!selected.length&&<div className="form-grid">
      {selected.map(service=><BookingServiceDuration key={service.id} service={service}
        duration={form.serviceDurations[service.id] ?? service.duration}
        onChange={duration=>{
          if(duration===(form.serviceDurations[service.id]??service.duration))return;
          setSlots([]);
          setForm(current=>{
            const serviceDurations={...current.serviceDurations};
            if(duration===service.duration)delete serviceDurations[service.id];
            else serviceDurations[service.id]=duration;
            return {...current,serviceDurations};
          });
        }}/>)}
      </div>}
    {chosenSlot&&<p className="service-surcharge">Neste horário: {money(chosenSlot.totalPrice)}{chosenSlot.surcharge>0?` (inclui ${money(chosenSlot.surcharge)} de taxa)`:""}.</p>}{chosenSlot?.serviceSegments?.length>1&&<div className="service-order-summary"><strong>Ordem dos serviços</strong>{chosenSlot.serviceSegments.map((part,index)=><p key={index}>{part.name}: {time(part.start)}–{time(part.end)}{part.surcharge>0?` · + ${money(part.surcharge)} de horário extra`:""}</p>)}</div>}<BookingGroup onRemoveCurrent={removeCurrent} items={items} setItems={setItems} current={current} onAdd={addAppointment} busy={busy}/><div className="manual-options"><label className="check-label"><input type="checkbox" checked={form.whatsappConsent} onChange={e=>setForm({...form,whatsappConsent:e.target.checked})}/>Cliente autorizou mensagens no WhatsApp</label>
    <label className="check-label"><input type="checkbox" checked={form.followUpConsent} onChange={e=>setForm({...form,followUpConsent:e.target.checked})}/>Cliente autorizou pedidos de avaliação e lembretes de retoque pelo WhatsApp</label>
    <label className="check-label"><input type="checkbox" checked={form.depositReceived} onChange={e=>setForm({...form,depositReceived:e.target.checked})}/>Sinal recebido por outro meio</label>
    </div><div className="manual-submit"><small>O atendimento será confirmado diretamente na agenda.</small><button className="primary-button" disabled={!chosenSlot||busy||!!error||!form.serviceIds.length||!form.professionalId}>Confirmar atendimento</button><button type="button" className="outline-button" onClick={onCancel}>Cancelar</button></div>
  </form>
  {dialog&&<ManualAppointmentDialog changeService={dialog.changeService} form={form}
    services={services} professionals={workspace.professionals} reserved={[...items,current]}
    onDismiss={()=>setDialog(null)} onApply={applyAppointment}/>}
  </>;
}
