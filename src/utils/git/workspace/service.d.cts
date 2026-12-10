import type { GitRequest, GitResult, WorkspaceStatus } from './types';
export function workspaceGit<R extends GitRequest>(
    source: string,
    approvedRoot: string | null,
    request: R,
    options?: { signal?: AbortSignal },
): Promise<GitResult<R['action']>>;
export function readText(root: string, name: string): Promise<string | null>;
export function parseStatus(
    output: string,
): Omit<Extract<WorkspaceStatus, { repository: true }>, 'repository' | 'rootName' | 'prefix'>;
