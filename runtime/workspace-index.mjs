import {closeSync,constants,fstatSync,lstatSync,opendirSync,openSync,readlinkSync,readSync,realpathSync} from 'node:fs';
import {parseJson} from './wire.mjs';
import {homedir} from 'node:os';
import {dirname,join,relative,resolve,sep} from 'node:path';
import {readPrivateJson} from './private-files.mjs';
import {canonical,digest,fail} from './json.mjs';
import {sealCursor} from './cursors.mjs';
import {workspaceLink} from './semantic-core.mjs';
import {incidentSummary,workLabel} from './work-summary.mjs';

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const order=['open','resting','completed','cancelled'];
const placement=['direct','shared','linked','related','unassigned','restricted'];
const normalize=s=>s.normalize('NFKC').toLowerCase();
const compare=(a,b)=>a<b?-1:a>b?1:0;

// Read only routing metadata in the selected private home. Never follow a
// name to an arbitrary target, open authored Markdown, or infer a decision
// from a file. Missing optional manifests are common on older installations.
function directory(path){
  const stat=lstatSync(path);
  return stat.isDirectory()&&stat.uid===process.getuid()&&!(stat.mode&0o022);
}
// Some old manifest writers used the shell's default creation mode. Read
// only routing metadata through a stable descriptor beneath a private home.
// The registry, credentials and all other private readers keep their modes.
function routingJson(root,path){
  const home=lstatSync(root);
  if(!home.isDirectory()||home.uid!==process.getuid()||home.mode&0o077)throw Error('Expected a private store');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
    const stat=fstatSync(fd,{bigint:true});
    if(!stat.isFile()||stat.uid!==BigInt(process.getuid())||stat.mode&0o7133n||stat.size>32768n)
      throw Error('Unexpected manifest identity, mode or size');
    const bytes=Buffer.alloc(Number(stat.size)+1);
    const n=readSync(fd,bytes,0,bytes.length,0),after=fstatSync(fd,{bigint:true});
    if(BigInt(n)!==stat.size||after.ctimeNs!==stat.ctimeNs||after.size!==stat.size)
      throw Error('Manifest changed during discovery');
    return parseJson(new TextDecoder('utf8',{fatal:true}).decode(bytes.subarray(0,n)));
  }finally{closeSync(fd);}
}
function manifest(root,group,id){
  const dir=join(root,group,id);
  if(!directory(join(root,group))||!directory(dir))throw Error('Unexpected directory');
  const path=join(dir,'manifest.json');
  if(!lstatSync(path).isFile())throw Error('Unexpected manifest');
  const m=routingJson(root,path);
  if(m.formatVersion!==1||m.id!==id||!Array.isArray(m.projectIds)||m.projectIds.length>64||
      new Set(m.projectIds).size!==m.projectIds.length||!m.projectIds.every(p=>typeof p==='string'&&uuid.test(p)))
    throw Error('Unknown association');
  return m;
}

const safeName=name=>name.trim()&&Buffer.byteLength(name)<=128&&!/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(name);
function rankedNames(names,words){
  if(!words.length)return names.sort();
  const rank=name=>words.filter(word=>normalize(name).includes(word)).length;
  return names.sort((a,b)=>rank(b)-rank(a)||compare(a,b));
}
function fileLink(link){
  // A trailing directory requirement cannot identify a regular file.
  if(!link||link.endsWith(sep)||link.endsWith(sep+'.'))return false;
  // Eliding a parent after a possibly symbolic segment can turn a
  // broken or external route into a different, apparently local one.
  let named=false;
  for(const part of link.split(sep)){
    if(part==='..'){if(named)return false;}
    else if(part&&part!=='.')named=true;
  }
  return true;
}
function wordsFor(query){
  if(query===undefined)return [];
  const words=normalize(query).trim().split(/\s+/).filter(Boolean);
  if(!words.length||words.length>8||/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(query))
    fail('INVALID_ARGUMENT','Search with one to eight words on a single line');
  return words;
}

