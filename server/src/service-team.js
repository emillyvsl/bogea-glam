import {fail} from './salon.js';

export async function assignService(tx,serviceId,changes=[],root=false){
  if(!Array.isArray(changes)||changes.some(c=>!Number.isSafeInteger(c?.id)||c.id<1||typeof c.enabled!=='boolean')||
    new Set(changes.map(c=>c.id)).size!==changes.length)fail('Confira a seleção de profissionais.');
  if(!changes.length)return;
  const team=await tx.professional.findMany({
    where:{id:{in:changes.map(c=>c.id)}},
    select:{id:true,allServices:true,serviceIds:true,user:{select:{role:true}}}
  });
  if(team.length!==changes.length)fail('A equipe mudou. Atualize a página e confira as profissionais.',409);
  const selection=new Map(changes.map(c=>[c.id,c.enabled]));
  let others;
  for(const p of team){
    if(!root&&p.user?.role==='ROOT')fail('Somente root pode gerenciar contas root.',403);
    const enabled=selection.get(p.id);
    if(enabled===(p.allServices||p.serviceIds.includes(serviceId)))continue;
    let serviceIds;
    if(p.allServices){
      others??=(await tx.service.findMany({where:{id:{not:serviceId}},select:{id:true}})).map(s=>s.id);
      serviceIds=others;
    }else{
      serviceIds=enabled?[...p.serviceIds,serviceId]:p.serviceIds.filter(id=>id!==serviceId);
    }
    await tx.professional.update({where:{id:p.id},data:{allServices:false,serviceIds}});
  }
}
