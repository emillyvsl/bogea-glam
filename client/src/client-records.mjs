const normalize=value=>String(value||'').trim().toLowerCase();
const newestFirst=(a,b)=>{
  const left=Date.parse(a.created_at||''),right=Date.parse(b.created_at||'');
  return Number.isFinite(left)&&Number.isFinite(right)&&left!==right?right-left:Number(b.id)-Number(a.id);
};
export function groupClients(bookings){
  const groups=[];
  for(const booking of [...bookings].sort((a,b)=>a.id-b.id)){
    let phone=String(booking.whatsapp||'').replace(/\D/g,'');
    if(phone.length===10||phone.length===11)phone='55'+phone;
    const email=normalize(booking.client_email);
    const aliases=new Set([...(phone?['phone:'+phone]:[]),...(email?['email:'+email]:[])]);
    const matches=groups.filter(g=>[...aliases].some(key=>g.aliases.has(key)));
    const group={aliases,bookings:[booking]};
    for(const match of matches){for(const key of match.aliases)aliases.add(key);group.bookings.push(...match.bookings);groups.splice(groups.indexOf(match),1);}
    groups.push(group);
  }
  return groups.map(group=>{
    const records=group.bookings.sort((a,b)=>newestFirst(a,b)),latest=records[0];
    return {id:Math.min(...records.map(b=>b.id)),name:latest.client_name,phone:latest.whatsapp,email:records.find(b=>b.client_email?.trim())?.client_email,birthDate:records.find(b=>b.birth_date)?.birth_date,records:records.sort((a,b)=>b.booking_date.localeCompare(a.booking_date)||b.start.localeCompare(a.start))};
  }).sort((a,b)=>a.name.localeCompare(b.name,'pt-BR'));
}

