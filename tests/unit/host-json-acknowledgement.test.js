/** @jest-environment node */
const {test,expect}=require('@jest/globals');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {spawnSync}=require('node:child_process');

test('installed SDK JSON save acknowledges atomic flush, rejects missing setup/write failures and recovers across restart',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'fdo-json-ack-'));
 const sdk=path.resolve('node_modules/@anikitenko/fdo-sdk');
 // SDK 1.9.2 reports a blocked storage root from flush(); older SDKs threw from useStore().
 const [major,minor,patch]=require(path.join(sdk,'package.json')).version.split('.').map(Number);
 const strict=major>1||(major===1&&(minor>9||(minor===9&&patch>=2)));
 const invoke=source=>{
  const entry=path.join(root,'fixture.cjs');fs.writeFileSync(entry,source);
  // The SDK probes localStorage on import. Give Node 25+ an isolated file so stderr stays meaningful.
  const storageArg=`--localstorage-file=${path.join(root,'webstorage.db')}`;
  const result=spawnSync(process.execPath,[storageArg,entry],{encoding:'utf8',timeout:10000,cwd:root,env:{...process.env,FDO_SDK_LOG_ROOT:path.join(root,'logs'),FDO_SDK_STORAGE_ROOT:''}});
  expect(result.stderr).toBe('');expect(result.status).toBe(0);return JSON.parse(result.stdout.split('RESULT:').at(-1));
 };
 try {
  const storage=path.join(root,'storage');
  const result=invoke(`
const fs=require('node:fs'),path=require('node:path');const {PluginRegistry}=require(${JSON.stringify(sdk)});
(async()=>{
 let missingGrants=false,missingRoot=false,rejected=false,diskFull=false;
 PluginRegistry.configureCapabilities({granted:[]});try{PluginRegistry.useStore('json');}catch{missingGrants=true;}
 PluginRegistry.configureCapabilities({granted:['storage','storage.json']});try{PluginRegistry.useStore('json');}catch{missingRoot=true;}
 fs.writeFileSync(${JSON.stringify(storage)},'blocked root');PluginRegistry.configureStorage({rootDir:${JSON.stringify(storage)}});
 let store;try{store=PluginRegistry.useStore('json');}catch(error){if(${strict})throw error;rejected=true;}
 if(store){store.set('setting','not acknowledged');try{await store.flush();}catch{rejected=true;}}
 fs.unlinkSync(${JSON.stringify(storage)});store=store||PluginRegistry.useStore('json');store.set('setting','recovered');await store.flush();
 const mkdir=fs.promises.mkdir;fs.promises.mkdir=async()=>{throw Object.assign(new Error('fixture disk full'),{code:'ENOSPC'});};
 store.set('setting','disk full snapshot');try{await store.flush();}catch{diskFull=true;}
 fs.promises.mkdir=mkdir;store.set('setting','persisted');await store.flush();await store.dispose();
 process.stdout.write('RESULT:'+JSON.stringify({missingGrants,missingRoot,rejected,diskFull,value:store.get('setting')}));
})().catch(error=>{console.error(error);process.exitCode=1;});
`);
  expect(result).toEqual({missingGrants:true,missingRoot:true,rejected:true,diskFull:true,value:'persisted'});
  const restart=invoke(`const {PluginRegistry}=require(${JSON.stringify(sdk)});PluginRegistry.configureCapabilities({granted:['storage','storage.json']});PluginRegistry.configureStorage({rootDir:${JSON.stringify(storage)}});process.stdout.write('RESULT:'+JSON.stringify({value:PluginRegistry.useStore('json').get('setting')}));`);
  expect(restart).toEqual({value:'persisted'});
 }finally{fs.rmSync(root,{recursive:true,force:true});}
});
