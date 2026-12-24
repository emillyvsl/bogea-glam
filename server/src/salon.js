import {randomUUID} from 'node:crypto';
import {validateBirthDate} from './birthdays.js';
import {queueGoogleCalendar} from './google-calendar.js';
import {queueConfirmation} from './notifications.js';
import {validateComplements} from './service-complements.js';
import {servicePlan} from './service-hours.js';
import { prisma } from './db.js';
import { salonHours, validDate, minutesToTime } from './scheduling.js';
export const fail = (message, status = 400) => { const error = new Error(message); error.status = status; throw error; };
export const asDate = value => { if (!validDate(value)) fail('Data inválida.'); return new Date(`${value}T00:00:00Z`); };
export const dateString = value => value.toISOString().slice(0,10);
export const cleanText = (value, max = 200) => typeof value === 'string' ? value.trim().slice(0,max) : '';
export const phone = value => String(value || '').replace(/\D/g, '');
export const money = value => Number(value);
export const activeWhere = now => ({ status: { notIn: ['Cancelado','Expirado','Não compareceu'] }, OR: [{ status: { not: 'Aguardando pagamento' } }, { expiresAt: { gt: now } }] });
export async function locked(work) {
  return prisma.$transaction(async tx => { await tx.$executeRaw`SELECT pg_advisory_xact_lock(5241, 1)`; return work(tx); }, { maxWait: 10000, timeout: 15000 });
}
export async function getSalon(db = prisma) {
  return await db.salon.findUnique({ where: { id: 1 } }) || { id: 1, name: 'Bogéa Glam', address: '', whatsapp: '', hours: salonHours, reminderHours: 24 };
}
export function validateHours(hours) {
  if (!hours || typeof hours !== 'object' || Object.keys(hours).length !== 7) fail('Informe os sete dias de funcionamento.');
  for (let day = 0; day < 7; day++) {
    const h = hours[day]; if (h === null) continue;
    if (!h || !Number.isInteger(h.open) || !Number.isInteger(h.close) || h.open < 0 || h.close > 1440 || h.open >= h.close) fail('Expediente inválido.');
    if (h.lunchStart != null || h.lunchEnd != null) {
      if (!Number.isInteger(h.lunchStart) || !Number.isInteger(h.lunchEnd) || h.lunchStart < h.open || h.lunchEnd > h.close || h.lunchStart >= h.lunchEnd) fail('O almoço precisa estar dentro do expediente.');
    }
  }
  return hours;
}
export async function bookingContext(db, date, professionalId, serviceIds, rangeEnd = null, manual = false, serviceDurations = {}) {
  if (!Number.isInteger(professionalId) || !Array.isArray(serviceIds) || !serviceIds.length || serviceIds.length > 30 || serviceIds.some(id => !Number.isInteger(id) || id < 1) || new Set(serviceIds).size !== serviceIds.length) fail('Selecione serviços e profissional válidos.');
  const bookingDate = asDate(date);
  const lastDate = rangeEnd ? asDate(rangeEnd) : bookingDate;
  const [salon, professional, services, bookings, blocks] = await Promise.all([
    getSalon(db), db.professional.findUnique({ where: { id: professionalId } }), db.service.findMany({ where: { id: { in: serviceIds }, active: true,...(manual?{}:{managerOnly:false}) } }),
    db.booking.findMany({ where: { bookingDate: { gte: bookingDate, lte: lastDate }, professionalId, ...activeWhere(new Date()) } }),
    db.block.findMany({ where: { date: { lte: lastDate }, endDate: { gte: bookingDate }, OR: [{ professionalId: null }, { professionalId }] } })
  ]);
  if (!professional?.active || services.length !== serviceIds.length || services.some(s => !Number.isInteger(s.duration) || s.duration < 15 || s.duration > 600) || (!professional.allServices && serviceIds.some(id => !professional.serviceIds.includes(id)))) fail('O profissional não realiza todos os serviços selecionados.');
  try{validateComplements(services,serviceIds);}catch(error){fail(error.message);}
  if (manual && (!serviceDurations || typeof serviceDurations !== 'object' || Array.isArray(serviceDurations) ||
    Object.entries(serviceDurations).some(([id, duration]) => !serviceIds.some(serviceId => String(serviceId) === id) ||
      !Number.isInteger(duration) || duration < 15 || duration > 1440))) {
    fail('Informe uma duração de 15 a 1440 minutos para cada serviço ajustado.');
  }
  const catalogServices = serviceIds.map(id => services.find(service => service.id === id));
  const selected = catalogServices.map(service => manual && Object.hasOwn(serviceDurations, service.id)
    ? {...service, duration:serviceDurations[service.id]} : service);
  const duration = selected.reduce((sum, service) => sum + service.duration, 0);
  return { salon, professional, services:selected, catalogServices, bookings, blocks, duration, bookingDate };
}
export function availablePlan(ctx, date, start, excludeId = null, now = new Date(), allowOverlap = false) {
  const plan = servicePlan(ctx,date,start,now);
  if (!plan || (!allowOverlap && ctx.bookings.some(b => dateString(b.bookingDate) === date && b.id !== excludeId && start < b.endMinute && plan.end > b.startMinute)) || ctx.blocks.some(b => dateString(b.date) <= date && dateString(b.endDate) >= date && start < b.end && plan.end > b.start)) return null;
  return plan;
}
export async function bookingGroup(db,b) {
  return b.groupId ? db.booking.findMany({where:{groupId:b.groupId},orderBy:{id:'asc'},include:{professional:true}}) : [b];
}
export function groupTotals(rows) {
  const cents=rows.reduce((sum,b)=>sum+Math.round(Number(b.totalPrice)*100),0);
  return {totalPrice:cents/100,deposit:rows.length===1?Number(rows[0].deposit):Math.round(cents*.3)/100};
}
export async function createBooking(body, user, manual = false, transaction = locked) {
  if(!manual&&(body.termsAccepted!==true||body.termsVersion!=='2026-12-23'))fail('Leia e aceite a versão atual dos Termos de Uso para reservar.');
  const items=body.items===undefined?[body]:body.items;
  if(!Array.isArray(items)||!items.length||items.length>30||items.some(i=>!i||typeof i!=='object'))fail('Informe de 1 a 30 atendimentos.');
  const groupId=items.length>1?randomUUID():null;
  const clientName = cleanText(body.clientName,120), whatsapp = phone(body.whatsapp);
  if(manual&&body.internalNotes!=null&&(typeof body.internalNotes!=='string'||body.internalNotes.trim().length>2000))fail('A observa\u00e7\u00e3o deve ter at\u00e9 2.000 caracteres.');
  const internalNotes=manual?cleanText(body.internalNotes,2000)||null:null;
  const birthDate=manual&&(body.birthDate==null||body.birthDate==='')?null:validateBirthDate(body.birthDate);
  const clientEmail=cleanText(body.clientEmail,254).toLowerCase();
  if(!manual&&!clientEmail)fail('Informe o e-mail da cliente para reservar.');
  if(clientEmail&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clientEmail))fail(manual?'Informe um e-mail válido ou deixe o campo vazio.':'Informe um e-mail válido para reservar.');
  if (clientName.length < 2 || !/^\d{10,13}$/.test(whatsapp)) fail('Informe nome e WhatsApp com DDD.');
  if (!manual && user.role === 'EMPLOYEE') fail('Funcionários não criam reservas.',403);
  return transaction(async tx => {
    const expiresAt=manual?null:new Date(Date.now()+600000);
    const rows=[];
    let cents=0;
    for(const item of items){
      const {date,professionalId,serviceIds,startMinute}=item;
      const ctx = await bookingContext(tx,date,professionalId,serviceIds,null,manual,item.serviceDurations);
      const plan = availablePlan(ctx,date,startMinute,null,new Date(),manual);
      if (!plan) fail('Este horário não está disponível. Atualize a consulta.',409);
      if(item.expectedTotalPrice!==undefined&&(!Number.isFinite(item.expectedTotalPrice)||Math.round(item.expectedTotalPrice*100)!==Math.round(plan.totalPrice*100)))fail('O valor deste horário mudou. Atualize os horários antes de confirmar.',409);
      if(rows.some(b=>dateString(b.bookingDate)===date&&startMinute<b.endMinute&&plan.end>b.startMinute))fail('Este horário coincide com outro atendimento da reserva. Escolha outro horário.',409);
      // Allocate rounding differences so the individual deposits sum to the checkout amount.
      const previous=Math.round(cents*.3);
      cents+=Math.round(plan.totalPrice*100);
      const booking=await tx.booking.create({ data: {
        clientName, whatsapp, internalNotes, birthDate, birthdayConsent:body.birthdayConsent===true, clientEmail:clientEmail||null, termsAcceptedAt:manual?null:new Date(),termsVersion:manual?null:'2026-12-23', customerId: manual ? null : user.id, professionalId, serviceIds,
        ...(manual && item.serviceDurations !== undefined ? {serviceDurations:item.serviceDurations} : {}),
        serviceNames: ctx.services.map(s => s.name), bookingDate: ctx.bookingDate,
        startMinute, endMinute: plan.end, segments: plan.segments, totalMinutes: ctx.duration,
        totalPrice: plan.totalPrice, surcharge:plan.surcharge, groupId, deposit:(Math.round(cents*.3)-previous)/100,
        status: manual ? 'Confirmado' : 'Aguardando pagamento', expiresAt,
        followUpConsent:body.followUpConsent===true, whatsappConsent: manual && body.whatsappConsent === true, paid: manual && body.depositReceived === true
      } });
      if(manual){await queueConfirmation(tx,booking);await queueGoogleCalendar(tx,booking);}
      rows.push(booking);
    }
    return {...rows[0],...groupTotals(rows)};
  });
}
export function presentBooking(b, employee = false) {
  const status = b.status === 'Aguardando pagamento' && (!b.expiresAt || b.expiresAt <= new Date()) ? 'Expirado' : b.status;
  const result = { id: b.id, protocol:b.protocol, created_at:b.createdAt?.toISOString(), client_name: b.clientName, client_email:b.clientEmail, birth_date:b.birthDate?dateString(b.birthDate):null, whatsapp: b.whatsapp, booking_date: dateString(b.bookingDate), professional_id: b.professionalId, professional_name: b.professional?.name, services: b.serviceNames, start: minutesToTime(b.startMinute), end: minutesToTime(b.endMinute), start_minute: b.startMinute, end_minute: b.endMinute, segments: b.segments, status, expires_at: b.expiresAt, whatsapp_consent: b.whatsappConsent };
  result.cancellation_reason=b.cancellationReason||null;
  result.group_id=b.groupId;
  result.is_test=b.isTest===true;
  return employee ? result : { ...result, total_price: Number(b.totalPrice), surcharge:Number(b.surcharge||0), deposit: Number(b.deposit), paid: b.paid };
}



