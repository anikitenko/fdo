import { FDO_SDK, type PluginCapability } from '@anikitenko/fdo-sdk';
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
        // Core owns this UI_MESSAGE capability. The SDK 1.14 union predates it.
        return [
            'system.ai',
            'system.ai.assistants.list',
            'system.ai.request',
            'system.ai.desktop' as PluginCapability,
        ];
    }
    init(): void {}
    render() {
        return renderStudio();
    }
    renderOnLoad() {
        return desktopActions();
    }
}
new DesktopStudio();
