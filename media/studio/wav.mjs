// Reads the format and length of a PCM WAV file from its RIFF header (no audio decoding needed).
import {readFileSync} from 'node:fs';

export function readWavInfo(buffer){
 const b=Buffer.isBuffer(buffer)?buffer:readFileSync(buffer);
 if(b.length<12||b.toString('ascii',0,4)!=='RIFF'||b.toString('ascii',8,12)!=='WAVE')throw Error('Not a RIFF/WAVE file');
 let fmt=null,dataBytes=null,o=12;
 while(o+8<=b.length){
  const id=b.toString('ascii',o,o+4),size=b.readUInt32LE(o+4),body=o+8;
  if(id==='fmt '){
   if(size<16||body+16>b.length)throw Error('WAV fmt chunk too short');
   fmt={format:b.readUInt16LE(body),channels:b.readUInt16LE(body+2),sample_rate:b.readUInt32LE(body+4),byte_rate:b.readUInt32LE(body+8),block_align:b.readUInt16LE(body+12),bits_per_sample:b.readUInt16LE(body+14)};
  }else if(id==='data'){
   // A writer that never closed the file can leave the size as 0 or 0xFFFFFFFF; then trust the file length.
   dataBytes=(size===0||size===0xFFFFFFFF||body+size>b.length)?b.length-body:size;
   break;
  }
  o=body+size+(size&1);
 }
 if(!fmt)throw Error('WAV fmt chunk missing');
 if(dataBytes===null)throw Error('WAV data chunk missing');
 if(!fmt.byte_rate)throw Error('WAV byte rate is 0');
 return {...fmt,data_bytes:dataBytes,duration_ms:Math.round(dataBytes*1000/fmt.byte_rate)};
}
