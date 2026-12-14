import {
    AIOperationError,
    FDO_SDK,
    PluginRegistry,
    listAIDesktopChoices,
    openAIDesktopSession,
    type AIDesktopSession,
    type PluginCapability,
} from '@anikitenko/fdo-sdk';
import { renderStudio } from './render';
import { desktopActions } from './view';

class DesktopStudio extends FDO_SDK {
    get metadata() {
        return {
            name: 'Desktop Studio',
            version: '1.0.0',
            icon: 'desktop',
            author: 'AleXvWaN',
            description: 'Keep separate assistant conversations for your desktop apps.',
        };
    }
    declareCapabilities(): PluginCapability[] {
        return ['system.ai', 'system.ai.assistants.list', 'system.ai.request', 'system.ai.desktop'];
    }
    init(): void {
        const sessions = new Map<string, AIDesktopSession>();
        let disposed = false;
        this.onDispose(async () => {
            disposed = true;
            await Promise.allSettled(Array.from(sessions.values(), (session) => session.close()));
            sessions.clear();
        });
        PluginRegistry.registerHandler('desktop.session', async (input: unknown) => {
            const failed = (code: string) => ({ phase: 'failed', code });
            if (disposed || !input || typeof input !== 'object') return failed('INVALID_REQUEST');
            const { action, id, assistantId, serverId, target, prompt, vision } = input as Record<string, unknown>;
            try {
                if (action === 'list') return { choices: await listAIDesktopChoices() };
                if (action === 'open') {
                    if (
                        typeof target !== 'string' ||
                        typeof assistantId !== 'string' ||
                        typeof serverId !== 'string'
                    )
                        return failed('INVALID_REQUEST');
                    const session = await openAIDesktopSession({ assistantId, serverId, target });
                    if (disposed) {
                        await session.close();
                        return failed('SESSION_CLOSED');
                    }
                    sessions.set(session.desktopSessionId, session);
                    return { id: session.desktopSessionId };
                }
                const session = typeof id === 'string' && sessions.get(id);
                if (!session) return failed('SESSION_CLOSED');
                if (action === 'status') return await session.status();
                if (action === 'send' && typeof prompt === 'string' && typeof vision === 'boolean')
                    return await session.send(prompt, vision);
                if (action === 'cancel') {
                    await session.cancel();
                    return { phase: 'cancelling' };
                }
                if (action === 'close') {
                    await session.close();
                    sessions.delete(session.desktopSessionId);
                    return { phase: 'closed' };
                }
                return failed('INVALID_REQUEST');
            } catch (error) {
                return failed(error instanceof AIOperationError ? error.code : 'HOST_UNAVAILABLE');
            }
        });
    }
    render() {
        return renderStudio();
    }
    renderOnLoad() {
        return desktopActions();
    }
}
new DesktopStudio();
