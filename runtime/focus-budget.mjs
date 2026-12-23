import {DomainError} from './json.mjs';

// JSON Schema maxLength counts characters. Stored focus text is bounded in UTF-8 bytes.
export function checkFocusBytes(action) {
  if(action?.kind!=='select')return;
  for(const [name,maximumBytes] of Object.entries({purposeKey:256,label:512,purpose:4096,returnPoint:2048})){
    if(typeof action[name]!=='string')continue;
    const actualBytes=Buffer.byteLength(action[name]);
    if(actualBytes<=maximumBytes)continue;
    const field='action.'+name;
    const error=new DomainError('INVALID_ARGUMENT',`${field} is ${actualBytes} UTF-8 bytes. Shorten it to ${maximumBytes} bytes or fewer.`);
    error.details={field,actualBytes,maximumBytes};
    throw error;
  }
}
