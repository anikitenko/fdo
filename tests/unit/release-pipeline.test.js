/** @jest-environment node */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const yaml = require('js-yaml');
const {parseVersion, compareVersions, validateRelease, assetNames, platforms, sha256} = require('../../scripts/release/common.cjs');
const {releaseConfig, signingChildEnv} = require('../../scripts/release/build.cjs');
const {stage, assemble} = require('../../scripts/release/artifacts.cjs');
const {githubApi, publish, previousRelease, notes} = require('../../scripts/release/publish.cjs');
let root;
const commit = 'a'.repeat(40);
beforeEach(() => {root = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-release-'));});
afterEach(() => fs.rmSync(root, {recursive: true, force: true}));
test('validates tag, package and lock versions and classifies prereleases', () => {
    expect(validateRelease({ref:'refs/tags/v1.2.3-rc.1',version:'1.2.3-rc.1',lockVersion:'1.2.3-rc.1',lockRootVersion:'1.2.3-rc.1'})).toMatchObject({publish:true,prerelease:true});
    expect(validateRelease({ref:'refs/heads/main',version:'1.0.0',lockVersion:'1.0.0',lockRootVersion:'1.0.0'}).publish).toBe(false);
    for (const version of ['01.0.0','1.0','1.0.0-01','1.0.0;bad']) expect(()=>parseVersion(version)).toThrow();
    expect(()=>validateRelease({ref:'refs/tags/v2.0.0',version:'1.0.0',lockVersion:'1.0.0',lockRootVersion:'1.0.0'})).toThrow('Tag must');
    expect(()=>validateRelease({ref:'refs/heads/main',version:'1.0.0',lockVersion:'0.9.0',lockRootVersion:'1.0.0'})).toThrow('versions');
    expect(compareVersions('1.0.0-rc.10','1.0.0-rc.2')).toBe(1);expect(compareVersions('1.0.0','1.0.0-rc.2')).toBe(1);
});
test('published macOS builds require credentials; Windows stays unsigned and branch rehearsals cannot sign or publish', () => {
    const metadata = require('../../package.json');
    expect(()=>releaseConfig({...metadata,version:'1.0.0'},{platform:'mac',arch:'x64',publish:true,env:{}})).toThrow('require');
    expect(releaseConfig({...metadata,version:'1.0.0'},{platform:'win',arch:'x64',publish:true,env:{}}).signed).toBe(false);
    const mac = releaseConfig({...metadata,version:'1.0.0'},{platform:'mac',arch:'arm64',publish:true,env:{MAC_CSC_LINK:'certificate',APPLE_ID:'id',APPLE_APP_SPECIFIC_PASSWORD:'password',APPLE_TEAM_ID:'team'}});
    expect(mac).toMatchObject({signed:true,notarized:true,config:{forceCodeSigning:true,publish:metadata.build.publish}});
    expect(()=>releaseConfig({...metadata,version:'1.0.0-rc.1'},{platform:'mac',arch:'arm64',publish:true,env:{}})).toThrow('require');
    const rehearsal = releaseConfig(metadata,{platform:'win',arch:'x64',publish:false,env:{WIN_CSC_LINK:'present'}});
    expect(rehearsal.signed).toBe(false);expect(rehearsal.config.publish).toEqual({provider:'github',owner:'anikitenko',repo:'fdo'});
    expect(rehearsal.config.nsis.artifactName).not.toBe(rehearsal.config.portable.artifactName);
    expect(metadata.desktopName).toBe(metadata.build.appId);
    expect(metadata.build.executableName).toMatch(/^[\p{L}\p{N}._\- ]+$/u);
    expect(metadata.build.linux).toMatchObject({executableName:'fdo',syncDesktopName:true});
    const linux = releaseConfig(metadata,{platform:'linux',arch:'x64',publish:true,env:{}}).config.linux;
    expect(linux).toMatchObject({executableName:'fdo',syncDesktopName:true,artifactName:'fdo-${version}-linux-x64.${ext}'});
    expect(linux.artifactName).not.toContain('${arch}');
    expect(releaseConfig(metadata,{platform:'linux',arch:'arm64',publish:true,env:{}}).config.linux.artifactName).toBe('fdo-${version}-linux-arm64.${ext}');
});
test('signed mac builds allow electron-builder identity discovery', () => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'fdo-signing-env-'));
    try {
        const env = {MAC_CSC_LINK: 'certificate', MAC_CSC_KEY_PASSWORD: 'secret', APPLE_API_KEY_BASE64: Buffer.from('key').toString('base64'), APPLE_API_KEY_ID: 'id', APPLE_API_KEY_ISSUER: 'issuer', CSC_IDENTITY_AUTO_DISCOVERY: 'false'};
        const signed = signingChildEnv({platform: 'mac', signed: true, env, temp});
        expect(signed.CSC_LINK).toBe('certificate');
        expect(signed.CSC_KEY_PASSWORD).toBe('secret');
        expect(signed.APPLE_API_KEY).toBe(path.join(temp, 'AuthKey.p8'));
        expect(signed.CSC_IDENTITY_AUTO_DISCOVERY).toBeUndefined();
        expect(signingChildEnv({platform: 'mac', signed: true, env: {...env, MAC_CSC_NAME: 'Developer ID Application: FDO (TEAMID)'}, temp}).CSC_NAME).toBe('Developer ID Application: FDO (TEAMID)');
        expect(signingChildEnv({platform: 'mac', signed: false, env, temp}).CSC_IDENTITY_AUTO_DISCOVERY).toBe('false');
        expect(signingChildEnv({platform: 'win', signed: true, env, temp}).CSC_IDENTITY_AUTO_DISCOVERY).toBe('false');
    } finally {fs.rmSync(temp, {recursive: true, force: true});}
});
async function fixture(version = '1.0.0-rc.1', signed = false, stale = false) {
    const download = path.join(root,'download');fs.mkdirSync(download);
    for (const platform of Object.keys(platforms)) {
        const source = path.join(root,platform), destination = path.join(download,platform);fs.mkdirSync(source,{recursive:true});
        for (const file of assetNames(version,platform)) fs.writeFileSync(path.join(source,file),`${platform} binary ${file}`);
        const legalDirectory=await require('../helpers/legalReleaseFixture.cjs')({root,source,platform,version,commit});
        if(stale && platform==='linux-x64'){
            const file=path.join(legalDirectory,'review.json'),review=JSON.parse(fs.readFileSync(file,'utf8'));review.items[0].inputs[platform]='f'.repeat(64);fs.writeFileSync(file,JSON.stringify(review));
            const indexFile=path.join(legalDirectory,'files.json'),index=JSON.parse(fs.readFileSync(indexFile,'utf8'));index.files.find(f=>f.path==='review.json').sha256=await sha256(file);fs.writeFileSync(indexFile,JSON.stringify(index));
        }
        await require('../helpers/nativeSourceFixture.cjs')({source,version,commit,platform});
        await stage({source,destination,version,commit,platform,signed,notarized:signed && platform.startsWith('mac-'),legalDirectory});
    }
    return download;
}
test('assembles exactly nine unique installers, checksums and a source manifest', async () => {
    const source = await fixture(), destination = path.join(root,'assets');
    const result = await assemble({source,destination,version:'1.0.0-rc.1',commit});
    expect(result.builds).toHaveLength(4);expect(fs.readdirSync(destination)).toHaveLength(31);
    for (const line of fs.readFileSync(path.join(destination,'SHA256SUMS'),'utf8').trim().split('\n')) {
        const [digest,name] = line.split('  ');expect(await sha256(path.join(destination,name))).toBe(digest);
    }
});
test('release assembly requires complete cleared legal sidecars and detects tampering', async () => {
    const source=await fixture('1.0.0-rc.1',true),version='1.0.0-rc.1';
    const file=path.join(source,'mac-arm64','mac-arm64.json'),original=fs.readFileSync(file,'utf8'),manifest=JSON.parse(original);
    manifest.evidence=[];fs.writeFileSync(file,JSON.stringify(manifest));
    await expect(assemble({source,destination:path.join(root,'missing-evidence'),version,commit,requireEvidence:true})).rejects.toThrow('legal release evidence');
    fs.writeFileSync(file,original);
    await assemble({source,destination:path.join(root,'with-evidence'),version,commit,requireEvidence:true,publishing:true});
    expect(fs.readdirSync(path.join(root,'with-evidence'))).toHaveLength(31);
    const {evidenceNames}=require('../../scripts/release/legal-evidence.cjs');
    const provenancePath=path.join(source,'mac-arm64',evidenceNames(version,'mac-arm64')[2]);
    const provenance=JSON.parse(fs.readFileSync(provenancePath,'utf8'));provenance.legalReleaseReady=false;
    fs.writeFileSync(provenancePath,JSON.stringify(provenance));
    const updated=JSON.parse(original),record=updated.files.find(f=>f.name===path.basename(provenancePath));record.size=fs.statSync(provenancePath).size;record.sha256=await sha256(provenancePath);fs.writeFileSync(file,JSON.stringify(updated));
    await expect(assemble({source,destination:path.join(root,'pending'),version,commit,publishing:true})).rejects.toThrow('licensing clearance');
    fs.appendFileSync(path.join(source,'linux-x64',evidenceNames(version,'linux-x64')[0]),'tamper');
    await expect(assemble({source,destination:path.join(root,'tampered-evidence'),version,commit,requireEvidence:true})).rejects.toThrow('checksum mismatch');
});
test('release assembly requires and verifies the native source archive',async()=>{
    const source=await fixture('1.0.0-rc.1',true),version='1.0.0-rc.1';
    const {nativeSourceNames}=require('../../scripts/release/native-source.cjs');
    const file=path.join(source,'win-x64','win-x64.json'),original=fs.readFileSync(file,'utf8'),manifest=JSON.parse(original);
    manifest.nativeSource=[];fs.writeFileSync(file,JSON.stringify(manifest));
    await expect(assemble({source,destination:path.join(root,'no-native'),version,commit,requireEvidence:true})).rejects.toThrow('native source');
    fs.writeFileSync(file,original);
    const sidecar=path.join(source,'win-x64',nativeSourceNames(version,'win-x64')[1]),record=JSON.parse(fs.readFileSync(sidecar,'utf8'));
    record.components.pop();fs.writeFileSync(sidecar,JSON.stringify(record));
    const updated=JSON.parse(original),entry=updated.files.find(f=>f.name===path.basename(sidecar));entry.size=fs.statSync(sidecar).size;entry.sha256=await sha256(sidecar);fs.writeFileSync(file,JSON.stringify(updated));
    await expect(assemble({source,destination:path.join(root,'bad-native'),version,commit,requireEvidence:true})).rejects.toThrow('native source');
});
test('staging reports the files electron-builder actually wrote when an inventory name is missing', async () => {
    const source = path.join(root,'linux');fs.mkdirSync(source);
    fs.writeFileSync(path.join(source,'fdo-1.0.0-rc.1-linux-x86_64.AppImage'),'image');
    await expect(stage({source,destination:path.join(root,'out'),version:'1.0.0-rc.1',commit,platform:'linux-x64'})).rejects.toThrow(/linux-x64\.AppImage.*x86_64\.AppImage/);
});
test('rejects missing platforms, tampered bytes, duplicate assets and unsigned stable releases', async () => {
    const source = await fixture();
    const asset = path.join(source,'mac-arm64',assetNames('1.0.0-rc.1','mac-arm64')[0]);fs.appendFileSync(asset,'tampered');
    await expect(assemble({source,destination:path.join(root,'out'),version:'1.0.0-rc.1',commit})).rejects.toThrow('checksum');
    fs.copyFileSync(asset,path.join(source,path.basename(asset)));
    await expect(assemble({source,destination:path.join(root,'out'),version:'1.0.0-rc.1',commit})).rejects.toThrow('Duplicate');
    fs.rmSync(source,{recursive:true});const stable = await fixture('1.0.0');
    await expect(assemble({source:stable,destination:path.join(root,'stable'),version:'1.0.0',commit,publishing:true})).rejects.toThrow('signed and notarized');
    fs.unlinkSync(path.join(stable,'mac-x64','mac-x64.json'));
    await expect(assemble({source:stable,destination:path.join(root,'missing'),version:'1.0.0',commit})).rejects.toThrow('Missing build manifest');
});
test('release history excludes drafts, non-ancestors and prereleases for stable comparisons', () => {
    const releases = [{tag_name:'v1.0.0',draft:false,prerelease:false},{tag_name:'v1.1.0-rc.1',draft:false,prerelease:true},{tag_name:'v1.0.6',draft:false,prerelease:false},{tag_name:'v1.0.9',draft:true}];
    const ancestor = tag => tag !== 'v1.0.6';
    expect(previousRelease(releases,'1.1.0',ancestor)).toBe('v1.0.0');
    expect(previousRelease(releases,'1.1.0-rc.2',ancestor)).toBe('v1.1.0-rc.1');
    const body = notes({generated:'## Changes\nPR #1',history:[{sha:commit,subject:'fix: <unsafe> [text]'}],repository:'owner/repo',tag:'v1.0.0-rc.1',manifest:{commit,builds:[{platform:'mac-x64',signed:false}]}});
    expect(body).toContain('Windows installers are published unsigned');expect(body).toContain('Commit history');expect(body).toContain('PR #1');expect(body).toContain('\\<unsafe\\>');
});
function fakeApi({failUpload = false, published = false} = {}) {
    const state = {published, assets:[], calls:[], draft:null};
    const api = jest.fn(async(method,endpoint,body,binary)=>{
        state.calls.push({method,endpoint,body,binary});
        if(endpoint.includes('/git/ref/tags/'))return {object:{type:'commit',sha:commit}};
        if(method==='GET' && endpoint.includes('/releases?'))return state.draft?[state.draft]:published?[{tag_name:'v1.0.0-rc.1',draft:false}]:[];
        if(endpoint.endsWith('/generate-notes'))return {body:'Automatic PR notes'};
        if(method==='POST' && endpoint.endsWith('/releases')){state.draft={id:1,upload_url:'https://uploads.github.com/repos/owner/repo/releases/1/assets{?name,label}',...body};return state.draft;}
        if(method==='GET' && endpoint.includes('/assets?'))return state.assets;
        if(binary){for await(const chunk of body)void chunk;if(failUpload)throw new Error('upload failed');const name=new URL(endpoint).searchParams.get('name');const asset={id:state.assets.length+1,name,size:fs.statSync(path.join(root,'assets',name)).size,state:'uploaded'};state.assets.push(asset);return asset;}
        if(method==='DELETE'){state.assets=state.assets.filter(asset=>!endpoint.endsWith('/'+asset.id));return null;}
        if(method==='PATCH'){if(body.draft===false)state.published=true;Object.assign(state.draft,body);return state.draft;}
        throw new Error(`Unexpected API call: ${method} ${endpoint}`);
    });
    const uploadFile = async (file, release) => {
        const url = new URL(release.upload_url.split('{')[0]);
        url.searchParams.set('name', path.basename(file));
        const stream = fs.createReadStream(file);
        try {return await api('POST', url.href, stream, true);} finally {stream.destroy();}
    };
    return {state, api, uploadFile};
}
test('publishes only after every asset uploads; failed uploads leave an unpublished draft', async () => {
    const source=await fixture(),directory=path.join(root,'assets');await assemble({source,destination:directory,version:'1.0.0-rc.1',commit});
    const broken=fakeApi({failUpload:true});
    await expect(publish({repository:'owner/repo',version:'1.0.0-rc.1',commit,directory,api:broken.api,uploadFile:broken.uploadFile,isAncestor:()=>true,history:()=>[]})).rejects.toThrow('upload failed');
    expect(broken.state.draft.draft).toBe(true);expect(broken.state.published).toBe(false);
    const good=fakeApi();await publish({repository:'owner/repo',version:'1.0.0-rc.1',commit,directory,api:good.api,uploadFile:good.uploadFile,isAncestor:()=>true,history:()=>[]});
    expect(good.state.assets).toHaveLength(31);expect(good.state.calls.at(-1).body).toEqual({draft:false,prerelease:true,make_latest:'false'});
    const immutable=fakeApi({published:true});await expect(publish({repository:'owner/repo',version:'1.0.0-rc.1',commit,directory,api:immutable.api,isAncestor:()=>true,history:()=>[]})).rejects.toThrow('already published');
    expect(immutable.state.calls.every(call=>call.method==='GET')).toBe(true);
});
test('App UI runs on main pushes and PR synchronization without separate feature pushes', () => {
    const workflow=yaml.load(fs.readFileSync('.github/workflows/editor_ui_tests.yml','utf8'));
    const ignored=['website/**','scripts/website/**','.github/workflows/website.yml','examples/workshop/**'];
    expect(workflow.on.push).toEqual({branches:['main'],'paths-ignore':ignored});
    // Without a types filter, pull_request includes synchronize by default.
    expect(workflow.on.pull_request).toEqual({'paths-ignore':ignored});
    for (const trigger of ['merge_group','workflow_dispatch','workflow_call','schedule'])
        expect(workflow.on).toHaveProperty(trigger);
    expect(workflow.jobs.required.name).toBe('App UI Required');
});
test('workflow contracts gate publication and freeze action versions', () => {
    const workflow=yaml.load(fs.readFileSync('.github/workflows/release_matrix.yml','utf8'));
    expect(workflow.permissions).toEqual({contents:'read'});
    expect(workflow.jobs.validate.steps.some(step=>step.run==='node scripts/legal/inventory.cjs --review --strict')).toBe(true);
    expect(workflow.jobs.validate.steps.some(step => step.run === 'node scripts/release/check-sdk.cjs')).toBe(true);
    expect(workflow.jobs.build.needs).toEqual(['validate','quality']);expect(workflow.jobs.quality.uses).toContain('editor_ui_tests.yml');
    expect(workflow.jobs.publish.needs).toEqual(['validate','assemble']);
    expect(workflow.jobs.assemble.steps.find(step=>step.uses?.startsWith('actions/download-artifact')).with.pattern).toBe('release-build-*');
    for(const job of Object.values(workflow.jobs))for(const step of job.steps||[])if(step.uses)expect(step.uses).toMatch(/@[a-f0-9]{40}$/);
    expect(workflow.jobs.build.steps.filter(step=>step.env?.MAC_CSC_LINK)).toHaveLength(2);
    const tcpIndex=workflow.jobs.build.steps.findIndex(step=>step.name==='Use TCP for Apple ticket delivery on Intel macOS');
    const signingIndex=workflow.jobs.build.steps.findIndex(step=>step.run==='node scripts/release/build.cjs');
    expect(tcpIndex).toBeGreaterThan(-1);expect(tcpIndex).toBeLessThan(signingIndex);
    const tcp=workflow.jobs.build.steps[tcpIndex];
    expect(tcp.if).toBe("matrix.platform == 'mac' && matrix.arch == 'x64' && needs.validate.outputs.publish == 'true'");
    expect(tcp.run).toContain('block return out quick proto udp from any to any port 443');
    expect(tcp.run).toContain('sudo pfctl -E');
});

