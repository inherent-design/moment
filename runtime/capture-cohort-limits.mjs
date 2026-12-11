import {fail} from './json.mjs';

/** Shared existing native service bounds, independent of model resources. */
export function validateCohortLimits(limits){
 for(const [key,value]of Object.entries(limits))if(!Number.isSafeInteger(value)||value<0)fail('INVALID_ARGUMENT','Cohort limit '+key+' must be a nonnegative safe integer');
 if(limits.residentMembers<1||limits.residentMembers>4096||limits.residentBytes<16384||limits.residentBytes>16777216||limits.chunkFiles<1||limits.chunkFiles>4096||limits.chunkBytes<1||limits.chunkBytes>1073741824||limits.maximumMillis<1||limits.maximumMillis>1800000||limits.maximumActiveMillis<limits.maximumMillis||limits.maximumActiveMillis>86400000||limits.maximumRssBytes<67108864||limits.maximumRssBytes>1073741824||limits.maximumStoreBytes<limits.maximumMetadataBytes||limits.maximumStoreBytes>8589934592||limits.recoveryReserveMillis>=limits.maximumMillis||limits.targetChunkMillis<1||limits.maximumMetadataBytes<65536||limits.maximumMetadataBytes>1073741824||limits.readBytesPerSecond<1||limits.writeBytesPerSecond<1||limits.cpuMillisPerSecond<1||limits.cpuMillisPerSecond>1000)fail('INVALID_ARGUMENT','Cohort service profile is outside qualified resident, chunk, time or rate bounds');
 return limits;
}
