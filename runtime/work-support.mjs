import {fail} from './json.mjs';
import {supportContested} from './semantic-core.mjs';

// A publication can declare more dependencies than its short list of
// requirements. The publishing kernel and the returning client agree on keys.
export function basisReference(key,scope) {
  if(key.startsWith('checkout:'))return {systemId:scope.systemId,contextId:scope.contextId,id:key.slice(9)};
  if(!key.startsWith('ref:'))fail('INVALID_ARGUMENT','Source basis must identify a current qualified reference or checkout');
  const parts=key.slice(4).split('/');
  if(parts.length!==3)fail('INVALID_ARGUMENT','Use a qualified reference dependency');
  const [systemId,contextId,id]=parts;
  return {systemId,contextId,id};
}

// Digest equality alone cannot see a withdrawal of a visible assertion.
export function supportChanged(head,support) {
  let asserted=false,withdrawn=false,latest=0;
  for(const row of support) {
    if(row.status==='asserted')asserted=true;
    if(row.status==='withdrawn'){
      withdrawn=true;
      latest=Math.max(latest,row.withdrawnAtRevision);
    }
  }
  return supportContested(asserted,withdrawn,head.revision,latest);
}
