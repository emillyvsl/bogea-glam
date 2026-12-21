// Opt-in local staging process preload. Never starts a socket or sends a message.
import {monitorEventLoopDelay} from 'node:perf_hooks';
import {prisma} from '../src/db.js';
import {baileys} from '../src/baileys-whatsapp.js';

const hours=Number(process.env.BAILEYS_SOAK_HOURS);
const db=new URL(process.env.DATABASE_URL);
if(!['127.0.0.1','localhost'].includes(db.hostname)||db.pathname!=='/baileys_homologacao'||
   db.search||!['postgresql:','postgres:'].includes(db.protocol)||
   !Number.isInteger(hours)||hours<48||hours>72||process.env.WHATSAPP_PROVIDER!=='baileys'){
  throw new Error('Use somente PostgreSQL local /baileys_homologacao, Baileys e duração de 48 a 72 horas.');
}
const histogram=monitorEventLoopDelay({resolution:50});
histogram.enable();
let previousCpu=process.cpuUsage(),previousAt=performance.now(),running=false;
const started=previousAt;
const log=event=>console.info('[baileys-soak]',JSON.stringify({at:new Date(),...event}));
async function sample(){
  if(running){log({gap:true});return;}
  running=true;
  try{
    const now=performance.now(),cpu=process.cpuUsage(),elapsed=now-previousAt;
    const cpuPercent=(cpu.user+cpu.system-previousCpu.user-previousCpu.system)/(elapsed*10);
    previousCpu=cpu;previousAt=now;
    const {status,health,instance,sha,socketId,activeSockets,activeListeners,uptimeMs,held,
      reconnects,lastClose,recoveryMs,badMacTotal,decryptFailuresTotal,writeFailures}=baileys.status();
    const loopMaxMs=histogram.max/1e6;
    histogram.reset();
    const [row]=await prisma.$queryRaw`SELECT pg_database_size(current_database())::text AS bytes,
      (SELECT count(*)::int FROM notifications WHERE status='Na fila') AS queued,
      (SELECT count(*)::int FROM baileys_dispatch WHERE state='uncertain') AS uncertain`;
    log({elapsedMs:now-started,intervalMs:elapsed,cpuPercent,rssBytes:process.memoryUsage().rss,
      loopMaxMs,status,health,instance,sha,socketId,activeSockets,activeListeners,uptimeMs,held,
      reconnects,closeCode:lastClose?.code,recoveryMs,badMacTotal,decryptFailuresTotal,writeFailures,...row});
    if(now-started>=hours*3600000){
      clearInterval(timer);histogram.disable();log({samplingEnded:true,hours});
    }
  }catch{log({gap:true,databaseSampleFailed:true});}
  finally{running=false;}
}
const timer=setInterval(sample,60000);
timer.unref();
log({samplingStarted:true,hours});