// Resolve names as a small graph of the entries actually seen. Do not
// follow a user-supplied symlink into a new directory, even for a stat.
function localEntries(base,partial){
  const pending=[base],entries=new Map();
  let budget=1024;
  for(const dir of pending){
    let stream;
    try{
      if(!directory(dir)){partial();continue;}
      stream=opendirSync(dir);
      for(let entry;(entry=stream.readSync());){
        if(--budget<0){partial();return entries;}
        if(entry.name.startsWith('.')||entry.name==='archive')continue;
        const path=join(dir,entry.name);
        if(entry.isDirectory()&&dir===base){
          if(pending.length<=32&&safeName(entry.name))pending.push(path);else partial();
        }else if(entry.name.endsWith('.md')){
          if(!safeName(relative(base,path))||!entry.isSymbolicLink()&&!entry.isFile()){partial();continue;}
          try{entries.set(path,entry.isSymbolicLink()?readlinkSync(path):null);}
          catch{partial();}
        }
      }
    }catch(error){if(error.code!=='ENOENT'||stream||dir!==base)partial();}
    finally{stream?.closeSync();}
  }
  return entries;
}

function readNames(root,rows,partial,alias=join(homedir(),'.moment')){
  const incidents=join(root,'incidents'),base=join(root,'intents');
  const entries=localEntries(base,partial),files=new Map();
  let sameHome;
  function destination(path){
    for(let hops=0;hops<=8;hops++){
      const link=entries.get(path);
      if(link===null)return {path};
      if(link===undefined){
        const [id,file,...tail]=relative(incidents,path).split(sep);
        if(!tail.length&&uuid.test(id)&&['intent.md','intent-current.md'].includes(file))return {path,id};
        return;
      }
      if(!fileLink(link))return;
      path=resolve(dirname(path),link);
      if(path.startsWith(alias+sep)){
        sameHome??=realpathSync(alias)===root;
        if(!sameHome)return;
        path=join(root,relative(alias,path));
      }
    }
  }
  for(const [path,link] of entries){
    if(rows&&link===null)continue;
    try{
      const source=destination(path);
      if(!source){partial();continue;}
      const {path:target,id}=source;
      if(rows&&!rows.has(id))continue;
      if(id&&(!directory(incidents)||!directory(join(incidents,id)))){partial();continue;}
      if(!lstatSync(target).isFile()){partial();continue;}
      const name=relative(base,path);
      if(rows){rows.get(id).aliases.add(name.slice(0,-3));continue;}
      if(!files.has(target))files.set(target,{names:[],...(id?{incidentId:id}:{})});
      files.get(target).names.push(name);
    }catch{partial();}
  }
  return files;
}

// Deliberately separate from live status. No context lookup, checkout
// traversal, saved body or registry change is needed for this inventory.
export function workspaceDirectory(home,{index,query,limit=8,page=1,expectedDigest}){
  const {systemId,projects}=home.registry,words=wordsFor(query),all=[];
  const match=fields=>{const text=normalize(fields.join(' '));return words.every(word=>text.includes(word));};
  let partial=false;
  if(index==='projects'){
    if(projects.length>256)fail('LIMIT_EXCEEDED','More than 256 projects are registered. Use a context ID.');
    for(const {id,label,contextIds,locations} of projects){
      if(!uuid.test(id)||typeof label!=='string'||!Array.isArray(locations)||!Array.isArray(contextIds)||
         contextIds.length>256||contextIds.some(c=>!uuid.test(c))){partial=true;continue;}
      if(match([id,label,...contextIds]))all.push({projectId:id,...workLabel(label),contexts:contextIds.slice(0,3),
        omittedContexts:Math.max(0,contextIds.length-3),locations:locations.length});
    }
    all.sort((a,b)=>compare(a.label,b.label)||compare(a.projectId,b.projectId));
  }else{
    for(const {names,incidentId} of readNames(home.root,null,()=>{partial=true;},home.alias).values()){
      rankedNames(names,words);
      if(match([...names,incidentId??'']))all.push({names:names.slice(0,3),omittedNames:Math.max(0,names.length-3),...(incidentId?{incidentId}:{})});
    }
    all.sort((a,b)=>compare(a.names[0],b.names[0]));
  }
  const pin=digest({systemId,index,words,limit,all,partial});
  if(expectedDigest&&expectedDigest!==pin)fail('REVISION_CONFLICT','The local directory changed. Start a fresh search.','refresh');
  const start=(page-1)*limit;
  if(start>=all.length&&page>1)fail('INVALID_ARGUMENT','Directory page is outside the current results');
  return {kind:'directory',index,systemId,digest:pin,page,total:all.length,more:start+limit<all.length,partial,items:all.slice(start,start+limit)};
}

