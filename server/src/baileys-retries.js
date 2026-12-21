// One bounded CacheStore per account owner, retained across transport changes.
// Baileys owns the counter and the per-message lock.
export function retryCache(now=Date.now){
  const entries=new Map();
  const ttl=3600000,capacity=10000;
  return {
    get(key){
      const entry=entries.get(key);
      if(entry&&now()<entry.expires)return entry.value;
      entries.delete(key);
    },
    set(key,value){
      entries.delete(key);
      entries.set(key,{value,expires:now()+ttl});
      if(entries.size>capacity)entries.delete(entries.keys().next().value);
    },
    del(key){entries.delete(key);},
    flushAll(){entries.clear();}
  };
}
