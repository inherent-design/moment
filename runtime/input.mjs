import { createReadStream } from 'node:fs';
import { parseJson } from './wire.mjs';
import { fail } from './json.mjs';

/** Explicit command input; bounded before decoding or creating any store state. */
export async function readJsonInput(source,{maximumBytes=1048576}={}) {
  if(!Number.isSafeInteger(maximumBytes)||maximumBytes<1||maximumBytes>8388608)fail('INVALID_ARGUMENT','JSON input bound must be 1–8388608 bytes');
  const stream=source==='-'?process.stdin:createReadStream(source),chunks=[];let size=0;
  for await (const chunk of stream) {
    const bytes=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);size+=bytes.length;
    if (size>maximumBytes) fail('LIMIT_EXCEEDED',maximumBytes===1048576?'JSON input exceeds the 1 MiB byte limit':maximumBytes===8388608?'JSON input exceeds the 8 MiB byte limit':'JSON input exceeds its '+maximumBytes+' byte limit');
    chunks.push(bytes);
  }
  let text;
  try { text=new TextDecoder('utf-8',{ fatal:true,ignoreBOM:true }).decode(Buffer.concat(chunks)); }
  catch { throw new SyntaxError('JSON input must be valid UTF-8'); }
  return parseJson(text);
}
