import {studioAddress} from './studio-address.js';
export function bookingWhatsAppText(booking,kind){
  const hour=String(Math.floor(booking.startMinute/60)).padStart(2,'0');
  const minute=booking.startMinute%60;
  const time=`${hour}h${minute?String(minute).padStart(2,'0'):''}`;
  const date=booking.bookingDate.toISOString().slice(0,10).split('-').reverse().join('/');
  const services=booking.serviceNames.join(' + ');
  const professional=booking.professional?.name||'a profissional do salão';
  let title='Agendamento confirmado';
  let body=[
    `Oi, ${booking.clientName}! Seu horário com ${professional} está confirmado. ✨`,
    '',
    `*Serviços:* ${services}`,
    `*Data:* ${date}, às ${time} (horário de Rio Branco)`,
    `*Endereço:* ${studioAddress}`
  ].join('\n');
  if(kind==='cancellation-client'){
    title='Agendamento cancelado';
    body=[
      `Oi, ${booking.clientName}! Seu agendamento com ${professional} foi cancelado.`,
      '',
      `*Serviços:* ${services}`,
      `*Data:* ${date}, às ${time} (horário de Rio Branco)`,
      '',
      'Se quiser agendar um novo horário, entre em contato com a gente.'
    ].join('\n');
  }else if(kind==='reminder-24h-client'){
    title='Seu horário é amanhã';
    body=`Oi, ${booking.clientName}! Passando para lembrar que amanhã, *${date.slice(0,5)}, às ${time} (horário de Rio Branco)*, você tem horário com ${professional} para *${services}*. ✨`;
  }else if(kind.startsWith('reminder')){
    title='Seu horário é daqui a pouco';
    body=`Oi, ${booking.clientName}! Seu atendimento de *${services}* com ${professional} é hoje, *às ${time} (horário de Rio Branco)*. Até já! ✨`;
  }
  if(kind.startsWith('reminder'))body+=`\n\n*Endereço:* ${studioAddress}`;
  return [
    `*Bogéa Glam | ${title}*`,
    '',
    body,
    '',
    `*Protocolo:* ${booking.protocol||'Consulte o gerenciador'}`,
    '',
    `Consulte seu agendamento em ${(process.env.APP_ORIGIN||'http://localhost:5173').replace(/\/$/,'')}/consultar`
  ].join('\n');
}
