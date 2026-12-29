// One instance per bound reader. No global key, completed-body cache or
// background monitor. A withdrawn generation still owns its physical slot
// until its producer settles, even after a new owner takes the same key.
export function shareReads(load) {
  const live=new Map(),running=new Set();
  let closed=false,joined=0,started=0,peak=0,consumers=0;
  function withdraw(job) {
    if(live.get(job.key)===job)live.delete(job.key);
    job.cancel.abort();
  }
  function settle(job,value) {
    running.delete(job);
    if(live.get(job.key)!==job)return;
    live.delete(job.key);
    for(const reader of job.readers)reader.deliver(value);
  }
  function request(key,signal) {
    if(closed || signal?.aborted)return Promise.resolve({status:'closed'});
    let job=live.get(key);
    if(consumers>=16 || (!job&&running.size>=4))return Promise.resolve({status:'busy'});
    if(job)joined++;
    else {
      job={key,cancel:new AbortController(),readers:new Set()};
      live.set(key,job);running.add(job);started++;peak=Math.max(peak,running.size);
      Promise.resolve().then(()=>{
        job.cancel.signal.throwIfAborted();
        return load(key,job.cancel.signal);
      }).then(value=>settle(job,value),()=>settle(job,{status:'unavailable'}));
    }
    return new Promise(resolve=>{
      const reader={
        close(){
          reader.deliver({status:'closed'});
          if(!job.readers.size)withdraw(job);
        },
        deliver(value){
          if(!job.readers.delete(reader))return;
          consumers--;
          signal?.removeEventListener('abort',reader.close);
          resolve(structuredClone(value));
        },
      };
      job.readers.add(reader);consumers++;
      signal?.addEventListener('abort',reader.close,{once:true});
    });
  }
  return {
    request,
    stats:()=>({started,joined,consumers,running:running.size,peak}),
    close(){
      closed=true;
      for(const job of live.values())for(const reader of job.readers)reader.close();
    },
  };
}