test('resumes a matching draft, skips byte-identical uploaded assets and refuses foreign drafts', async () => {
    const source=await fixture(),directory=path.join(root,'assets');await assemble({source,destination:directory,version:'1.0.0-rc.1',commit});
    const good=fakeApi();good.state.draft={id:1,tag_name:'v1.0.0-rc.1',target_commitish:commit,body:`<!-- fdo-release:${commit} -->`,draft:true,upload_url:'https://uploads.github.com/repos/owner/repo/releases/1/assets{?name,label}'};
    const name='SHA256SUMS',file=path.join(directory,name);
    good.state.assets=[{id:1,name,state:'uploaded',size:fs.statSync(file).size,digest:`sha256:${await sha256(file)}`}];
    await publish({repository:'owner/repo',version:'1.0.0-rc.1',commit,directory,api:good.api,uploadFile:good.uploadFile,isAncestor:()=>true,history:()=>[]});
    expect(good.state.calls.filter(call=>call.binary)).toHaveLength(30);expect(good.state.calls.some(call=>call.method==='DELETE')).toBe(false);
    const foreign=fakeApi();foreign.state.draft={id:1,tag_name:'v1.0.0-rc.1',target_commitish:'other',draft:true};
    await expect(publish({repository:'owner/repo',version:'1.0.0-rc.1',commit,directory,api:foreign.api,isAncestor:()=>true,history:()=>[]})).rejects.toThrow('different release source');
    expect(foreign.state.calls.every(call=>call.method==='GET')).toBe(true);
});
test('tag movement after upload leaves the release as a draft', async () => {
    const source=await fixture(),directory=path.join(root,'assets');await assemble({source,destination:directory,version:'1.0.0-rc.1',commit});
    const fake=fakeApi();let lookups=0;
    const api=async(...args)=>args[1].includes('/git/ref/tags/')?{object:{type:'commit',sha:++lookups===1?commit:'b'.repeat(40)}}:fake.api(...args);
    await expect(publish({repository:'owner/repo',version:'1.0.0-rc.1',commit,directory,api,uploadFile:fake.uploadFile,isAncestor:()=>true,history:()=>[]})).rejects.toThrow('tag moved');
    expect(fake.state.assets).toHaveLength(31);expect(fake.state.published).toBe(false);
});
test('merges electron-builder macOS update metadata and keeps blockmaps', async () => {
    const source = await fixture(), destination = path.join(root, 'metadata');
    const zip = 'fdo-1.0.0-rc.1-mac-arm64.zip';
    fs.writeFileSync(path.join(source, 'mac-arm64', 'latest-mac-arm64.yml'), yaml.dump({version: '1.0.0-rc.1', files: [{url: zip, sha512: 'arm', size: 3}]}));
    fs.writeFileSync(path.join(source, 'mac-arm64', `${zip}.blockmap`), 'arm-map');
    fs.writeFileSync(path.join(source, 'mac-x64', 'latest-mac-x64.yml'), yaml.dump({version: '1.0.0-rc.1', files: [{url: 'fdo-1.0.0-rc.1-mac-x64.zip', sha512: 'intel', size: 4}]}));
    await assemble({source, destination, version: '1.0.0-rc.1', commit});
    const info = yaml.load(fs.readFileSync(path.join(destination, 'latest-mac.yml'), 'utf8'));
    expect(info.files.map(file => file.url)).toEqual([zip, 'fdo-1.0.0-rc.1-mac-x64.zip']);
    expect(fs.readFileSync(path.join(destination, 'SHA256SUMS'), 'utf8')).toContain('latest-mac.yml');
    expect(fs.existsSync(path.join(destination, `${zip}.blockmap`))).toBe(true);
});
test('uploads a verified release through electron-builder', async () => {
    const source = await fixture(), directory = path.join(root, 'builder');
    await assemble({source, destination: directory, version: '1.0.0-rc.1', commit});
    const fake = fakeApi();
    const publishArtifacts = jest.fn(async tasks => {
        for (const task of tasks) fake.state.assets.push({id: fake.state.assets.length + 1, name: path.basename(task.file), size: fs.statSync(task.file).size, state: 'uploaded'});
        return tasks;
    });
    await publish({repository: 'owner/repo', version: '1.0.0-rc.1', commit, directory, api: fake.api, isAncestor: () => true, history: () => [], publishArtifacts});
    expect(publishArtifacts).toHaveBeenCalledWith(expect.any(Array), '1.0.0-rc.1', null, {provider: 'github', owner: 'owner', repo: 'repo', releaseType: 'draft'}, {publish: 'always'});
    expect(publishArtifacts.mock.calls[0][0]).toHaveLength(31);
    expect(fake.state.published).toBe(true);
    expect(fake.state.calls.some(call => call.binary)).toBe(false);
});
test('tampered assembled files and stable version regressions never publish', async () => {
    const source=await fixture('1.0.0',true),directory=path.join(root,'assets');await assemble({source,destination:directory,version:'1.0.0',commit,stable:true});
    const api=jest.fn(async(method,endpoint)=>endpoint.includes('/git/ref/tags/')?{object:{type:'commit',sha:commit}}:[{tag_name:'v2.0.0',draft:false,prerelease:false}]);
    await expect(publish({repository:'owner/repo',version:'1.0.0',commit,directory,api,isAncestor:()=>true,history:()=>[]})).rejects.toThrow('increase');
    expect(api.mock.calls.every(([method])=>method==='GET')).toBe(true);
    fs.appendFileSync(path.join(directory,assetNames('1.0.0','linux-x64')[0]),'tamper');api.mockClear();
    await expect(publish({repository:'owner/repo',version:'1.0.0',commit,directory,api,isAncestor:()=>true,history:()=>[]})).rejects.toThrow('checksum mismatch');
    expect(api).not.toHaveBeenCalled();
});
test('GitHub API requests cannot send the release token to an unrelated host', async () => {
    const fetcher=jest.fn();
    await expect(githubApi('secret',fetcher)('POST','https://example.com/upload',{})).rejects.toThrow('Untrusted');
    expect(fetcher).not.toHaveBeenCalled();
});

