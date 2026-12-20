import React from 'react';
import BookingCalendar from './booking-calendar';
import {UserRound,Clock3,ChevronRight,Check} from 'lucide-react';
import {dateLabel,money,time} from './api';
export default function BookingSchedule({optionalServices,hasAddons,previousCount,groupActions,stage,setStage,professionals,professionalId,setProfessionalId,date,setDate,slots,slot,setSlot,busy,onRefresh,onBack,onContinue,services,total,deposit}) {
  const summary=React.useRef(null);
  React.useEffect(()=>{
    if(!slot||!summary.current)return;
    summary.current.focus({preventScroll:true});
    summary.current.scrollIntoView({block:'center',behavior:'smooth'});
  },[slot]);
  const professional=professionals.find(p=>String(p.id)===professionalId);
  const choosingProfessional=stage==='professional';
  const chooseProfessional=id=>{setProfessionalId(String(id));setDate('');setSlot(null);};
  const chooseDate=value=>{setDate(value);setSlot(null);};
  const clearDate=()=>{setDate('');setSlot(null);};
  if(stage==='addons')return <section className="schedule-panel">
    <h2>Adicionais para este horário</h2>
    <p><strong>{services[0].name}</strong> · Se preferir apenas o serviço principal, clique em Próximo.</p>
    {optionalServices}
    <p>Total deste atendimento <strong>{money(total)}</strong> · {services.reduce((sum,s)=>sum+s.duration,0)} min</p>
    <button type="button" className="primary-button next-button" disabled={!professionals.length} onClick={()=>{
      if(!professional)setProfessionalId('');
      setStage(professional?'datetime':'professional');
    }}>Próximo <ChevronRight size={17}/></button>
  </section>;
  return <section className="schedule-panel"><button className="back-button" onClick={()=>{setSlot(null);if(choosingProfessional)onBack();else setStage('professional');}}>← {choosingProfessional?'Voltar aos serviços':'Voltar à escolha do profissional'}</button><h2>Dados do agendamento</h2><p><strong>{services.map(s=>s.name).join(' + ')}</strong> · {money(total)} · Sinal deste horário: {money(deposit)}</p><ol className="schedule-stages" aria-label="Etapas do agendamento"><li className={choosingProfessional?'current':'complete'} aria-current={choosingProfessional?'step':undefined}><span>{choosingProfessional?1:<Check size={13}/>}</span>Profissional</li><li className={!choosingProfessional?'current':''} aria-current={!choosingProfessional?'step':undefined}><span>2</span>Dia e horário</li></ol>
  {!slot&&hasAddons&&previousCount>0&&<button type="button" className="back-button" onClick={()=>setStage('addons')}>Editar adicionais</button>}
  {choosingProfessional?<div className="schedule-stage-content"><h3>Quem vai cuidar de você?</h3><p>Escolha um profissional e clique em continuar.</p><div className="professional-options">{professionals.map(p=><button className={`professional-option ${String(p.id)===professionalId?'selected':''}`} aria-pressed={String(p.id)===professionalId} key={p.id} onClick={()=>chooseProfessional(p.id)}><span className="professional-avatar"><UserRound size={24}/></span><span><strong>{p.name}</strong><small>{String(p.id)===professionalId?'Profissional selecionado':'Selecionar profissional'}</small></span>{String(p.id)===professionalId?<Check size={18}/>:<ChevronRight size={18}/>}</button>)}</div>{!professionals.length&&<p>Nenhum profissional está disponível para esse serviço. Volte ao catálogo e escolha outro cuidado.</p>}<button className="primary-button next-button" disabled={!professional} onClick={()=>setStage('datetime')}>Continuar para dia e horário <ChevronRight size={17}/></button></div>:<div className="schedule-stage-content">{!slot&&<><div className="schedule-choice"><UserRound size={18}/><span>Profissional: <strong>{professional?.name}</strong></span></div><h3>{previousCount?'Escolha o próximo horário':'Escolha o dia e o horário'}</h3><p>{previousCount?'Os horários anteriores estão na sua lista. Escolha outro horário neste dia ou selecione outra data.':'Selecione uma data no calendário para ver os horários disponíveis.'}</p><div className="date-time-picker"><BookingCalendar professionalId={professionalId} serviceId={services.map(s=>s.id).join(',')} selected={date} onChoose={chooseDate} onMonthChange={clearDate}/><section className="inline-time-options" aria-label="Horários disponíveis"><h4>{date?dateLabel(date):'Horários disponíveis'}</h4>{!date?<div className="choose-day-placeholder"><Clock3 size={27} strokeWidth={1.5}/><p>Escolha um dia no calendário para ver os horários.</p></div>:<><button className="back-button" onClick={onRefresh} disabled={busy}>Atualizar horários</button>{busy?<p role="status">Consultando horários…</p>:slots.length?<div className="slots">{slots.map(s=><button key={s.start} className={slot?.start===s.start?'slot selected':'slot'} aria-pressed={slot?.start===s.start} onClick={()=>setSlot(s)}>{s.label}<small>até {s.endLabel}</small>{s.surcharge>0&&<small>+ {money(s.surcharge)} de horário extra</small>}</button>)}</div>:<div className="no-slots"><p>Não há horários disponíveis para esse dia. Escolha outra data no calendário.</p></div>}</>}</section></div></>}
    {slot&&<div className="time-selection" ref={summary} tabIndex={-1} role="status">
      <Check size={22} aria-hidden="true"/>
      <div><strong>Horário selecionado</strong><br/>{dateLabel(date)} · {slot.label}–{slot.endLabel} · {professional?.name}</div>
      <button type="button" className="back-button" onClick={()=>{setSlot(null);onRefresh();}}>Alterar dia ou horário</button>
    </div>}{slot?.surcharge>0&&<p className="service-surcharge">Taxa de horário: {money(slot.surcharge)}. Total com a taxa: {money(slot.totalPrice)}. Sinal: {money(slot.deposit)}.</p>}{slot?.serviceSegments?.length>1&&<div className="service-order-summary"><strong>Ordem dos serviços</strong>{slot.serviceSegments.map((part,index)=><p key={index}>{part.name}: {time(part.start)}–{time(part.end)}{part.surcharge>0?` · + ${money(part.surcharge)} de horário extra`:""}</p>)}</div>}{slot&&groupActions}<p className="booking-timezone">Horários de Rio Branco. Serviços longos pausam no almoço e continuam depois.</p>{slot&&<button className="primary-button next-button" disabled={busy} onClick={onContinue}>Continuar para seus dados <ChevronRight size={17}/></button>}</div>}
  </section>;
}

