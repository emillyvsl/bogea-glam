export function installShutdown(drain,signals=process){
  let task;
  const stop=()=>task??=Promise.resolve().then(drain);
  signals.on('SIGTERM',stop);
  signals.on('SIGINT',stop);
  return stop;
}
