import path from 'node:path';
import {app} from 'electron';
import {callCoreGateway, createCoreTaskStore} from './coreTasks';

let store;
export function gatewayTasks() {
    if (!store) {
        store = createCoreTaskStore(path.join(app.getPath('userData'), 'core-gateway', 'tasks'));
        store.prune();
    }
    return store;
}

export const GATEWAY_HANDLER = 'fdo.core.gateway.v1';

export function pluginGateway({pluginId, declared, granted, current}, request, tasks = gatewayTasks) {
    if (!pluginId || !current() || !['core.internal', 'core.internal.gateway'].every(
        grant => declared.includes(grant) && granted.includes(grant))) {
        return {ok: false, code: 'CAPABILITY_DENIED'};
    }
    try {
        const task = callCoreGateway(tasks(), ['plugin', pluginId], request);
        return {ok: true, task};
    } catch (error) {
        return {ok: false, code: 'TASK_REJECTED', error: error.message};
    }
}
