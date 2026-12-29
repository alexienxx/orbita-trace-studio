// Use a trusted checkout. Both fingerprints must come from an independent record.
import {constants,createHash,createPublicKey,verify} from 'node:crypto'
import {lstat,readFile} from 'node:fs/promises'
import {dirname,join} from 'node:path'
import {pathToFileURL} from 'node:url'

const hash=data=>createHash('sha256').update(data).digest('hex')
async function load(file,max){
  const info=await lstat(file)
  if(!info.isFile() || !info.size || info.size>max)throw Error('Invalid kit file')
  const bytes=await readFile(file)
  if(bytes.length!==info.size)throw Error('File changed while reading')
  return bytes
}

export async function verifyKit(file,digest,pin){
  if(!file?.endsWith('.zip') || ![digest,pin].every(x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x)))
    throw Error('Expected ZIP path, SHA-256 and trusted SPKI SHA-256')
  const bytes=await load(file,2*1024*1024)
  if(hash(bytes)!==digest)throw Error('Archive digest mismatch')
  const pem=await load(join(dirname(file),'Orbita-publisher.pem'),2048)
  if(!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+\r?\n-----END PUBLIC KEY-----\r?\n?$/.test(pem.toString('utf8')))
    throw Error('Expected one public key')
  const key=createPublicKey(pem)
  if(key.asymmetricKeyType!=='rsa' || key.asymmetricKeyDetails.modulusLength!==3072 ||
    hash(key.export({format:'der',type:'spki'}))!==pin)throw Error('Untrusted publisher')
  const signature=await load(file+'.sig',384)
  if(signature.length!==384 || !verify('sha256',bytes,{
    key,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32
  },signature))throw Error('Invalid signature')
  return bytes
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==5)throw Error('Expected three arguments')
    await verifyKit(...process.argv.slice(2))
    console.log('Verified ZIP, publisher and RSA-PSS signature.')
  }catch{
    console.error('Verification failed. Do not open the kit. Check the three files and both trusted digests.')
    process.exitCode=1
  }
}
