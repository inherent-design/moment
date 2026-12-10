import {lstatSync} from 'node:fs';
import {canonical,digest,bytesDigest,fail} from './json.mjs';
import {readPrivateBytes} from './private-files.mjs';
import {retainedCapture,historicalCapture,captureFrontier,payloadPath} from './captures.mjs';
import {withCohortIndex} from './capture-cohorts.mjs';
import {reviewCaptureRetention} from './capture-retention.mjs';
import {captureRetentionDependencies} from './semantic-core.mjs';

/** Reuse the existing executed retention semantics. A new root label cannot
 * supersede a registered original, pin, claim, reader, world or dependency.
 * The optional original basis is only used under a controller's checked own
 * publication transition; current authority/support are still retrieved.
 */
export async function reviewCohortLegacy(root,files,snapshot,domain,{original,currentDigest,cache=new Map()}={}){
 const current=await retainedCapture(root,snapshot.target,domain);
 if(!current)return;
 const basis=original?await historicalCapture(snapshot.target,original,domain):current;
 if(!basis.manifest.payloads.length&&!basis.manifest.claims.length)return;
 const legacy=files.policy.legacy;
 if(!legacy||legacy.manifestDigest!==basis.head.digest)fail('FORBIDDEN','Existing capture obligations require an explicit policy-bound legacy review; a new cohort label cannot release them');
 const policyDigest=bytesDigest(readPrivateBytes(legacy.policyFile)),custodyDigest=bytesDigest(readPrivateBytes(legacy.custodyFile));
 const context=await domain('context.get',{contextId:snapshot.target.contextId}),key=canonical({basis:basis.head.digest,snapshot:snapshot.snapshotDigest,policyDigest,custodyDigest,currentDigest:currentDigest??current.head.digest});
 const old=cache.get(key);
 if(old&&old.contextRevision===context.revision){let valid=true;for(const [id,revision] of old.contexts)if((await domain('context.get',{contextId:id})).revision!==revision)valid=false;if(valid)return old.result;}
 const contexts=new Map([[snapshot.target.contextId,context.revision]]);
 const observedDomain=async(method,input)=>{if(method==='graph.query'&&!contexts.has(input.contextId))contexts.set(input.contextId,(await domain('context.get',{contextId:input.contextId})).revision);return domain(method,input);};
 const frontier=await captureFrontier(basis.manifest,observedDomain),matches=[];
 withCohortIndex(snapshot,db=>{
  const byPath=db.prepare('SELECT body FROM members WHERE path=?'),byPhysical=db.prepare('SELECT body FROM members WHERE dev=? AND ino=?');
  for(const payload of frontier.payloads){
   if(payload.kind==='tree')continue;
   const path=payloadPath(root,snapshot.target,payload.path,basis.manifest);let found=byPath.get(path);
   if(!found){try{const at=lstatSync(path,{bigint:true});found=byPhysical.get(String(at.dev),String(at.ino));if(found)fail('CAPABILITY_UNAVAILABLE','Registered physical alias requires an explicit canonical path mapping before this legacy intake: '+payload.id);}catch(error){if(error.code!=='ENOENT')throw error;}}
   if(found)matches.push({payload,member:JSON.parse(found.body)});
  }
 });
 // Disjoint legacy metadata stays unchanged; no release of its obligations is inferred.
 if(!matches.length)return {manifestDigest:basis.head.digest,policyDigest,custodyDigest,intersections:0,intersectionDigest:digest([])};
 const ids=[...new Set(matches.map(row=>row.payload.parentTree??row.payload.id))];
 if(ids.length>128)fail('LIMIT_EXCEEDED','Legacy preservation selection exceeds its frozen128-scope review boundary; retain the original declarations and use explicit tree preservation scopes');
 let analysis;
 await reviewCaptureRetention(root,{target:snapshot.target,manifestDigest:basis.head.digest,policyFile:legacy.policyFile,custodyFile:legacy.custodyFile,payloadIds:ids,maximumBytes:65536},observedDomain,{retainedBasis:basis,currentDispositionDigest:currentDigest??current.head.digest,onAnalysis:value=>analysis=value});
 for(const {payload,member} of matches){
  const state=analysis.states.get(payload.id),decision=captureRetentionDependencies(state.preliminary,analysis.required.has(payload.id));
  if(analysis.originalRequired.has(payload.id)||!['CaptureRetentionCandidateMeaning','CaptureRetentionCandidateExact','CaptureRetentionDeferRecovery'].includes(decision)||state.facts.guarantee!==member.guarantee)fail('FORBIDDEN','Registered payload '+payload.id+' retains an incompatible original, role, claim, dependency or consumer obligation: '+decision);
 }
 const result={manifestDigest:basis.head.digest,policyDigest,custodyDigest,intersections:matches.length,intersectionDigest:digest(matches.map(row=>({id:row.payload.id,member:row.member.id,guarantee:row.member.guarantee})).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0))};
 for(const [id,revision] of contexts)if((await domain('context.get',{contextId:id})).revision!==revision)fail('REVISION_CONFLICT','Legacy support changed during current retention review; preserve the original operation');
 cache.clear();cache.set(key,{contextRevision:context.revision,contexts:[...contexts],result});return result;
}
