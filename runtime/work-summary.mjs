// Routing labels can be printed or offered as choices. Keep the original
// purpose and its digest intact, including whitespace and Markdown.
export function workLabel(purpose) {
  const points=[];
  let space=false,ended=false;
  for(const point of purpose){
    if(/[\r\n\u2028\u2029]/u.test(point)){ended=points.length>0;continue;}
    if(/[\s\p{Cc}\p{Bidi_Control}]/u.test(point)){space=points.length>0;continue;}
    if(ended||points.length+Number(space)>=100)
      return {label:points.slice(0,99).join('').trimEnd()+'…',labelTruncated:true};
    if(space)points.push(' ');
    points.push(point);space=false;
  }
  return {label:points.join('')||'(untitled)',labelTruncated:false};
}

export function incidentSummary({ref,digest,value}) {
  return {ref,digest,status:value.status,...workLabel(value.purpose)};
}
