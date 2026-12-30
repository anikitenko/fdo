import type { DatabaseSync } from 'node:sqlite';
import type { FeedbackReport } from './contract.mts';
import type { FeedbackOverview, FeedbackFilters } from './overview.mts';
export function feedbackDirectory(directory?: string): string;
export function feedbackIdentity(db: DatabaseSync): string;
export function withStore<T>(directory: string | undefined, operation: (db: DatabaseSync) => T, options?: {existing?: boolean}): T;
export function save(db: DatabaseSync, report: FeedbackReport): { id: string; created: boolean };
export function overview(
    db: DatabaseSync,
    filters: FeedbackFilters,
    scope?: { project: string | null },
): FeedbackOverview;
