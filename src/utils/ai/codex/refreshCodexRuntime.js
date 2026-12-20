import {codexImages} from './codexContext';

export async function refreshCodexRuntime(assistant, resolveInvocation) {
    if (assistant.provider !== "codex-cli") return assistant;
    try {
        const invocation = await resolveInvocation({
            configuredPath: assistant.executablePath,
        });
        return {...assistant, executablePath: invocation.entrypoint || assistant.executablePath, codexRuntime: {
            source: invocation.source,
            supportsImage: await codexImages(invocation, assistant.model),
            version: invocation.version || "",
            bundled: !!invocation.bundled,
        }};
    } catch (error) {
        // Do not present a cached version as a successfully detected runtime.
        return {...assistant, codexRuntime: {source: "unavailable", version: "", bundled: false, message: error.message}};
    }
}
