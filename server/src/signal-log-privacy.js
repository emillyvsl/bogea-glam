// libsignal 6 writes session objects directly to console, bypassing Baileys' logger.
// These exact debug messages can contain private keys. Keep unrelated output intact.
const installed=Symbol.for('bogea.signalLogPrivacy');
const privateMessages=new Set([
  'Closing session:',
  'Opening session:',
  'Removing old closed session:',
  'Session already closed'
]);
const routineMessages=new Set([
  'Decrypted message with closed session.',
  'Closing open session in favor of incoming prekey bundle'
]);
export function protectSignalLogs(target=console){
  if(target[installed])return;
  for(const method of ['info','warn']){
    const original=target[method];
    target[method]=function(...args){
      if(privateMessages.has(args[0])||routineMessages.has(args[0]))return;
      return original.apply(this,args);
    };
  }
  Object.defineProperty(target,installed,{value:true});
}