test('tag preflight accepts default-branch commits and rejects an unrelated tagged history', () => {
    const {execFileSync}=require('node:child_process');const {main}=require('../../scripts/release/validate.cjs');
    const hooks=path.join(root,'empty-hooks');fs.mkdirSync(hooks);
    const git=args=>execFileSync('git',['-c','commit.gpgSign=false','-c','tag.gpgSign=false','-c',`core.hooksPath=${hooks}`,...args],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe'],env:{...process.env,GIT_AUTHOR_NAME:'Test',GIT_AUTHOR_EMAIL:'test@example.invalid',GIT_COMMITTER_NAME:'Test',GIT_COMMITTER_EMAIL:'test@example.invalid'}}).trim();
    git(['init','--initial-branch=main']);
    fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({version:'1.0.0'}));
    fs.writeFileSync(path.join(root,'package-lock.json'),JSON.stringify({version:'1.0.0',packages:{'':{version:'1.0.0'}}}));
    git(['add','package.json','package-lock.json']);git(['commit','-m','release']);git(['tag','v1.0.0']);
    git(['update-ref','refs/remotes/origin/main','HEAD']);
    expect(main({GITHUB_REF:'refs/tags/v1.0.0',DEFAULT_BRANCH:'main'},root).publish).toBe(true);
    git(['checkout','--orphan','outside']);git(['add','package.json','package-lock.json']);git(['commit','-m','unrelated']);git(['tag','-f','v1.0.0']);
    expect(()=>main({GITHUB_REF:'refs/tags/v1.0.0',DEFAULT_BRANCH:'main'},root)).toThrow();
});

