import test from 'node:test'
import assert from 'node:assert/strict'
import {constants,createHash,generateKeyPairSync,sign} from 'node:crypto'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {verifyKit} from '../tools/verify-kit.mjs'

test('only the pinned key and the signed bytes pass verification',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'orbita signing '))
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const file=join(dir,'sample.zip')
  const hash=b=>createHash('sha256').update(b).digest('hex')
  const {publicKey,privateKey}=generateKeyPairSync('rsa',{modulusLength:3072})
  const pin=hash(publicKey.export({format:'der',type:'spki'}))
  const bytes=Buffer.from('local test data')
  const digest=hash(bytes)
  const sig=sign('sha256',bytes,{key:privateKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32})
  await writeFile(file,bytes)
  await writeFile(join(dir,'Orbita-publisher.pem'),publicKey.export({format:'pem',type:'spki'}))
  await assert.rejects(verifyKit(file,digest,pin),{code:'ENOENT'})
  await writeFile(file+'.sig',sig)
  assert.deepEqual(await verifyKit(file,digest,pin),bytes)
  await assert.rejects(verifyKit(file,digest,''),/Expected/)
  await assert.rejects(verifyKit(file,digest,'0'.repeat(64)),/publisher/)
  const altered=Buffer.from('altered data')
  await writeFile(file,altered)
  await assert.rejects(verifyKit(file,digest,pin),/digest mismatch/)
  await assert.rejects(verifyKit(file,hash(altered),pin),/Invalid signature/)
  await writeFile(file,bytes)
  sig[0]^=1
  await writeFile(file+'.sig',sig)
  await assert.rejects(verifyKit(file,digest,pin),/Invalid signature/)
})
