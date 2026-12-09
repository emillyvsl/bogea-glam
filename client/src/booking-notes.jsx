import React,{useState} from 'react';

export default function BookingNotes({booking,save,editable}){
  const [editing,setEditing]=useState(false),[text,setText]=useState(''),[busy,setBusy]=useState(false);
  async function submit(){
    setBusy(true);
    try{if(await save(`/bookings/${booking.id}/notes`,{internalNotes:text},'PATCH'))setEditing(false);}
    finally{setBusy(false);}
  }
  return <section className="booking-notes-editor">
    {booking.internal_notes&&!editing&&<p className="booking-internal-notes"><strong>Observação interna:</strong> {booking.internal_notes}</p>}
    {editable&&(editing?<><label>Observação interna (opcional)<textarea rows={3} maxLength={2000} value={text} disabled={busy} onChange={e=>setText(e.target.value)} placeholder="Ex.: permuta ou indicação da Maria"/></label><small>Visível apenas no gerenciador. Apague o texto e salve para remover.</small><div className="google-actions"><button type="button" className="gold-button" disabled={busy} onClick={submit}>{busy?'Salvando…':'Salvar observação'}</button><button type="button" className="outline-button" disabled={busy} onClick={()=>setEditing(false)}>Cancelar</button></div></>:<button type="button" className="outline-button booking-notes-button" onClick={()=>{setText(booking.internal_notes||'');setEditing(true);}}>{booking.internal_notes?'Editar observação':'Adicionar observação'}</button>)}
  </section>;
}
