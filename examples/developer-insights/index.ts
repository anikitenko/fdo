import {
    FDO_SDK,
    PluginRegistry,
    type PluginCapability,
    requireCapability,
    parseMissingCapabilityError,
} from '@anikitenko/fdo-sdk';
import { issuePage, commentPage } from './github';
import { Render } from './render';
import { insightActions } from './view';

const networkGrants: PluginCapability[] = [
    'system.network',
    'system.network.https',
    'system.network.scope.public-web-secure',
];

class DeveloperInsights extends FDO_SDK {
    get metadata() {
        return {
            name: 'developer-insights',
            version: '1.1.0',
            author: 'FDO',
            description: 'Browse and report plugin developer feedback on GitHub.',
            icon: 'comment',
        };
    }
    declareCapabilities(): PluginCapability[] {
        return [...networkGrants];
    }
    init() {
        let visibleIssues = new Set<number>();
        let busy = false;
        const run = async (action: () => Promise<unknown>) => {
            if (busy)
                return { kind: 'failed', message: 'A GitHub request is in progress. Try again in a moment.' };
            busy = true;
            try {
                for (const grant of networkGrants) requireCapability(grant, 'read public GitHub feedback');
                return { kind: 'success', data: await action() };
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                return {
                    kind: 'failed',
                    message:
                        parseMissingCapabilityError(error) ||
                        /network access denied|network scope|capability/i.test(message)
                            ? 'In Manage Plugins, enable Network access, HTTPS requests and Secure Public Web Scope, then load issues again.'
                            : /abort/i.test(message)
                              ? 'GitHub request timed out.'
                              : message.slice(0, 240),
                };
            } finally {
                busy = false;
            }
        };
        PluginRegistry.registerHandler('listIssues', (input) =>
            run(async () => {
                if (
                    !input ||
                    typeof input !== 'object' ||
                    !('page' in input) ||
                    typeof input.page !== 'number'
                )
                    throw Error('Invalid issue page.');
                const result = await issuePage(input.page);
                visibleIssues = new Set(result.issues.map((issue: { number: number }) => issue.number));
                return result;
            }),
        );
        PluginRegistry.registerHandler('issueComments', (input) =>
            run(() => {
                if (
                    !input ||
                    typeof input !== 'object' ||
                    !('number' in input) ||
                    typeof input.number !== 'number' ||
                    !('page' in input) ||
                    typeof input.page !== 'number'
                )
                    throw Error('Invalid discussion request.');
                if (!visibleIssues.has(input?.number)) throw Error('Load and select the issue first.');
                return commentPage(input.number, input.page);
            }),
        );
    }
    render() {
        return Render();
    }
    renderOnLoad() {
        return insightActions();
    }
}
new DeveloperInsights();
