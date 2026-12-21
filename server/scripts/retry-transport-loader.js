// Used only in the retry test worker. Replace the network layer, keeping
// the original messages-recv implementation and its per-key locks.
export async function resolve(specifier,context,next){
  if(specifier==='./messages-send.js'&&context.parentURL?.endsWith('/Socket/messages-recv.js')){
    const source='export const makeMessagesSocket=config=>config.transport; export const messageAckKey=()=>"";';
    return {shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent(source)};
  }
  return next(specifier,context);
}
