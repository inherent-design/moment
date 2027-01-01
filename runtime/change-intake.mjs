import {matrixView} from './matrix.mjs';

// Start independently. To revise an existing promise, use branchMatrix instead.
export function changeIntake(target,claim) {
 const row=(id,area,claim,needs=[],related=[])=>({
  id,axes:{area},claim,phase:'empty',lane:'active',integration:'pending',needs,related,
 });
 const draft={kind:'moment.matrix/1',target,parent:null,cells:[
  row('promise','intent',claim),
  row('sources','intent','The current request, corrections, governing sources and local exceptions support the acceptance criteria. Disputed versions and unrelated commitments are visible.',['promise']),
  row('baseline','evidence','An observation on the previous revision or a missing capability distinguishes the problem from a working control.',['sources']),
  row('implementation','product','The receiving source covers the stated change. Follow the decision from input to observable result and identify the limits of any model or proof.',['baseline']),
  row('recovery','product','An adverse case that could fool the happy path is contained. Check relevant permissions, ambiguous outcomes, partial work, recovery and prior state.',['implementation']),
  row('schemas','contract','The actual reader sees the intended structure, field meanings and version. Verify generated outputs, strict and invalid inputs, omission and compatibility.',['implementation']),
  row('mcp','contract','A connected client discovers the intended operation and arguments. Check the advertised profile, permission, result, error and size against the implementation.',['implementation','schemas']),
  row('guidance','agent','A returning worker can locate the receiving checkout’s current source, see where a saved observation differs and identify the next legitimate action.',['sources'],['mcp']),
  row('hooks','agent','The actual trigger supplies a relevant bounded cue. The negative or opted-out path preserves user control, existing work and context.',['implementation'],['guidance']),
  row('commands','reader','A user can find the operation, inspect the result, distinguish an effect from a preview and recover from a mistake using the documented interface.',['implementation'],['schemas']),
  row('recipient','reader','The changed behavior works at the named receiving boundary. Record what assistance the reader had and separate each independent consumer from the producer.',['implementation','recovery'],['commands','mcp','guidance','hooks']),
  row('cost','evidence','The measured change in time, bytes or resource usage fits the receiving path. Preserve scope, limits and material regressions.',['implementation'],['recipient']),
  row('consistency','maintenance','Readers, unchanged callers, guidance, examples and operations agree with the checked behavior. Revisit the changed promise from the public entry point.',['sources','implementation'],['commands','mcp','guidance','hooks','schemas']),
  row('package','delivery','The exact candidate reaches a clean recipient with its dependencies and recovery path. Distinguish source, package, installed version and loaded behavior.',['implementation'],['consistency','recipient']),
  row('field','adoption','An ordinary user or worker reaches the intended outcome without extra hints on the selected host. Check an outstanding independent obligation.',['recipient'],['package']),
  row('handoff','continuity','A returning reader can recover the current decision, unresolved items, evidence and next action from one owner. Preserve original failures and transferable limits.',['sources'],['recipient','field']),
 ]};
 matrixView(draft);
 return draft;
}
