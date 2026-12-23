import {watch,mkdirSync,lstatSync} from 'node:fs';
import {MetadataSignals} from './metadata-signals.mjs';
import {join,dirname,resolve} from 'node:path';
import {canonical,digest,bytesDigest,fail,DomainError} from './json.mjs';
import {readPrivateBytes,readPrivateJson,replacePrivate} from './private-files.mjs';
import {parseJson} from './wire.mjs';
import {validateSurface} from './bindings.mjs';
import {captureDirectory,captureTarget,retainedCapture,captureFrontier} from './captures.mjs';
import {reviewCaptureRetention} from './capture-retention.mjs';
import * as core from './semantic-core.mjs';

const limitations=['Read-only latest assessment; no model, native effect, goal activation or consumer contact.','A candidate is neither an admitted operation nor a recovery proof. Follow actual review basis and current availability before acting.','Filesystem notifications are cooperative hints, not a universal reader detector. Bounded reconciliation of declared metadata paths recovers missed notifications; it does not establish reader or payload coverage.'];
const optional=(path,maximumBytes)=>{try{return readPrivateBytes(path,maximumBytes);}catch(error){if(error.code==='ENOENT')return;throw error;}};
const key=target=>digest(target).slice(7);
const directory=root=>join(root,'runtime/capture-assessments');
const reportPath=(root,target)=>join(directory(root),key(target)+'.json');
function ensureDirectory(root){
  mkdirSync(directory(root),{recursive:true,mode:0o700});
  const stat=lstatSync(directory(root));if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid()||stat.mode&0o077)fail('IDENTITY_CONFLICT','Capture assessment reports require a private owned directory');
}
const validSelection=selection=>{
  captureTarget(selection.target);
  for(const path of [selection.policyFile,selection.custodyFile])if(typeof path!=='string'||resolve(path)!==path)fail('INVALID_ARGUMENT','Capture assessment selects absolute private input paths');
  if(!selection.payloadIds.length||selection.payloadIds.length>128||new Set(selection.payloadIds).size!==selection.payloadIds.length||selection.payloadIds.some(id=>!id.length||id.length>256)||!Number.isSafeInteger(selection.maximumBytes)||selection.maximumBytes<1024||selection.maximumBytes>65536)fail('LIMIT_EXCEEDED','Capture assessment selection exceeds its payload or response budget');
};
function configuration(value){
  validateSurface('CaptureAssessmentConfiguration',value);
  if(value.selections.length>8||!Number.isSafeInteger(value.maximumAssessmentsPerHour)||value.maximumAssessmentsPerHour<1||value.maximumAssessmentsPerHour>128)fail('LIMIT_EXCEEDED','Select at most eight capture assessments and 1–128 assessments per hour');
  const keys=new Set();for(const selection of value.selections){validSelection(selection);if(keys.has(key(selection.target)))fail('INVALID_ARGUMENT','Duplicate capture assessment target');keys.add(key(selection.target));}return value;
}

/** Operator-local reports contain private policy selections; never a delegated MCP projection. */
export function readCaptureAssessment(root,target){
  captureTarget(target);const bytes=optional(reportPath(root,target),131072);if(!bytes)return;
  const report=parseJson(bytes.toString('utf8'));validateSurface('CaptureAssessmentReport',report);
  if(canonical(report.target)!==canonical(target))fail('IDENTITY_CONFLICT','Capture assessment target differs');return report;
}

