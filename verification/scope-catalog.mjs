// A disposable, local MCP server. Log invocations so a refused client call
// cannot masquerade as an unobserved side effect.
import {appendFileSync} from 'node:fs';
import {createInterface} from 'node:readline';

const [name,log]=process.argv.slice(2);
const record=(event,tool)=>appendFileSync(log,JSON.stringify({name,event,tool,pid:process.pid})+'\n',{mode:0o600});
record('start');
for await(const line of createInterface({input:process.stdin})){
  const {id,method,params}=JSON.parse(line);if(id===undefined)continue;
  let result;
  if(method==='initialize')result={protocolVersion:params.protocolVersion,capabilities:{tools:{}},serverInfo:{name,version:'1.0.0'}};
  else if(method==='tools/list')result={tools:['inspect','details'].map(tool=>({
    name:tool,description:'Return the name of this test server.',inputSchema:{type:'object',properties:{}},
    annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}
  }))};
  else if(method==='tools/call'){
    record('called',params.name);
    result={content:[{type:'text',text:name+':'+params.name}]};
  }else if(method==='ping')result={};
  else {console.log(JSON.stringify({jsonrpc:'2.0',id,error:{code:-32601,message:'Unknown test method'}}));continue;}
  console.log(JSON.stringify({jsonrpc:'2.0',id,result}));
}
record('end');
