import {hostSdkRoot, sdkFile, sdkManifest} from './sdkProvenance';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import {getHostPluginNodeModulesPath} from '../plugins/runtime/pluginRuntimeBundle';
import {registrationDecoratorContract} from './registrationDecoratorContract';

export function readRegistrationDecoratorContract(requireSdk, runtimeExports, packageRoot) {
    let declaration = '';
    try {
        const root = packageRoot ?? fs.realpathSync(path.dirname(requireSdk.resolve('@anikitenko/fdo-sdk/package.json')));
        const manifest = sdkManifest(root);
        const typesRoot = path.dirname(path.resolve(root,manifest.types || 'dist/@types/index.d.ts'));
        const file = sdkFile(root, path.join(typesRoot,'decorators','Registration.d.ts'));
        // Keep prompt evidence bounded even if an SDK declaration is malformed.
        if (file && fs.statSync(file).size <= 32768) declaration = fs.readFileSync(file,'utf8');
    } catch { /* Existing SDKs legitimately have no Registration.d.ts. */ }
    return registrationDecoratorContract({runtimeExports,declaration});
}

export function installedRegistrationDecorators() {
    try {
        const modules = getHostPluginNodeModulesPath();
        const requireSdk = Module.createRequire(path.join(modules,'fdo-registration-contract.cjs'));
        const root = hostSdkRoot(modules, requireSdk);
        return readRegistrationDecoratorContract(requireSdk,Object.getOwnPropertyNames(requireSdk('@anikitenko/fdo-sdk')), root);
    } catch {return registrationDecoratorContract();}
}
