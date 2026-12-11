export type GitRequest =
    | { action: 'context' | 'status' | 'init' | 'branches' | 'history' | 'fetch' | 'pull' | 'push' }
    | { action: 'pullRequests' }
    | { action: 'lines'; name: string }
    | { action: 'clone'; url: string }
    | { action: 'stage' | 'unstage'; files: string[] }
    | { action: 'discard'; files: string[]; confirmed: boolean }
    | { action: 'diff'; files: string[]; staged: boolean }
    | { action: 'branch' | 'switch'; branch: string }
    | { action: 'commit'; message: string };

export interface ChangedFile {
    name: string;
    index: string;
    worktree: string;
    conflict: boolean;
    original?: string;
}
export type WorkspaceStatus =
    | { repository: false; files: [] }
    | {
          repository: true;
          rootName: string;
          pullRequests: boolean;
          prefix: string;
          branch: string | null;
          upstream: string | null;
          oid: string | null;
          trackingCountsKnown: boolean;
          ahead: number;
          behind: number;
          files: ChangedFile[];
      };
export interface LineChange {
    line: number;
    count: number;
    kind: 'added' | 'modified' | 'deleted';
}
export interface GitContext {
    branch: string | null;
    upstream: string | null;
    ahead: number;
    behind: number;
    changes: Pick<ChangedFile, 'name' | 'index' | 'worktree'>[];
    history: string;
    stagedDiff: string;
}
export type GitResult<A extends GitRequest['action']> = A extends 'pullRequests'
    ? string | null
    : A extends 'status'
      ? WorkspaceStatus
      : A extends 'branches' | 'history'
        ? string[]
        : A extends 'diff'
          ? { before: string; after: string }
          : A extends 'lines'
            ? LineChange[]
            : A extends 'context'
              ? GitContext
              : string;
