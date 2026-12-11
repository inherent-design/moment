import {join,relative,isAbsolute,sep} from 'node:path';
import {lstatSync} from 'node:fs';
import {readPrivateBytes} from './private-files.mjs';
import {parseJson} from './wire.mjs';
import {canonical,fail} from './json.mjs';
import {validateSurface} from './bindings.mjs';
import {captureDirectory,capturePath} from './captures.mjs';
import {withCohortIndex} from './capture-cohorts.mjs';

const same=(a,b)=>canonical(a)===canonical(b),inside=(root,path)=>{const p=relative(root,path);return !!p&&p!=='..'&&!p.startsWith('..'+sep)&&!isAbsolute(p);};
/** Source-bound synchronous native read port. No nested kernel call during a
 * transaction, selected body read, new index, or lifecycle effect. */
export function readManagedArtifactIndex(root,selection,{binding,maximumControlBytes}){
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(selection.snapshotId))fail('INVALID_ARGUMENT','Producer membership requires its exact native snapshot ID');
 const target={systemId:selection.target.systemId,contextId:selection.target.contextId,incidentId:selection.target.incidentId};
 const directory=capturePath(captureDirectory(root,target),'cohorts'),path=join(directory,selection.snapshotId+'.json');
 const raw=readPrivateBytes(path,Math.min(maximumControlBytes,262144)),snapshot=parseJson(raw.toString());validateSurface('CaptureCohortSnapshot',snapshot);
 if(snapshot.id!==selection.snapshotId||snapshot.snapshotDigest!==selection.snapshotDigest||!same(snapshot.target,target)||snapshot.namespace!==binding.namespace||snapshot.index.path!==join(directory,selection.snapshotId+'.sqlite')||snapshot.coverage!=='complete'||snapshot.held||snapshot.files!==selection.memberCount)fail('IDENTITY_CONFLICT','Producer index differs from its complete declared same-work native snapshot');
 if(snapshot.index.identity.size+raw.length>maximumControlBytes)fail('LIMIT_EXCEEDED','Producer index verification exceeds its current finite control-read allowance');
 for(const observed of snapshot.roots){
  if(observed.kind!=='generated'||!inside(binding.location.path,observed.path)||observed.sourceRoot&&!inside(binding.location.path,observed.sourceRoot))fail('IDENTITY_CONFLICT','Producer index roots or counterparts exceed the actual bound generated-output namespace');
  // Ancestors remain nofollow, including a replaced intermediate directory.
  capturePath(binding.location.path,relative(binding.location.path,observed.path).split(sep).join('/'));
  const current=lstatSync(observed.path,{bigint:true});
  if(!current.isDirectory()||current.isSymbolicLink()||String(current.dev)!==observed.identity.dev||String(current.ino)!==observed.identity.ino)fail('IDENTITY_CONFLICT','Producer index root was replaced after its original observation');
 }
 const totals=withCohortIndex(snapshot,db=>new Map(db.prepare("SELECT root_id,coalesce(sum(json_extract(body,'$.before.size')),0) AS bytes FROM members GROUP BY root_id").all().map(row=>[row.root_id,row.bytes])));
 return {...selection,scope:'declared-membership',observedRoots:snapshot.roots.map(value=>({id:value.id,path:binding.namespace+'/'+relative(binding.location.path,value.path).split(sep).join('/'),files:value.files,logicalBytes:totals.get(value.id)??0}))};
}
