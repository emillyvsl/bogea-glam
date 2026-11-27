import React,{useState} from 'react';
import {Search,Plus,SlidersHorizontal,X} from 'lucide-react';

export default function ServiceListToolbar({count,resultCount,onNew,search,onSearch,category,onCategory,categories,filter,onFilter,sort,onSort,onClear}){
  const [open,setOpen]=useState(false);
  const active=[search.trim(),category,filter,sort!=='name'].filter(Boolean).length;
  return <div className="service-list-toolbar">
    <div className="service-toolbar-heading"><div className="service-toolbar-count"><strong>{count}</strong><span>{count===1?'serviço cadastrado':'serviços cadastrados'}</span></div><button className="gold-button" type="button" onClick={onNew}><Plus size={17} aria-hidden="true"/>Novo serviço</button></div>
    <div className="service-toolbar-controls">
      <div className="service-search-row"><label className="service-toolbar-search"><span>Buscar serviço</span><div><Search size={18} aria-hidden="true"/><input type="search" aria-label="Buscar serviços" value={search} onChange={e=>onSearch(e.target.value)} placeholder="Nome ou categoria…"/></div></label><button type="button" className={`service-filter-toggle ${open?'is-open':''}`} aria-expanded={open} aria-controls="service-filter-fields" onClick={()=>setOpen(!open)}><SlidersHorizontal size={17} aria-hidden="true"/>Filtros{active>0&&<span>{active}</span>}</button></div>
      <div id="service-filter-fields" className={`service-filter-fields ${open?'is-open':''}`}>
        <label>Categoria<select aria-label="Filtrar por categoria" value={category} onChange={e=>onCategory(e.target.value)}><option value="">Todas as categorias</option>{categories.map(name=><option key={name} value={name}>{name}</option>)}</select></label>
        <label>Situação<select aria-label="Filtrar por situação" value={filter} onChange={e=>onFilter(e.target.value)}><option value="">Todos</option><option value="active">Ativos</option><option value="inactive">Inativos</option></select></label>
        <label>Ordenar por<select aria-label="Ordenar serviços" value={sort} onChange={e=>onSort(e.target.value)}><option value="name">Nome (A–Z)</option><option value="price-asc">Menor preço</option><option value="price-desc">Maior preço</option><option value="duration">Menor duração</option></select></label>
      </div>
    </div>
    {active>0&&<div className="service-filter-results"><span role="status"><strong>{resultCount}</strong> de {count} {count===1?'serviço':'serviços'}</span><button type="button" onClick={onClear}><X size={15} aria-hidden="true"/>Limpar filtros</button></div>}
  </div>;
}