export function readWorkspaceIndex(root,systemId,contextId,rows){
  let metadata='local';
  const partial=()=>{metadata='partial';},names=new Map();
  try{
    const registry=readPrivateJson(join(root,'registry.json'),1048576);
    if(registry.formatVersion!==1||registry.systemId!==systemId||!Array.isArray(registry.projects)||registry.projects.length>256)
      throw Error('Unknown registry');
    const links=manifest(root,'contexts',contextId).projectIds;
    for(const project of registry.projects){
      if(!links.includes(project.id)||!Array.isArray(project.contextIds)||!project.contextIds.includes(contextId))continue;
      if(names.has(project.id)||typeof project.label!=='string')throw Error('Invalid project');
      names.set(project.id,{id:project.id,...workLabel(project.label)});
    }
  }catch(error){names.clear();if(error.code!=='ENOENT')partial();}
  readNames(root,rows,partial);
  for(const [id,row] of rows){
    try{
      const m=manifest(root,'incidents',id);
      if(m.contextId!==contextId||m.projectIds.some(p=>!names.has(p))){partial();continue;}
      row.projects=m.projectIds.slice().sort().map(p=>names.get(p));
    }catch(error){if(error.code!=='ENOENT')partial();}
  }
  return {metadata,names};
}

// The kernel has already applied current list/get policy, grant membership,
// and dependency visibility. Nothing outside that set can count or match.
// Match and sort at the service so a caller never needs to collect pages of
// unrelated summaries. Rebuild the bounded view on demand, with no side index.
export function workspacePage({selected,scope,operator,readIndex,recording,revision,systemId,input,cursor,key}){
  const {query,projectId,state=query?'current':'open'}=input.browse??{};
  const words=wordsFor(query);
  if(selected.length>1024)fail('LIMIT_EXCEEDED','Workspace exceeds 1024 visible incidents. Use incident.list with summary pages.');
  const contextId=input.contextId;
  const rows=new Map(selected.map(item=>[item.ref.id,{aliases:new Set(),projects:[]}]));
  const {metadata,names}=operator&&readIndex?readIndex(systemId,contextId,rows):
    {metadata:operator?'unavailable':'restricted',names:new Map()};
  const counts={open:0,resting:0,completed:0,cancelled:0};
  const visible=[];
  for(const incident of selected){
    const {status,purpose,continuation}=incident.value,id=incident.ref.id;
    counts[status]++;
    if(state==='history'?order.indexOf(status)<2:state==='current'?order.indexOf(status)>1:status!==state)continue;
    const row=rows.get(id),aliases=rankedNames([...row.aliases],words),projects=row.projects;
    const link=workspaceLink(operator,projects.length>0,!!projectId,projects.some(p=>p.id===projectId),projects.length>1);
    if(words.length){
      const terms=normalize([id,purpose,...aliases,...projects.flatMap(p=>[p.id,p.label])].join(' '));
      if(!words.every(word=>terms.includes(word)))continue;
    }
    visible.push({...incidentSummary(incident),revision:incident.revision,continuationCount:continuation.length,
      evidenceCount:incident.evidence?.sources.length??0,link,aliases:aliases.slice(0,3),omittedAliases:Math.max(0,aliases.length-3),
      projects:projects.slice(0,3),omittedProjects:Math.max(0,projects.length-3)});
  }
  visible.sort((a,b)=>order.indexOf(a.status)-order.indexOf(b.status)||
    placement.indexOf(a.link)-placement.indexOf(b.link)||compare(a.ref.id,b.ref.id));
  const summary={view:'workspace',systemId,contextId,...(projectId?{projectId}:{}),
    ...(names.has(projectId)?{projectLabel:names.get(projectId).label}:{}),snapshotRevision:revision,
    state,metadata,counts,total:visible.length};
  const fingerprint=digest({summary,visible});
  if(cursor&&cursor.fingerprint!==fingerprint)
    fail('REVISION_CONFLICT','Workspace membership or routing changed. Start a fresh search.','refresh');
  const offset=cursor?.offset??0,items=[];
  let bytes=0;
  for(const row of visible.slice(offset,offset+input.limit)){
    if(row.continuationCount){
      const recorded=recording(row.ref.id);
      if(recorded)row.recorded=recorded;
    }
    bytes+=Buffer.byteLength(canonical(row))+1;
    if(bytes>10240)break;
    items.push(row);
  }
  if(!items.length&&offset<visible.length)fail('LIMIT_EXCEEDED','A workspace row exceeds its presentation budget');
  const next=offset+items.length;
  return {...summary,items,...(next<visible.length?{nextCursor:sealCursor({...scope,revision,fingerprint,offset:next},key)}:{})};
}
