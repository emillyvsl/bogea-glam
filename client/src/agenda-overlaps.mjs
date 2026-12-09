export function overlapLayout(items){
  const result=new Map();
  let cluster=[],end=-1;
  function flush(){
    const lanes=[];
    for(const booking of cluster){
      let lane=lanes.findIndex(until=>until<=booking.start_minute);
      if(lane<0)lane=lanes.length;
      lanes[lane]=booking.end_minute;
      result.set(booking.id,{lane});
    }
    for(const booking of cluster)result.get(booking.id).count=lanes.length;
  }
  for(const booking of [...items].sort((a,b)=>a.start_minute-b.start_minute||a.id-b.id)){
    if(booking.start_minute>=end){flush();cluster=[];end=-1;}
    cluster.push(booking);end=Math.max(end,booking.end_minute);
  }
  flush();return result;
}