/** One bounded read-only observer. It never imports an effect adapter or provider. */
export class CaptureAssessmentRuntime {
  constructor(root,domain,{now=()=>Date.now(),watchFiles=true}={}){
    this.root=root;this.domain=domain;this.now=now;this.watchFiles=watchFiles;this.pending=new Map();this.dependencies=new Map();this.watchers=[];
    this.configPath=join(root,'runtime/capture-assessment.json');this.statePath=join(directory(root),'budget.json');
    this.state={state:'disabled',reason:'Capture assessment is not configured'};
    this.onConfigurationSignal=()=>this.reload();this.configurationSignals=()=>[{path:this.configPath,notify:this.onConfigurationSignal}];this.signals=new MetadataSignals({automatic:watchFiles});this.signals.select(this.configurationSignals());
    // Darwin can block the event loop on FSEvents teardown. The selected configuration paths already share a metadata timer.
    if(watchFiles&&process.platform!=='darwin')try{this.configWatcher=watch(join(root,'runtime'),(_type,name)=>{if(name?.toString()==='capture-assessment.json')this.reload();}).on('error',()=>{this.watchIssue='Configuration notifications unavailable; bounded metadata reconciliation remains active';});}
    catch{this.watchIssue='Configuration notifications unavailable; bounded metadata reconciliation remains active';}
    this.reload();
  }
  status(){return {...this.state,...(this.watchIssue?{reason:this.state.reason+'; '+this.watchIssue}:{})};}
  disable(reason){this.signals.select(this.configurationSignals());this.config=undefined;this.pending.clear();for(const watcher of this.watchers)watcher.close();this.watchers=[];this.state={state:'unavailable',reason};}
  reload(){
    if(this.closed)return;this.signals.select(this.configurationSignals(),{refresh:true});this.generation=(this.generation??0)+1;for(const watcher of this.watchers)watcher.close();this.watchers=[];
    try{
      const bytes=optional(this.configPath);this.config=bytes?configuration(parseJson(bytes.toString('utf8'))):undefined;
      this.pending.clear();this.state={state:this.config?.enabled?'ready':'disabled',reason:this.config?.enabled?'Read-only capture assessment is enabled':'Capture assessment is not enabled'};
      if(!this.config?.enabled){this.signals.select(this.configurationSignals());return;}
      this.signals.select([...this.configurationSignals(),...this.config.selections.flatMap(selection=>{const notify=()=>this.enqueue(selection);return [selection.policyFile,selection.custodyFile,join(captureDirectory(this.root,selection.target),'current.json')].map(path=>({path,notify}));})]);
      if(this.watchFiles){
        const watched=new Map();
        for(const selection of this.config.selections){
          const files=[selection.policyFile,selection.custodyFile,join(captureDirectory(this.root,selection.target),'current.json')];
          for(const file of files){const dir=dirname(file);if(!watched.has(dir))watched.set(dir,new Map());const names=watched.get(dir);if(!names.has(file))names.set(file,[]);names.get(file).push(selection);}
        }
        for(const [dir,files]of watched){
          const stat=lstatSync(dir);if(!stat.isDirectory()||stat.isSymbolicLink()||stat.uid!==process.getuid())fail('IDENTITY_CONFLICT','Capture assessment watches only existing owned input directories');
          let watcher;try{watcher=watch(dir,(_type,name)=>{for(const [file,selections]of files)if(!name||join(dir,name.toString())===file)for(const selection of selections)this.enqueue(selection);});}catch{this.watchIssue='Input notifications unavailable; bounded metadata reconciliation remains active';continue;}
          watcher.on('error',()=>{this.watchIssue='Input notifications unavailable; bounded metadata reconciliation remains active';watcher.close();});this.watchers.push(watcher);
        }
      }
      for(const selection of this.config.selections)this.enqueue(selection);
    }catch(error){this.disable(error.code??'Capture assessment configuration is unavailable');}
  }
  enqueue(selection){if(this.closed||!this.config?.enabled||!this.config.selections.some(current=>canonical(current)===canonical(selection)))return;this.pending.set(key(selection.target),selection);if(!this.scheduled&&!this.running)this.scheduled=setImmediate(()=>{this.scheduled=undefined;this.running=this.drain().finally(()=>{this.running=undefined;if(this.pending.size&&!this.closed)this.enqueue(this.pending.values().next().value);});});}
  committed({contextId,method,subjectRefs=[]}){
    if(!this.config?.enabled)return;
    for(const selection of this.config.selections){
      const refs=this.dependencies.get(key(selection.target))??[],incident={...selection.target,id:selection.target.incidentId};
      if(core.captureAuthorityChange(method)&&[selection.target.contextId,...refs.map(ref=>ref.contextId)].includes(contextId)||subjectRefs.some(ref=>ref.contextId===incident.contextId&&ref.id===incident.id||refs.some(item=>canonical(item)===canonical(ref))))this.enqueue(selection);
    }
  }
  async observe(selection){
    const refs=new Map(),issues=[],values={selection},add=ref=>{if(ref&&typeof ref==='object'&&typeof ref.systemId==='string'&&typeof ref.contextId==='string'&&typeof ref.id==='string'){refs.set(canonical(ref),ref);if(refs.size>64)fail('LIMIT_EXCEEDED','Capture assessment exceeds 64 evidence references');}};
    const collect=value=>{if(!value||typeof value!=='object')return;if(Array.isArray(value)){for(const item of value)collect(item);return;}if(Array.isArray(value.sources))for(const ref of value.sources)add(ref);for(const item of Object.values(value))if(item&&typeof item==='object')collect(item);};
    const attempt=async(label,fn)=>{try{values[label]=await fn();}catch(error){issues.push({code:error.code??'CAPABILITY_UNAVAILABLE',message:'Capture assessment cannot read '+label});}};
    await attempt('context',async()=>{const {revision:_,...context}=await this.domain('context.get',{contextId:selection.target.contextId,includeAuthorityRevision:true});return context;});
    await attempt('incident',()=>this.domain('incident.get',{contextId:selection.target.contextId,incidentId:selection.target.incidentId}));
    for(const [label,path]of [['policy',selection.policyFile],['custody',selection.custodyFile]])await attempt(label,()=>{
      const bytes=readPrivateBytes(path),value=parseJson(bytes.toString('utf8'));collect(value);return bytesDigest(bytes);
    });
    await attempt('manifest',async()=>{
      const retained=await retainedCapture(this.root,selection.target,this.domain);if(!retained)fail('NOT_FOUND','No registered capture');
      add(retained.head.record);collect(retained.manifest);
      const frontier=await captureFrontier(retained.manifest,this.domain);for(const basis of frontier.basis)add(basis.ref);
      return retained.head;
    });
    const bodies=[];let bytes=0;
    for(const ref of [...refs.values()].sort((a,b)=>canonical(a).localeCompare(canonical(b))))await attempt('support:'+canonical(ref),async()=>{
      const result=await this.domain('graph.query',{contextId:ref.contextId,selector:{ids:[ref.id],assertionStatus:'asserted'},limit:1});
      const item=result.items.find(item=>canonical(item.record.ref)===canonical(ref))??null;bytes+=Buffer.byteLength(canonical(item));if(bytes>262144)fail('LIMIT_EXCEEDED','Capture assessment evidence budget exceeded');bodies.push({ref,item});return item?item.record.digest:null;
    });
    return {inputDigest:digest({values,bodies,issues}),refs:[...refs.values()],issues,manifestDigest:values.manifest?.digest};
  }
  budget(){
    const at=this.now();let value;
    try{value=readPrivateJson(this.statePath,1024);}catch(error){if(error.code!=='ENOENT')throw error;value={formatVersion:1,windowStart:at,count:0};}
    if(value.formatVersion!==1||Object.keys(value).sort().join(',')!=='count,formatVersion,windowStart'||!Number.isSafeInteger(value.windowStart)||!Number.isSafeInteger(value.count)||value.count<0||value.count>128)fail('IDENTITY_CONFLICT','Capture assessment budget custody is invalid');
    if(at-value.windowStart>=3600000)value={formatVersion:1,windowStart:at,count:0};
    return value;
  }
  async drain(){
    while(this.pending.size&&!this.closed&&this.config?.enabled){
      const [id,selection]=this.pending.entries().next().value;this.pending.delete(id);
      try{
        const generation=this.generation;
        const observed=await this.observe(selection);this.dependencies.set(id,observed.refs);
        if(this.closed||generation!==this.generation||!this.config?.enabled)continue;
        const previous=readCaptureAssessment(this.root,selection.target),budget=this.budget();
        if(previous?.inputDigest===observed.inputDigest&&['assessed','held','unavailable'].includes(previous.state))continue;
        ensureDirectory(this.root);
        const report={formatVersion:1,target:selection.target,inputDigest:observed.inputDigest,observedAt:new Date(this.now()).toISOString(),state:'pending',limitations};
        if(!core.captureAssessment(this.config.enabled,true,budget.count<this.config.maximumAssessmentsPerHour)){report.state='budget';report.error={code:'LIMIT_EXCEEDED',message:'Capture assessment hourly budget is exhausted; no timer or model retry is running'};}
        else{
          budget.count++;replacePrivate(this.statePath,canonical(budget)+'\n');replacePrivate(reportPath(this.root,selection.target),canonical(report)+'\n');
          try{
            if(observed.issues.length)throw new DomainError(observed.issues[0].code,observed.issues[0].message);
            report.review=await reviewCaptureRetention(this.root,{...selection,manifestDigest:observed.manifestDigest},this.domain);
            const after=await this.observe(selection);
            if(this.closed||generation!==this.generation||!this.config?.enabled)continue;
            if(after.inputDigest!==observed.inputDigest)throw new DomainError('REVISION_CONFLICT','Capture assessment inputs changed during retrieval; await a relevant change or review explicitly');
            report.state=report.review.omittedPayloadIds.length||report.review.items.some(item=>item.decision.startsWith('CaptureRetentionDefer'))?'held':'assessed';
          }catch(error){delete report.review;report.state='unavailable';report.error={code:error.code??'CAPABILITY_UNAVAILABLE',message:error.code?error.message:'Capture assessment is unavailable; inspect its selected inputs'};}
        }
        if(this.closed||generation!==this.generation||!this.config?.enabled)continue;
        validateSurface('CaptureAssessmentReport',report);replacePrivate(reportPath(this.root,selection.target),canonical(report)+'\n');
      }catch(error){this.state={state:'unavailable',reason:error.code??'Capture assessment custody needs inspection'};}
    }
  }
  nextDelay(){return this.signals.nextDelay();}
  maintain(){this.signals.poll();}
  async idle(){this.signals.poll(true);while(this.scheduled||this.running){if(this.scheduled)await new Promise(resolve=>setImmediate(resolve));if(this.running)await this.running;}}
  async close(){this.closed=true;this.signals.close();clearImmediate(this.scheduled);this.scheduled=undefined;this.pending.clear();this.configWatcher?.close();for(const watcher of this.watchers)watcher.close();if(this.running)await this.running;}
}
