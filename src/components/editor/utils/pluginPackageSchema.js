import {HOST_PLUGIN_FEATURE_FLAGS} from '../../../utils/sdk/pluginHostContract';

const schemaUri = 'fdo://schemas/plugin-package';

const featureDescriptions = {
    aiDesktopSessions: 'Supports host-managed AI desktop sessions.',
    diagnosticsHandler: 'Supports the plugin diagnostics handler.',
    pluginDoctorReport: 'Supports structured Plugin Doctor reports.',
    declaredCapabilityPreflight: 'Checks declared plugin capabilities before execution.',
    privilegedActionTransportPipeline: 'Routes privileged actions through the host transport and policy checks.',
    renderOnLoadModuleAuthoring: 'Supports the renderOnLoad module authoring contract.',
    renderOnLoadDeclarativeActions: 'Supports declarative actions in renderOnLoad.',
    editorSupportBundle: 'Provides SDK editor support metadata and completions.',
    sharedPluginLogicRequests: 'Supports requests to shared plugin logic.',
    sharedPluginLogicContracts: 'Supports contracts for shared plugin logic.',
};

const features = Object.keys(HOST_PLUGIN_FEATURE_FLAGS)
    .filter(name => HOST_PLUGIN_FEATURE_FLAGS[name] === true)
    .sort();

export function installPluginPackageSchema(defaults) {
    if (!defaults) return;
    const registration = {
        uri: schemaUri,
        fileMatch: ['file:///package.json'],
        schema: {
            type: 'object',
            properties: {
                fdo: {
                    type: 'object',
                    properties: {
                        features: {not: {}, description: 'Move required features to fdo.compatibility.features.'},
                        publishing: {
                            type: 'object',
                            properties: {
                                omitPackageFields: {
                                    type: 'array',
                                    description: 'Additional top-level package.json fields to omit from registry ZIP exports.',
                                    items: {type: 'string', minLength: 1},
                                },
                            },
                        },
                        compatibility: {
                            type: 'object',
                            properties: {
                                fdo: {type: 'string', description: 'Supported FDO application version range.'},
                                sdk: {type: 'string', description: 'Supported runtime SDK version range.'},
                                api: {type: 'string', description: 'Supported host plugin API version range.'},
                                features: {
                                    type: 'array',
                                    description: 'Host features required by this plugin.',
                                    items: {
                                        type: 'string',
                                        enum: features,
                                        enumDescriptions: features.map(name => featureDescriptions[name]),
                                    },
                                },
                            },
                        },
                    },
                },
            },
        },
    };
    const options = defaults.diagnosticsOptions;
    defaults.setDiagnosticsOptions({...options, schemas: [...(options.schemas ?? []), registration]});
    return {
        dispose() {
            const current = defaults.diagnosticsOptions;
            defaults.setDiagnosticsOptions({...current, schemas: current.schemas.filter(schema => schema !== registration)});
        },
    };
}
