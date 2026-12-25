/** Evidence values carried by graph atoms. No implicit task or policy changes. */
export interface MatrixCell {
 id:string
 claim:string
 axes:Record<string,string>
 phase:'empty'|'started'|'implemented'|'qualified'
 integration:'pending'|'partial'|'verified'|'irrelevant'
 lane:'active'|'deferred'|'dropped'|'retired'
 needs:string[]
 related:string[]
 proof?:string
 join?:string
 accepted?:string
 reason?:string
 snapshot?:string
}
export interface MatrixSnapshot {
 kind:'moment.matrix/1'
 target:{systemId:string,contextId:string,incidentId:string}
 parent:string|null
 cells:MatrixCell[]
}
