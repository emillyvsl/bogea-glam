import {groupClients} from './client-records.mjs';
import React,{useMemo,useState} from 'react';
import {formatWhatsApp} from './phone';

const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
const date=value=>value?value.split('-').reverse().join('/'):'Não informada';

export default function ClientsView({bookings}){
  const [search,setSearch]=useState(''),[selectedId,setSelectedId]=useState(null);
  const clients=useMemo(()=>groupClients(bookings),[bookings]);
  const selected=clients.find(c=>c.id===selectedId);
  const filtered=clients.filter(c=>normalize(`${c.name} ${c.email||''} ${c.phone}`).includes(normalize(search))||search.replace(/\D/g,'').length>=3&&c.phone.replace(/\D/g,'').includes(search.replace(/\D/g,'')));
  if(selected){
    let phone=selected.phone.replace(/\D/g,'');if(phone.length<=11)phone='55'+phone;
    return <section className="crud-editor client-details"><div className="service-editor-back"><button type="button" className="outline-button" onClick={()=>setSelectedId(null)}>← Voltar à lista</button></div><section className="editor"><h2>{selected.name}</h2><dl className="booking-detail-grid"><div><dt>WhatsApp</dt><dd><a href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer">{formatWhatsApp(selected.phone)}</a></dd></div><div><dt>E-mail</dt><dd>{selected.email?<a href={`mailto:${selected.email}`}>{selected.email}</a>:'Não informado'}</dd></div><div><dt>Data de nascimento</dt><dd>{date(selected.birthDate)}</dd></div></dl></section><section className="editor"><h3>Histórico de atendimentos</h3><p>{selected.records.length} atendimento(s)</p><div className="crud-table-scroll"><table className="crud-table"><thead><tr><th>Data e horário</th><th>Serviços</th><th>Profissional</th><th>Situação</th><th>Protocolo</th></tr></thead><tbody>{selected.records.map(b=><tr key={b.id}><td data-label="Data e horário">{date(b.booking_date)}<small>{b.start}–{b.end}</small></td><td data-label="Serviços">{b.services.map((name,i)=><div key={i}>{name}</div>)}</td><td data-label="Profissional">{b.professional_name||'Não informado'}</td><td data-label="Situação">{b.status}{b.cancellation_reason&&<small>Motivo: {b.cancellation_reason}</small>}</td><td data-label="Protocolo">{b.protocol||'Não informado'}</td></tr>)}</tbody></table></div></section></section>;
  }
  return <section className="crud-list clients-panel"><div className="crud-list-header"><div className="crud-record-count"><strong>{clients.length}</strong> cliente(s)</div><label className="crud-search">Buscar cliente<input type="search" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Nome, WhatsApp ou e-mail"/></label></div><div className="crud-table-scroll"><table className="crud-table"><thead><tr><th>Cliente</th><th>WhatsApp</th><th>E-mail</th><th>Atendimentos</th><th>Ações</th></tr></thead><tbody>{filtered.map(c=><tr key={c.id} className="client-table-row" onClick={()=>setSelectedId(c.id)}><td data-label="Cliente"><strong>{c.name}</strong></td><td data-label="WhatsApp">{formatWhatsApp(c.phone)}</td><td data-label="E-mail">{c.email||'Não informado'}</td><td data-label="Atendimentos">{c.records.length}</td><td data-label="Ações"><button type="button" className="outline-button" aria-label={`Ver dados e histórico de ${c.name}`} onClick={()=>setSelectedId(c.id)}>Ver dados e histórico</button></td></tr>)}</tbody></table></div>{!filtered.length&&<p className="crud-empty">Nenhuma cliente encontrada.</p>}</section>;
}
