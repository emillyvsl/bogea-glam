import {localNow} from './scheduling.js';
import {locked,asDate} from './salon.js';
import {queueFollowUps} from './follow-ups.js';
import {queueGoogleCalendar} from './google-calendar.js';

export function dueForCompletion(now){
  const {date,minute}=localNow(now);
  const today=asDate(date);
  return {
    autoComplete:true,isTest:false,status:{in:['Confirmado','Em atendimento']},
    OR:[{bookingDate:{lt:today}},{bookingDate:today,endMinute:{lte:minute}}]
  };
}

export async function completeAppointments(now=new Date(),transaction=locked){
  return transaction(async tx=>{
    // Read the latest status and end time under the same lock as cancellation and rescheduling.
    const due=await tx.booking.findMany({
      where:dueForCompletion(now),take:30,
      orderBy:[{bookingDate:'asc'},{endMinute:'asc'},{id:'asc'}],select:{id:true}
    });
    for(const {id} of due){
      const completed=await tx.booking.update({where:{id},data:{status:'Concluído'}});
      await queueFollowUps(tx,completed);
      await queueGoogleCalendar(tx,completed);
    }
    return due.length;
  });
}
