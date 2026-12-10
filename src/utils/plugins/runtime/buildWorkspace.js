import {satisfies, validRange} from 'semver';
import {pluginBuildSource} from './pluginBuildArtifact';
import {validatePluginWorkspaceSdkContract} from '../../sdk/pluginWorkspaceSdkContract';
import {pluginCompatibilityBanner} from '../../sdk/pluginCompatibility';
import {pluginCompatibilityHost} from '../../sdk/pluginCompatibilityHost';
import {EsbuildVirtualFsPlugin} from '../../esbuild/plugins/virtual-fs';

export async function buildWorkspace(virtualData, runtimeSdk, esbuild, {hostModules = true} = {}) {
    const manifest = JSON.parse(virtualData['/package.json']);
    const host = pluginCompatibilityHost();
    for (const dependencies of [manifest.dependencies, manifest.peerDependencies, manifest.devDependencies]) {
        const requested = dependencies?.['@anikitenko/fdo-sdk'];
        if (requested !== undefined && (!validRange(requested) || !satisfies(host.sdk, requested))) {
            throw Object.assign(new Error(`Plugin requires SDK ${requested}. This host provides ${host.sdk}.`), {code: 'UNSUPPORTED_SDK'});
        }
    }
    const sdkContractErrors = validatePluginWorkspaceSdkContract(virtualData, {
        createActionSource: runtimeSdk.createRenderOnLoadActionsSource,
        runtimeExports: [
            ...Object.getOwnPropertyNames(Object(runtimeSdk)),
            // esbuild's CommonJS interop exposes the module itself as a default
            // import when the SDK is authored as CommonJS.
            "default",
        ],
    });
    if (sdkContractErrors.length > 0) {
        throw new Error(`Plugin SDK contract validation failed:\n${sdkContractErrors.join("\n")}`);
    }

    const pluginEntrypoint = pluginBuildSource(virtualData) || 'index.ts';

    return await esbuild.build({
        entryPoints: [`/${pluginEntrypoint}`],
        bundle: true,
        format: "cjs",
        platform: "node",
        write: false,
        logLevel: "silent",
        external: ["@anikitenko/fdo-sdk"],
        banner: {js: pluginCompatibilityBanner(manifest.fdo?.compatibility, host)},
        plugins: [
            EsbuildVirtualFsPlugin(virtualData, {hostModules})
        ],
        tsconfigRaw: {
            compilerOptions: {
                target: "ES2022",
                module: "CommonJS",
                experimentalDecorators: true,
                emitDecoratorMetadata: true,
                useDefineForClassFields: false,
                strict: true
            }
        }
    });
}
