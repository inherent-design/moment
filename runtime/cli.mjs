#!/usr/bin/env node
import { openHome } from './home.mjs';
import { serve } from './server.mjs';
import { request } from './client.mjs';
import { issueCredential } from './credentials.mjs';
import { parseJson } from './wire.mjs';
import { installVerifier } from './providers/bytes-runtime.mjs';
import { readJsonInput } from './input.mjs';
import { runManagedCommand } from './commands.mjs';

try {
  const [command,method,raw,...extra]=process.argv.slice(2);
  if (command==='--help' || command==='help' || !command) {
    console.log(`Moment preserves work, evidence, and continuation in a local store.

Inspect installed operations and retained work:
  moment agents [operation-id] [--limit N] [--cursor CURSOR]
  moment status [--context ID] [--details] [--json]
  moment show INCIDENT --context ID [--details] [--json]

Connect an MCP client or run the service:
  moment connect|disconnect --codex-home PATH --moment-home PATH [--apply] [--json]
  moment mcp [--profile continuity|operator]
  moment serve
  moment stop [--json]

Connect/disconnect preview by default; --apply saves the owned registration.
Saving configuration does not reload a client or replace a running service.
Agents/status/help do not start the service; the first MCP domain call can.

Read, enroll, or maintain session memory:
  moment managed setup --file PATH [--apply] [--json]
  moment managed hooks --moment-home PATH
  moment managed status --context ID [--json]
  moment memory on|off [--runtime ID] [--session ID] [--json]
  moment memory read|status [--runtime ID] [--session ID] [--maximum-bytes N] [--sources JSON] [--working-set ID] [--sets] [--json]
  moment memory assessments [--runtime ID] [--session ID] [--maximum-bytes N] [--json]
  moment memory assessments --file PATH|- [--json]
  moment memory configure|focus|observe|rebuild|cancel|reconcile --file PATH|- [--json]
  moment memory hooks [--runtime ID] [--session ID] [--codex-home PATH] [--moment-home PATH]
  moment memory hook [--runtime ID] [--session ID] [--codex-home PATH]
  moment memory select --file PATH|- [--codex-home PATH] [--runtime ID] [--json]

Read or maintain registered guidance:
  moment guidance setup --context ID [--actions-only|--read-only] [--refs FILE] [--json]
  moment guidance read --context ID [--location PATH] [--execution ID] [--maximum-bytes N] [--json]
  moment guidance register|refresh|review --file PATH|- [--json]

Read experiment packages or coordinate bounded work:
  moment housekeeping --help
  moment housekeeping status [--job ID] [--proposal DIGEST] [--maximum-bytes N] [--json]
  moment housekeeping record|enroll|verify|acquire|release --file PATH [--json]
  moment housekeeping read --context ID --incident ID [--record REF_JSON] [--maximum-bytes N] [--json]
  Publishing a package does not enable background preparation or execution.

Inspect or change captures and storage explicitly:
  moment captures read|record|review|assessments|plan|apply|reconcile
  moment captures --help
  moment storage plan [--enroll FILE] [--out FILE] [--json]
  moment storage migrate --file PLAN [--json]
  moment storage resume [--json]

Call the authenticated API:
  moment describe
  moment call <method> <params-json>
  moment call <method> --file <path|->
  moment credential <principal-id> <grant-bindings-json>
  moment verifier <context-id>

Use actual IDs and absolute paths where required. Preserve an uncertain write's
exact request and reconcile it before retrying. See docs/reference/managed-integration.md.`);
  } else if(await runManagedCommand(process.argv.slice(2))) {
  } else {
    const fileMode=command==='call' && raw==='--file';
    if (!['serve','call','describe','credential','verifier'].includes(command) || (fileMode ? !method || extra.length!==1 : extra.length || (['call','credential'].includes(command) ? !method || raw===undefined : command==='verifier'?!method || raw!==undefined:method!==undefined))) throw new Error('Invalid arguments; use moment --help');
    const params=['call','credential'].includes(command)?fileMode?await readJsonInput(extra[0]):parseJson(raw):undefined;
    const home=openHome();
    if (command==='verifier') {
      console.log(JSON.stringify(await installVerifier(home.root,method),null,2));
    } else if (command==='credential') {
      console.log(JSON.stringify({ credentialFile:issueCredential(home.root,method,params) }));
    } else if (command==='serve') {
      const server=await serve(home.root,home.registry.systemId);
      console.log(JSON.stringify({ ready:true,socketPath:server.socketPath }));
      const stop=()=>server.close().then(()=>process.exit(0)).catch(()=>process.exit(1));
      process.once('SIGINT',stop);process.once('SIGTERM',stop);
    } else {
      const reply=await request(home.root,command==='describe'?'system.describe':method,command==='describe'?{ protocolVersion:'0.1' }:params);
      console.log(JSON.stringify(reply,null,2));
      if (reply.error || reply.result?.ok===false) process.exitCode=1;
    }
  }
} catch(error) { console.error(error instanceof SyntaxError?'Moment command failed: invalid JSON':error.code==='OUTCOME_UNKNOWN'?error.message:'Moment command failed: '+error.message);process.exitCode=1; }
