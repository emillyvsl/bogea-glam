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
export const signalCounts={badMac:0,decryptFailures:0};
export function protectSignalLogs(target=console,counts=signalCounts){
  if(target[installed])return;
  for(const method of ['info','warn','error']){
    const original=target[method];
    target[method]=function(...args){
      if(method==='error'&&typeof args[0]==='string'){
        if(/^Session error:\s*(?:Error:\s*)?Bad MAC\b/.test(args[0])){counts.badMac++;return;}
        if(args[0]==='Failed to decrypt message with any known session...'){counts.decryptFailures++;return;}
      }
      if(privateMessages.has(args[0])||routineMessages.has(args[0]))return;
      return original.apply(this,args);
    };
  }
  Object.defineProperty(target,installed,{value:true});
}
