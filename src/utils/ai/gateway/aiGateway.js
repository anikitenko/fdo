import {AI_GATEWAY_HISTORY, AI_GATEWAY_TASKS, SYSTEM_AI_CAPABILITY} from '../../plugins/security/pluginCapabilities';
import path from 'node:path';
import {app} from 'electron';
import {callAIGateway, createCoreTaskStore} from './coreTasks';

let store;
export function gatewayTasks() {
    if (!store) {
        store = createCoreTaskStore(path.join(app.getPath('userData'), 'core-gateway', 'tasks'));
        store.prune();
    }
    return store;
}

export const GATEWAY_HANDLER = 'fdo.ai.gateway.v1';

export function pluginGateway({pluginId, declared, granted, current}, request, tasks = gatewayTasks) {
    const required = [SYSTEM_AI_CAPABILITY, AI_GATEWAY_HISTORY];
    if (request?.op !== 'inspect') required.push(AI_GATEWAY_TASKS);
    if (!pluginId || !current() || !required.every(
        grant => declared.includes(grant) && granted.includes(grant))) {
        return {ok: false, code: 'CAPABILITY_DENIED'};
    }
    try {
        const task = callAIGateway(tasks(), ['plugin', pluginId], request);
        return {ok: true, task};
    } catch (error) {
        return {ok: false, code: 'TASK_REJECTED', error: error.message};
    }
}
