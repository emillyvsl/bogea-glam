export function freeSlots(slots,items,date){
  return slots.filter(slot=>!items.some(item=>
    item.date===date && slot.start<item.end && slot.end>item.startMinute
  ));
}
