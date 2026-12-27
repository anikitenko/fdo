/** @jest-environment node */
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync,spawnSync}=require('node:child_process');
const {generate,checkAssets,checkReview,sha256}=require('../../scripts/legal/inventory.cjs');
const {packageForResource}=require('../../scripts/legal/webpack-inventory.cjs');
const {verifyLegalDirectory,createLegalEvidence,evidenceNames}=require('../../scripts/release/legal-evidence.cjs');
const {stage,stageOptionsFromEnvironment}=require('../../scripts/release/artifacts.cjs');
const {assetNames}=require('../../scripts/release/common.cjs');
let root;
const write=(name,value)=>{const file=path.join(root,name);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,typeof value==='string'?value:JSON.stringify(value));};
beforeEach(()=>{
    root=fs.mkdtempSync(path.join(os.tmpdir(),'fdo-legal-'));
    write('package.json',{name:'fixture',version:'1.0.0',license:'MIT'});
    write('package-lock.json',{packages:{'node_modules/fixture':{version:'1.0.0',dev:true}}});
    write('LICENSE','Project MIT notice');
    write('third_party/assets.json',{groups:[{id:'assets',name:'Fixture assets',version:'1',license:'MIT',files:['src/assets/test.txt'],treeSha256:sha256('src/assets/test.txt:'+sha256('asset')+'\n'),licenseFiles:[]}],licenseSha256:{}});
    write('src/assets/test.txt','asset');
    write('third_party/source-evidence.json',[]);write('third_party/recovered-notices.json',[]);
    write('third_party/review.json',{schemaVersion:1,items:[{id:'rights',status:'pending',action:'Obtain rights statement',evidence:[]}]});
    write('node_modules/fixture/package.json',{name:'fixture',version:'1.0.0',license:'MIT'});write('node_modules/fixture/LICENSE','Fixture original notice');
    write('node_modules/electron/package.json',{name:'electron',version:'1.0.0',license:'MIT'});write('node_modules/electron/LICENSE','Electron notice');write('node_modules/electron/dist/LICENSES.chromium.html','Chromium notices');
    const info=packageForResource(path.join(root,'node_modules/fixture/index.js'),root);
    for(const [name,base] of [['main','main'],['preload','main'],['renderer','renderer']])write(`dist/${base}/legal-inputs/${name}.json`,{schemaVersion:1,compiler:name,packages:name==='renderer'?[info]:[]});
    write('dist/main/export-runtime/dependencies.json',{packages:[info]});
    fs.mkdirSync(path.join(root,'dist/main/git-arm64'),{recursive:true});
});
afterEach(()=>fs.rmSync(root,{recursive:true,force:true}));
test.each([['darwin','arm64'],['darwin','x64'],['linux','x64'],['win32','x64']])('afterExtract and release CLI staging retain %s/%s identity without an installed Electron binary',async(platform,arch)=>{
    write('.gitignore','dist/\nnode_modules/\nrelease/\nrelease-staging/\n');
    const git=args=>execFileSync('git',['-c','commit.gpgSign=false','-c',`core.hooksPath=${path.join(root,'empty-hooks')}`,'-c','user.name=Fixture','-c','user.email=fixture@example.invalid',...args],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
    git(['init']);git(['add','.']);git(['commit','-m','Fixture source']);
    const commit=git(['rev-parse','HEAD']);
    fs.unlinkSync(path.join(root,'node_modules/electron/dist/LICENSES.chromium.html'));
    fs.mkdirSync(path.join(root,`dist/main/git-${arch}`),{recursive:true});
    const appOutDir=path.join(root,'release',platform+'-'+arch);
    const relative=platform==='darwin'?'Electron.app/Contents/Resources/LICENSES.chromium.html':'LICENSES.chromium.html';
    const target=path.join(appOutDir,relative);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    const notices=`<html lang="en">Exact ${platform}/${arch} target notices</html>`;
    fs.writeFileSync(target,notices);
    const afterExtract=require('../../scripts/prepare-package-legal.cjs');
    const result=await afterExtract({appOutDir,electronPlatformName:platform,arch,packager:{info:{appDir:root,framework:{distMacOsAppName:'Electron.app'}}}});
    expect(result.inventory.target).toEqual({platform,arch});
    expect(fs.readFileSync(path.join(root,'dist/legal/LICENSES.chromium.html'),'utf8')).toBe(notices);
    const manifest=JSON.parse(fs.readFileSync(path.join(root,'dist/legal/files.json'),'utf8'));
    expect(manifest.files.find(file=>file.path==='LICENSES.chromium.html').sha256).toBe(sha256(notices));
    const releasePlatform=platform==='darwin'?'mac':platform==='win32'?'win':platform;
    const signing={platform:releasePlatform,arch,signed:platform==='darwin',notarized:platform==='darwin',node:'24.22.2',electron:'45.2.1',verification:[]};
    const releaseEnv={RELEASE_PLATFORM:releasePlatform,RELEASE_ARCH:arch,RELEASE_VERSION:'1.0.0',RELEASE_COMMIT:commit,RELEASE_PUBLISH:'false'};
    const options=stageOptionsFromEnvironment(releaseEnv,signing);
    expect(options.platform).toBe(`${releasePlatform}-${arch}`);expect(options.verifyPackaged).toBe(true);
    const source=path.join(root,'release');fs.mkdirSync(source,{recursive:true});
    for(const name of assetNames('1.0.0',options.platform))fs.writeFileSync(path.join(source,name),'synthetic installer');
    let staged;
    if(platform==='darwin') {
        // Synthetic installers cannot pass native codesign/DMG validation.
        staged=await stage({...options,source,destination:path.join(root,'release-staging'),legalDirectory:path.join(root,'dist/legal'),verifyPackaged:false});
    } else {
        // Execute the same CLI command as CI with the extended signing.json.
        write('release/signing.json',signing);
        const execution=spawnSync(process.execPath,[path.resolve('scripts/release/artifacts.cjs'),'stage'],{cwd:root,env:{...process.env,...releaseEnv},encoding:'utf8',timeout:15000});
        expect({status:execution.status,stderr:execution.stderr}).toEqual({status:0,stderr:''});
        staged=JSON.parse(fs.readFileSync(path.join(root,'release-staging',options.platform+'.json'),'utf8'));
    }
    expect(staged.platform).toBe(`${releasePlatform}-${arch}`);expect(staged.evidence).toHaveLength(3);
    const provenance=JSON.parse(fs.readFileSync(path.join(source,staged.evidence.find(name=>name.endsWith('-provenance.json'))),'utf8'));
    expect(provenance).toMatchObject({platform:options.platform,commit,source:{commit,dirty:false},signing});
});
test('afterExtract refuses missing target notices even when another Electron distribution is installed',()=>{
    const afterExtract=require('../../scripts/prepare-package-legal.cjs');
    expect(()=>afterExtract({appDir:root,appOutDir:path.join(root,'missing-target'),electronPlatformName:'linux',arch:'arm64'})).toThrow('Electron/Chromium third-party notices are missing');
});
test('Windows-style Git checkout preserves reviewed asset and license bytes',()=>{
    write('.gitattributes',fs.readFileSync(path.resolve('.gitattributes'),'utf8'));
    const samples={
        'src/assets/line-endings.svg':Buffer.from('<svg>\nunchanged\n</svg>\n'),
        'src/assets/upstream-crlf.js':Buffer.from('// upstream\r\nunchanged\r\n'),
        'website/assets/example.svg':Buffer.from('<svg>\nwebsite\n</svg>\n'),
        'third_party/licenses/NOTICE':Buffer.from('Copyright fixture\nPermission notice\n'),
    };
    for (const [name,bytes] of Object.entries(samples)) {fs.mkdirSync(path.dirname(path.join(root,name)),{recursive:true});fs.writeFileSync(path.join(root,name),bytes);}
    write('ordinary.txt','line one\nline two\n');
    const git=(args,autocrlf='false')=>execFileSync('git',['-c',`core.autocrlf=${autocrlf}`,'-c','core.safecrlf=false',...args],{cwd:root,stdio:['ignore','pipe','pipe']});
    git(['init']);git(['add','.gitattributes','ordinary.txt',...Object.keys(samples)]);
    git(['checkout-index','--all','--prefix=checkout/'],'true');
    for (const [name,bytes] of Object.entries(samples)) expect(fs.readFileSync(path.join(root,'checkout',name))).toEqual(bytes);
    // Confirm the checkout really exercises CRLF conversion for ordinary text.
    expect(fs.readFileSync(path.join(root,'checkout/ordinary.txt'),'utf8')).toBe('line one\r\nline two\r\n');
});
test.each([
    ['plain','pkg:npm/plain@1.2.3'],
    ['@scope/tool','pkg:npm/%40scope/tool@1.2.3'],
    ['@scope/tool@extra@tag','pkg:npm/%40scope/tool%40extra%40tag@1.2.3'],
])('CycloneDX encodes every @ in npm name %s but preserves the version separator',(name,purl)=>{
    const directory='dist/main/node_modules/example';
    write(directory+'/package.json',{name,version:'1.2.3',license:'MIT'});
    write(directory+'/LICENSE','Example notice');
    generate({root,platform:'darwin',arch:'arm64'});
    const bom=JSON.parse(fs.readFileSync(path.join(root,'dist/legal/sbom.cdx.json'),'utf8'));
    expect(bom.components.find(component=>component['bom-ref']===directory)).toMatchObject({name,version:'1.2.3',purl});
});
test('captures bundled dev dependencies, original notices and explicit native coverage limits',()=>{
    const {inventory,status}=generate({root,platform:'darwin',arch:'arm64'});
    expect(inventory.packages.find(p=>p.name==='fixture').inclusions).toEqual(['compiled:export-runtime','compiled:renderer']);
    expect(inventory.productionDependencyGraph).toEqual([]);
    expect(fs.readFileSync(path.join(root,'dist/legal/THIRD_PARTY_NOTICES.txt'),'utf8')).toContain('Fixture original notice');
    expect(status.releaseReady).toBe(false);expect(status.pending).toHaveLength(1);
    expect(inventory.nativeInputs.hashScope).toContain('BEFORE');
    expect(()=>generate({root,platform:'darwin',arch:'arm64',release:true})).toThrow('rights');
});
test('renders native notices for the applicable target and rejects altered license bytes', () => {
    const notice = 'Original supplier notice';
    write('third_party/licenses/native.txt', notice);
    write('third_party/recovered-notices.json', [{
        file: 'native.txt', source: 'upstream', sha256: sha256(notice), nativeComponent: 'Native helper', platform: 'win32'
    }]);
    const rendered = () => fs.readFileSync(path.join(root, 'dist/legal/THIRD_PARTY_NOTICES.txt'), 'utf8');
    generate({root, platform: 'darwin', arch: 'arm64'});
    expect(rendered()).not.toContain(notice);
    generate({root, platform: 'win32', arch: 'arm64'});
    expect(rendered()).toContain('Native helper');
    expect(rendered()).toContain(notice);
    write('third_party/licenses/native.txt', 'modified');
    expect(() => generate({root, platform: 'win32', arch: 'arm64'})).toThrow('Native notice checksum mismatch');
});
test('rejects changed or unregistered assets and notice tampering',()=>{
    write('src/assets/test.txt','changed');expect(checkAssets(root).issues.join()).toContain('Asset contents changed');
    write('src/assets/new.svg','new');expect(checkAssets(root).issues.join()).toContain('Unregistered asset');
    write('third_party/assets.json',{groups:[],licenseSha256:{'LICENSE.txt':sha256('original')}});
    write('third_party/licenses/LICENSE.txt','tampered');expect(checkAssets(root).issues.join()).toContain('License text missing or changed');
});
test('rejects stale module metadata and never attributes outside-root sources',()=>{
    write('node_modules/fixture/package.json',{name:'fixture',version:'2.0.0',license:'MIT'});
    expect(()=>generate({root,platform:'darwin',arch:'arm64'})).toThrow('inventory is stale');
    expect(packageForResource('/tmp/outside/node_modules/fixture/index.js',root)).toBeNull();
});
test('missing original license text is reported and blocks clearance; it does not break review builds',()=>{
    fs.unlinkSync(path.join(root,'node_modules/fixture/LICENSE'));
    const {status}=generate({root,platform:'darwin',arch:'arm64'});
    expect(status.coverageIssues.join()).toContain('fixture@1.0.0');expect(status.releaseReady).toBe(false);
    expect(()=>generate({root,platform:'darwin',arch:'arm64',release:true})).toThrow('No original license');
});
test('clearance cannot be asserted without reviewer, resolution and evidence',()=>{
    write('third_party/review.json',{schemaVersion:1,items:[{id:'rights',status:'cleared',action:'Review',evidence:[]}]});
    expect(()=>checkReview(root)).toThrow('Clearance requires');
});
test('review CLI reports pending items by default and offers an explicit strict check',()=>{
    const script=path.resolve('scripts/legal/inventory.cjs');
    const options={cwd:root,encoding:'utf8',env:{...process.env,GITHUB_ACTIONS:'true'}};
    const report=spawnSync(process.execPath,[script,'--review'],options);
    expect(report.status).toBe(0);expect(report.stderr).toContain('::warning::Unresolved licensing/provenance review items: rights');
    const strict=spawnSync(process.execPath,[script,'--review','--strict'],options);
    expect(strict.status).toBe(1);expect(strict.stderr).toContain('Unresolved licensing/provenance review items: rights');
    write('third_party/review.json',{schemaVersion:1,items:[{id:'rights',status:'cleared',action:'Review',evidence:[]}]});
    expect(spawnSync(process.execPath,[script,'--review'],options).status).toBe(1);
});
test('legal evidence checks source/target, validates every file and refuses dirty publication',async()=>{
    generate({root,platform:'darwin',arch:'arm64'});
    const directory=path.join(root,'dist/legal'),options={version:'1.0.0',commit:null,platform:'mac-arm64'};
    expect(()=>verifyLegalDirectory(directory,{...options,platform:'linux-x64'})).toThrow('source/target');
    expect(()=>verifyLegalDirectory(directory,{...options,publishing:true})).toThrow('clean source provenance');
    const names=await createLegalEvidence({directory,destination:path.join(root,'release'),...options,signing:{signed:false,notarized:false}});
    expect(names).toEqual(evidenceNames('1.0.0','mac-arm64'));
    const provenance=JSON.parse(fs.readFileSync(path.join(root,'release',names[2]),'utf8'));
    expect(provenance.legalArchiveSha256).toBe(sha256(fs.readFileSync(path.join(root,'release',names[0]))));
    fs.appendFileSync(path.join(directory,'THIRD_PARTY_NOTICES.txt'),'tampered');
    expect(()=>verifyLegalDirectory(directory,options)).toThrow('checksum mismatch');
});
test('publishing rejects pending reviews even with clean source and valid hashes',async()=>{
    generate({root,platform:'darwin',arch:'arm64'});
    const directory=path.join(root,'dist/legal'),commit='a'.repeat(40);
    const inventory=JSON.parse(fs.readFileSync(path.join(directory,'inventory.json'),'utf8'));
    inventory.source={commit,dirty:false};write('dist/legal/inventory.json',inventory);
    const status=JSON.parse(fs.readFileSync(path.join(directory,'review-status.json'),'utf8'));
    status.source=inventory.source;write('dist/legal/review-status.json',status);
    const refreshHashes=()=>{
        const manifest=JSON.parse(fs.readFileSync(path.join(directory,'files.json'),'utf8'));
        for (const file of manifest.files) file.sha256=sha256(fs.readFileSync(path.join(directory,file.path)));
        write('dist/legal/files.json',manifest);
    };
    refreshHashes();
    const options={version:'1.0.0',commit,platform:'mac-arm64',publishing:true};
    expect(()=>verifyLegalDirectory(directory,options)).toThrow('licensing clearance');
    await expect(createLegalEvidence({directory,destination:path.join(root,'published'),...options,signing:{signed:true,notarized:true}})).rejects.toThrow('licensing clearance');
    status.issues=['Asset digest mismatch'];write('dist/legal/review-status.json',status);refreshHashes();
    expect(()=>verifyLegalDirectory(directory,options)).toThrow('structural errors');
});

test('clearance expires when source, metadata, assets or native contents change',()=>{
    const {inventory}=generate({root,platform:'darwin',arch:'arm64'});
    const item={id:'rights',status:'cleared',action:'Review',reviewedBy:'Rights holder',reviewedAt:'2026-11-19',resolution:'Reviewed exact inputs',evidence:['record:123'],inputs:{'mac-arm64':inventory.clearance.inputSha256}};
    write('third_party/review.json',{schemaVersion:1,items:[item]});
    expect(generate({root,platform:'darwin',arch:'arm64'}).status.pending).toEqual([]);
    write('dist/main/git-arm64/git','changed native binary');
    expect(generate({root,platform:'darwin',arch:'arm64'}).status.pending[0].reason).toContain('stale');
    fs.unlinkSync(path.join(root,'dist/main/git-arm64/git'));
    expect(generate({root,platform:'darwin',arch:'arm64'}).status.pending).toEqual([]);
    write('docs/changed.md','new material');
    expect(generate({root,platform:'darwin',arch:'arm64'}).status.pending).toHaveLength(1);
});

test('FDO review ledger cannot silently drop required items or duplicate IDs',()=>{
    write('package.json',{name:'fdo',version:'1.0.0',license:'MIT'});
    expect(()=>checkReview(root)).toThrow('Required licensing review item was removed');
    write('package.json',{name:'fixture',version:'1.0.0',license:'MIT'});
    write('third_party/review.json',{schemaVersion:1,items:[{id:'rights',status:'pending',action:'Review'},{id:'rights',status:'pending',action:'Duplicate'}]});
    expect(()=>checkReview(root)).toThrow('duplicate');
});
