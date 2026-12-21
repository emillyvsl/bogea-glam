import {installShutdown} from './shutdown.js';
import {completeAppointments} from './automatic-completion.js';
import {processBirthdays} from './birthdays.js';
import {processGoogleCalendar} from './google-calendar-worker.js';
import {googleConfigured} from './google-calendar.js';
import {scheduleBookingEmails} from './booking-email.js';
import {reconcilePaymentEvents} from './payment-events.js';
import 'dotenv/config';
import { app } from './app.js';
import { prisma } from './db.js';
import { drainNotifications,processNotifications,notificationsConfigured } from './notifications.js';
import { reconcileInterruptedCheckouts } from './payments.js';
import {baileys} from './baileys-whatsapp.js';
const port = process.env.PORT || 4000;
let completing=false,draining=false;
prisma.$connect().then(async () => {
  await reconcileInterruptedCheckouts();
  await finishAppointments();
  baileys.resume().catch(()=>console.error('Não foi possível restaurar a conexão Baileys. Confira o painel WhatsApp.'));
  reconcilePaymentEvents().catch(()=>console.error('Falha na conciliação inicial.'));
  const http=app.listen(port, () => console.log(`Bogéa Glam API em http://localhost:${port}`));
  async function drain(){
    if(draining)return;
    draining=true;
    for(const handle of [paymentTimer,googleTimer,emailTimer,birthdayTimer,completionTimer])clearInterval(handle);
    setTimeout(()=>{console.error('Prazo de encerramento da API excedido.');process.exit(1);},25000).unref();
    const stopped=new Promise(resolve=>http.close(resolve));
    http.closeIdleConnections?.();
    try{
      await Promise.all([stopped,drainNotifications(),birthdaysRunning,baileys.shutdown()]);
      await prisma.$disconnect();
      process.exit(0);
    }catch{console.error('Falha ao encerrar a API.');process.exit(1);}
  }
  installShutdown(drain);
}).catch(error => { console.error('Banco indisponível durante a inicialização.'); process.exit(1); });
if (notificationsConfigured() || process.env.REMINDERS_ENABLED === 'true') {
  let running = false;
  const timer = setInterval(async () => {
    if (draining||running) return;
    running = true;
    try { await processNotifications({includeReminders:process.env.REMINDERS_ENABLED==='true'}); } catch (error) { console.error('Falha no processador de notificações.'); } finally { running = false; }
  }, 60000);
  timer.unref();
}

const paymentTimer=setInterval(()=>reconcilePaymentEvents().catch(()=>console.error('Falha na conciliação de pagamentos.')),60000);paymentTimer.unref();


let googleRunning=false;
async function syncGoogle(){if(googleRunning||!googleConfigured())return;googleRunning=true;try{await processGoogleCalendar();}catch{console.error('Falha na fila Google Agenda. Nova tentativa programada.');}finally{googleRunning=false;}}
const googleTimer=setInterval(syncGoogle,30000);googleTimer.unref();
const emailTimer=setInterval(scheduleBookingEmails,30000);emailTimer.unref();

let birthdaysRunning=null;
async function runBirthdays(){if(draining||birthdaysRunning)return;birthdaysRunning=processBirthdays();try{await birthdaysRunning;}catch{console.error('Falha ao verificar aniversariantes. Nova tentativa em um minuto.');}finally{birthdaysRunning=null;}}
const birthdayTimer=setInterval(runBirthdays,60000);birthdayTimer.unref();

async function finishAppointments(){
  if(completing)return;
  completing=true;
  try{await completeAppointments();}
  catch(error){console.error('Falha ao concluir atendimentos. Nova tentativa em um minuto.',error.message);}
  finally{completing=false;}
}
const completionTimer=setInterval(finishAppointments,60000);
completionTimer.unref();
