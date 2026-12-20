import ServiceListToolbar from './service-list-toolbar';
import ServiceHoursEditor from './service-hours-editor';
import React,{useState} from 'react';
import { ImagePlus,Pencil,Power,Trash2,ArrowLeft } from 'lucide-react';
import { money } from './api';
import {showError,confirmAction} from './alerts';
import { EditorHeader,StatusBadge } from './crud';
const durationLabel=value=>`${Math.floor(value/60)}h${value%60?String(value%60).padStart(2,'0'):''}`;
const blank=()=>({name:'',category:'',description:'',image:'',duration:'',price:'',active:true,managerOnly:false,hours:{}});
export default function Services({user,professionals=[],services,categories=[],salonHours={},save}) {
  const [form,setForm]=useState(null),[search,setSearch]=useState(''),[filter,setFilter]=useState(''),[category,setCategory]=useState(''),[sort,setSort]=useState('name'),[error,setError]=useState(''),[working,setWorking]=useState(false);
  const [hoursEditing,setHoursEditing]=useState(false);
  const [changes,setChanges]=useState({});
  const assigned=p=>changes[p.id]??(p.allServices||p.serviceIds.includes(form?.id));
  const edit=service=>{setChanges({});setForm(service?{...service,price:String(service.price),duration:String(service.duration)}:blank());setError('');};
  const back=()=>{setForm(null);setError('');};
  const submit=async event=>{
    event.preventDefault();if(hoursEditing){showError('Aplique ou feche a exceção antes de salvar o serviço.');return;}setWorking(true);setError('');
    try{
      if(await save('/admin/services',{...form,professionalChanges:Object.entries(changes).map(([id,enabled])=>({id:Number(id),enabled})),duration:Number(form.duration),price:Number(form.price)}))back();
    }catch(err){setError(err.message);showError(err.message);}finally{setWorking(false);}
  };
  const durationOptions=[...new Set([...Array.from({length:40},(_,i)=>(i+1)*15),...(form?.duration?[Number(form.duration)]:[])])].sort((a,b)=>a-b);
  if(form)return <section className="crud-editor"><button type="button" className="outline-button service-editor-back" disabled={working} onClick={back}><ArrowLeft size={16}/>Voltar à lista</button><form className="editor service-editor" onSubmit={submit}><EditorHeader showBack={false} title={form.id?'Editar serviço':'Novo serviço'} onBack={back} disabled={working}/><fieldset className="service-edit-fields service-fields-only" disabled={working}><div className="service-details-fields"><label>Nome do serviço<input required maxLength={120} value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label><label>Categoria<select aria-label="Categoria" required value={form.category} onChange={e=>setForm({...form,category:e.target.value})}><option value="">Selecione uma categoria</option>{categories.map(c=><option key={c.id} value={c.name}>{c.name}</option>)}</select><small>Cadastre as opções no menu Categorias.</small></label><label>Descrição<textarea rows={5} maxLength={1500} value={form.description} onChange={e=>setForm({...form,description:e.target.value})}/></label><div className="form-grid"><label>Duração do serviço (horas)<select required value={form.duration} onChange={e=>setForm({...form,duration:e.target.value})}><option value="">Selecione a duração</option>{durationOptions.map(value=><option key={value} value={value}>{durationLabel(value)}</option>)}</select></label><label>Preço (R$)<input type="number" required min="0" step="0.01" value={form.price} onChange={e=>setForm({...form,price:e.target.value})}/></label></div><label className="check-label"><input type="checkbox" checked={form.active} onChange={e=>setForm({...form,active:e.target.checked})}/>Serviço ativo</label><label className="check-label"><input type="checkbox" checked={form.managerOnly===true} onChange={e=>setForm({...form,managerOnly:e.target.checked})}/>Disponível somente no gerenciador</label></div></fieldset>
    <fieldset className="service-team" disabled={working}>
      <legend>Quem realiza este serviço?</legend>
      <p>Marque uma ou mais profissionais. Apenas as ativas aparecem no agendamento.</p>
      {!professionals.length&&<p>Cadastre uma profissional na aba Equipe para vinculá-la ao serviço.</p>}
      {professionals.map(p=>{
        const restricted=p.user?.role==='ROOT'&&!['ROOT','ADMIN'].includes(user?.role);
        return <label className="check-label" key={p.id}>
          <input type="checkbox" checked={assigned(p)} disabled={restricted} onChange={e=>{
            const next={...changes};
            if(e.target.checked===(p.allServices||p.serviceIds.includes(form.id)))delete next[p.id];
            else next[p.id]=e.target.checked;
            setChanges(next);
          }}/>
          <span>{p.name}{!p.active?' (inativa)':''}{p.allServices&&assigned(p)?' · Todos os serviços':''}{restricted?' · Somente a conta root pode alterar':''}</span>
        </label>;
      })}
      {professionals.some(p=>p.allServices&&!assigned(p))&&<p role="status">
        {professionals.filter(p=>p.allServices&&!assigned(p)).map(p=>p.name).join(', ')} — ao salvar, a opção “Todos os serviços atuais e futuros” será desativada. Os demais serviços atuais serão mantidos. Novos serviços precisarão ser marcados manualmente.
      </p>}
      {form.active&&!professionals.some(p=>p.active&&assigned(p))&&<p role="status">Sem profissional ativa selecionada, este serviço ficará sem horários disponíveis.</p>}
    </fieldset>{error&&<p className="notice" role="alert">{error}</p>}<ServiceHoursEditor duration={Number(form.duration)} onEditingChange={setHoursEditing} disabled={working} value={form.hours} onChange={hours=>setForm({...form,hours})} salonHours={salonHours}/><div className="crud-form-actions"><button className="outline-button" type="button" disabled={working} onClick={back}>Cancelar</button><button className="gold-button" disabled={working||hoursEditing}>{working?'Salvando…':'Salvar serviço'}</button></div></form></section>;
  const normalize=value=>String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const categoryOptions=[...new Set([...categories.map(c=>c.name),...services.map(service=>service.category)].filter(Boolean))].sort((a,b)=>a.localeCompare(b,'pt-BR'));
  const rows=services.filter(service=>normalize(service.name+' '+service.category).includes(normalize(search.trim()))&&(filter===''||service.active===(filter==='active'))&&(!category||service.category===category)).sort((a,b)=>sort==='price-asc'?Number(a.price)-Number(b.price):sort==='price-desc'?Number(b.price)-Number(a.price):sort==='duration'?a.duration-b.duration:a.name.localeCompare(b.name,'pt-BR'));
  return <section className="crud-list"><ServiceListToolbar count={services.length} resultCount={rows.length} onNew={()=>edit(null)} search={search} onSearch={setSearch} category={category} onCategory={setCategory} categories={categoryOptions} filter={filter} onFilter={setFilter} sort={sort} onSort={setSort} onClear={()=>{setSearch('');setCategory('');setFilter('');setSort('name');}}/><div className="crud-table-scroll"><table className="crud-table"><thead><tr><th>Serviço</th><th>Duração</th><th>Preço</th><th>Situação</th><th>Ações</th></tr></thead><tbody>{rows.map(s=><tr key={s.id}><td data-label="Serviço"><div className="crud-service-name">{s.image?<img src={s.image} alt=""/>:<span className="crud-image-placeholder"><ImagePlus size={22}/></span>}<div><strong>{s.name}</strong><small>{s.category||'Sem categoria'}</small></div></div></td><td data-label="Duração">{durationLabel(s.duration)}</td><td data-label="Preço">{money(s.price)}</td><td data-label="Situação"><StatusBadge active={s.active}/></td><td data-label="Ações"><div className="crud-row-actions"><button aria-label={`Editar ${s.name}`} onClick={()=>edit(s)}><Pencil size={15}/>Editar</button><button aria-label={`${s.active?'Desativar':'Ativar'} ${s.name}`} onClick={()=>save(`/admin/services/${s.id}/active`,{active:!s.active},'PATCH')}><Power size={15}/>{s.active?'Desativar':'Ativar'}</button><button type="button" aria-label={`Excluir ${s.name}`} onClick={async()=>{if(await confirmAction('Excluir serviço?',`Excluir “${s.name}”? Serviços com agendamentos no histórico devem ser desativados.`,'Excluir'))await save(`/admin/services/${s.id}`,{},'DELETE');}}><Trash2 size={15}/>Excluir</button></div></td></tr>)}</tbody></table></div>{!rows.length&&<p className="crud-empty">Nenhum serviço encontrado.</p>}</section>;
}



