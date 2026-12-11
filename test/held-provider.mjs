// Test-only delivery delay: the real worker completes before its report is released.
import { watch,existsSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openHome } from '../runtime/home.mjs';
import { serve } from '../runtime/server.mjs';
import { BytesVerifier } from '../runtime/providers/bytes-host.mjs';
const home=openHome(),original=BytesVerifier.prototype.execute;
BytesVerifier.prototype.execute=async function(input) {
  const report=await original.call(this,input),release=join(home.root,'release-finish');
  writeFileSync(join(home.root,'before-finish.json'),JSON.stringify({ executionId:input.execution.intent.id }),{ flag:'wx',mode:0o600 });
  await new Promise(resolve=>{
    // This barrier waits for the real release marker, independent of advisory
    // native watch delivery. It neither manufactures nor changes the outcome.
    let watcher;const check=()=>{if(existsSync(release)){clearInterval(timer);watcher?.close();resolve();}};
    const timer=setInterval(check,25);try{watcher=watch(home.root,check);watcher.on('error',()=>watcher.close());}catch{}check();
  });
  return report;
};
const server=await serve(home.root,home.registry.systemId);
console.log(JSON.stringify({ ready:true,socketPath:server.socketPath }));
process.once('SIGTERM',()=>server.close().then(()=>process.exit(0)));