test('direct publisher refuses missing legal evidence before any remote action',async()=>{
    const source=await fixture(),directory=path.join(root,'assets');await assemble({source,destination:directory,version:'1.0.0-rc.1',commit});
    const manifestPath=path.join(directory,'release-manifest.json'),manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
    manifest.builds[0].evidence=[];fs.writeFileSync(manifestPath,JSON.stringify(manifest));
    const sums=fs.readdirSync(directory).filter(name=>name!=='SHA256SUMS');
    fs.writeFileSync(path.join(directory,'SHA256SUMS'),(await Promise.all(sums.map(async name=>`${await sha256(path.join(directory,name))}  ${name}`))).join('\n')+'\n');
    const api=jest.fn();await expect(publish({repository:'owner/repo',version:'1.0.0-rc.1',commit,directory,api})).rejects.toThrow('publication evidence');expect(api).not.toHaveBeenCalled();
});

test('direct publisher reads archived approvals and refuses stale bindings even when all checksums match',async()=>{
    const source=await fixture('1.0.0-rc.1',false,true),directory=path.join(root,'assets');
    await assemble({source,destination:directory,version:'1.0.0-rc.1',commit});
    const api=jest.fn();await expect(publish({repository:'owner/repo',version:'1.0.0-rc.1',commit,directory,api})).rejects.toThrow('Archived licensing clearance');expect(api).not.toHaveBeenCalled();
});
test('staging rejects installers changed after packaged tests',async()=>{
    await fixture('1.0.0',true);
    const source=path.join(root,'mac-arm64');fs.appendFileSync(path.join(source,assetNames('1.0.0','mac-arm64')[0]),'changed');
    await expect(stage({source,destination:path.join(root,'restaged'),version:'1.0.0',commit,platform:'mac-arm64',publishing:true,legalDirectory:path.join(root,'legal-mac-arm64')})).rejects.toThrow('Installer changed after packaged tests');
});
