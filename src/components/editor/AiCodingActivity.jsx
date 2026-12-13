import React, {useLayoutEffect, useRef, useState} from "react";
import {Icon} from "@blueprintjs/core";
import {formatElapsedDuration} from "../../utils/presentation/formatElapsedDuration";
import * as styles from "./AiCodingActivity.module.css";

const groupedStatusPhases = new Set(["generation-wait", "waiting-for-first-content", "reasoning"]);

function activityKind(phase = "", message = "", metadata = {}) {
    if (metadata.success === false || metadata.failed || metadata.error || /^(?:failed|could not|unable to)\b/i.test(message)) return ["error", "Failed"];
    if (phase === "reasoning") return ["brain", "Thinking"];
    if (phase === "waiting-for-first-content") return ["time", "Waiting"];
    if (phase === "skill-load" || phase === "skill-read" || phase === "guide-review") return ["book", "Skill"];
    if (phase === "file-read" || phase === "file-context" || phase === "retrieval") return ["eye-open", "Reading"];
    if (phase === "search" || phase === "codex-search" || /^Searched\b/i.test(message)) return ["search", "Search"];
    if (phase === "mcp-configuration" || message.startsWith("MCP:")) return ["wrench", "Tool"];
    if (phase === "reference" || phase.startsWith("investigation-")) return ["search", "Research"];
    if (phase.includes("test") || phase.includes("validation")) return ["tick-circle", "Verification"];
    if (phase.includes("retry") || phase.includes("repair")) return ["repeat", "Retry"];
    if (phase === "generation" || phase === "generation-wait" || phase === "workspace-stage") return ["code", "Generating"];
    if (["first-content", "answer", "explanation"].includes(phase)) return ["chat", "Answer"];
    return ["time", "Status"];
}

function ActivityIcon({icon}) {
    if (icon !== "brain") return <Icon icon={icon} size={14} aria-hidden="true"/>;
    return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 18V5a3 3 0 0 0-5.9-.7A4 4 0 0 0 3 9a4 4 0 0 0 1 6 4 4 0 0 0 3 5 3 3 0 0 0 5-2Zm0 0V5a3 3 0 0 1 5.9-.7A4 4 0 0 1 21 9a4 4 0 0 1-1 6 4 4 0 0 1-3 5 3 3 0 0 1-5-2ZM7 9a3 3 0 0 0 2 3m8-3a3 3 0 0 1-2 3m-8 4a3 3 0 0 1 2 1m8-1a3 3 0 0 0-2 1"/>
    </svg>;
}

function ActivityRowHeading({icon, active, attention, children}) {
    return <>
        <span className={styles.rail} aria-hidden="true"/>
        <span className={styles.chevron} aria-hidden="true"/>
        <span className={styles.icon}>
            <ActivityIcon icon={icon}/>
        </span>
        <div className={styles.content}>
            {active && <span className={styles.srOnly}>Working: </span>}
            {children}
            {attention && <span className={styles.meta}>Action required</span>}
        </div>
    </>;
}

function activityOperation(entry) {
    const metadata = entry?.metadata || {};
    const action = metadata.action || {};
    const message = String(entry?.message || "").trim();
    const phase = String(metadata.phase || "").toLowerCase();
    const tool = metadata.tool || action.tool || "";
    if (metadata.success === false || metadata.failed || metadata.error
        || /^(?:failed|could not|unable to)\b/i.test(message)) return null;

    const rawPaths = metadata.paths || action.paths;
    const paths = Array.isArray(rawPaths)
        ? rawPaths.map(path => typeof path === "string" ? path : path?.path).filter(Boolean)
        : [];
    const query = metadata.query || action.query || "";
    const readMessage = /^Read\s+(.+)$/i.exec(message);
    const readPath = readMessage && !/^\d+\s+files?\b/i.test(readMessage[1])
        ? readMessage[1].replace(/[.]+$/, "")
        : "";
    const readOperation = phase === "file-read" || (["file-context", "retrieval"].includes(phase) && paths.length > 0)
        || tool === "readFiles" || Boolean(readMessage);
    const searchOperation = ["search", "codex-search", "investigation-search"].includes(phase) || tool === "search" || /^Searched\b/i.test(message);
    const starting = /^(?:reading|opening|loading|running|starting|searching)\b/i.test(message)
        || (phase === "investigation-action" && (tool === "readFiles" || tool === "search"));
    if (readOperation) return {
        kind: "read",
        state: starting ? "pending" : "complete",
        paths: paths.length ? paths : (readPath ? [readPath] : []),
        query,
        entry,
    };
    if (searchOperation) return {kind: "search", state: starting ? "pending" : "complete", paths: [], query, entry};
    return null;
}

function operationSummary(operations) {
    const completedReads = operations.filter(operation => operation.kind === "read" && operation.state === "complete");
    const pendingReads = operations.filter(operation => operation.kind === "read" && operation.state === "pending");
    const completedSearches = operations.filter(operation => operation.kind === "search" && operation.state === "complete").length;
    const pendingSearches = operations.filter(operation => operation.kind === "search" && operation.state === "pending").length;
    const parts = [];
    const completedPaths = new Set(completedReads.flatMap(operation => operation.paths));
    if (completedPaths.size) parts.push(`Read ${completedPaths.size} file${completedPaths.size === 1 ? "" : "s"}`);
    else if (completedReads.length) parts.push(`Read ${completedReads.length} workspace file${completedReads.length === 1 ? "" : "s"}`);
    const pendingPaths = new Set(pendingReads.flatMap(operation => operation.paths));
    if (pendingPaths.size) parts.push(`Reading ${pendingPaths.size} file${pendingPaths.size === 1 ? "" : "s"}`);
    else if (pendingReads.length) parts.push(`Reading ${pendingReads.length} workspace file${pendingReads.length === 1 ? "" : "s"}`);
    if (completedSearches) parts.push(`ran ${completedSearches} search${completedSearches === 1 ? "" : "es"}`);
    if (pendingSearches) parts.push(`${pendingSearches} search${pendingSearches === 1 ? "" : "es"} in progress`);
    return parts.join(", ");
}

function operationsMatch(pending, next) {
    if (pending.kind !== next.kind) return false;
    if (pending.kind === "search") return !pending.query || !next.query || pending.query === next.query;
    if (!pending.paths.length || !next.paths.length) return true;
    return pending.paths.some(path => next.paths.includes(path));
}

function operationDetails(operation) {
    const entry = operation.entry;
    const metadata = entry.metadata || {};
    const verb = operation.state === "pending" ? (operation.kind === "read" ? "Reading " : "Searching for ")
        : (operation.kind === "read" ? "Read " : "Searched for ");
    if (operation.kind === "read" && operation.paths.length) {
        return operation.paths.map((path, index) => ({id: `${operation.id}:${index}`, message: verb, path}));
    }
    if (operation.kind === "search" && operation.query) {
        const count = Number.isFinite(metadata.matchCount) ? ` — ${metadata.matchCount} match${metadata.matchCount === 1 ? "" : "es"}` : "";
        return [{id: operation.id, message: `${verb}“${operation.query}”${count}${operation.state === "pending" ? "…" : "."}`}];
    }
    return [{id: operation.id, message: entry.message}];
}

function groupActivityEntries(entries) {
    const rows = [];
    let run = [];
    let statusRun = [];
    let statusRunPhase = "";
    const flushRun = () => {
        for (let index = 0; index < run.length; index += 6) {
            const operations = run.slice(index, index + 6);
            if (operations.length === 1) rows.push({kind: "operation", operation: operations[0]});
            else rows.push({kind: "group", id: operations[0].id, operations});
        }
        run = [];
    };
    const flushStatusRun = () => {
        for (let index = 0; index < statusRun.length; index += 6) {
            const updates = statusRun.slice(index, index + 6);
            if (updates.length === 1) rows.push({kind: "entry", entry: updates[0]});
            else rows.push({kind: "status-group", id: updates[0].id, phase: statusRunPhase, entries: updates});
        }
        statusRun = [];
        statusRunPhase = "";
    };
    entries.forEach(entry => {
        if (entry.metadata?.operation || entry.metadata?.phase === "developer-question") {
            flushRun();
            flushStatusRun();
            rows.push({kind: entry.metadata.operation ? "execution" : "question", entry});
            return;
        }
        const phase = String(entry?.metadata?.phase || "").toLowerCase();
        if (groupedStatusPhases.has(phase)) {
            flushRun();
            if (statusRunPhase && statusRunPhase !== phase) flushStatusRun();
            statusRunPhase = phase;
            statusRun.push(entry);
            return;
        }
        flushStatusRun();
        const operation = activityOperation(entry);
        if (!operation) {
            flushRun();
            rows.push({kind: "entry", entry});
            return;
        }
        operation.id = entry.id;
        if (operation.state === "pending") {
            const existing = [...run].reverse().find(item => item.state === "pending" && operationsMatch(item, operation));
            if (existing) {
                existing.paths = [...new Set([...existing.paths, ...operation.paths])];
                existing.query ||= operation.query;
                existing.entry = entry;
            } else run.push(operation);
            return;
        }
        const pending = [...run].reverse().find(item => item.state === "pending" && operationsMatch(item, operation));
        if (pending) {
            pending.state = "complete";
            pending.entry = entry;
            pending.paths = operation.paths.length ? operation.paths : pending.paths;
            pending.query ||= operation.query;
            return;
        }
        run.push(operation);
    });
    flushStatusRun();
    flushRun();
    return rows;
}

function statusGroupSummary(phase, entries) {
    const label = phase === "waiting-for-first-content" ? "Waiting for response"
        : phase === "reasoning" ? "Model reasoning" : "Waiting for generated answer";
    const latestElapsedMs = entries[entries.length - 1]?.metadata?.elapsedMs;
    return {label, count: entries.length, elapsedMs: latestElapsedMs};
}

function rowState(row, running, latest, highlightActive, awaitingUser, requestStopped) {
    if (row.kind === "question") {
        if (row.entry.answer != null) return "completed";
        return running && awaitingUser ? "attention" : "cancelled";
    }
    if (row.kind === "execution") {
        const state = row.entry.metadata.operation.state;
        if (state === "failed") return "failed";
        if (state === "cancelled" || state === "canceled") return "cancelled";
        if (latest && requestStopped && state === "running") return "cancelled";
        if (latest && awaitingUser) return "attention";
        if (state === "pending") return "pending";
        return state === "running" && running && latest && highlightActive ? "active" : "completed";
    }
    if (row.kind === "operation" || row.kind === "group") {
        const operation = row.kind === "operation" ? row.operation : row.operations[row.operations.length - 1];
        if (latest && requestStopped && operation.state === "pending") return "cancelled";
        if (latest && awaitingUser) return "attention";
        if (operation.state === "pending") return running && latest && highlightActive ? "active" : "pending";
        return "completed";
    }
    const entry = row.kind === "status-group" ? row.entries[row.entries.length - 1] : row.entry;
    const metadata = entry.metadata || {};
    const state = String(metadata.state || metadata.status || "").toLowerCase();
    const phase = String(metadata.phase || "").toLowerCase();
    const message = entry.message || "";
    if (metadata.error || metadata.failed || metadata.success === false || state === "failed"
        || /^(?:failed|could not|unable to)\b/i.test(message)) return "failed";
    if (["cancelled", "canceled", "stopped"].includes(state) || /^(?:cancelled|canceled|stopped)\b/i.test(message)) return "cancelled";
    if (latest && running && (awaitingUser || phase === "guide-review"
        || ["awaiting-user", "waiting-for-user", "approval-required"].includes(state))) return "attention";
    if (state === "pending") return "pending";
    if (metadata.success === true || ["completed", "complete", "finished", "success"].includes(state)
        || ["first-content", "answer", "explanation"].includes(phase)
        || /^(?:codex finished|finished|completed)\b/i.test(message)) return "completed";
    const inProgress = ["running", "started", "in-progress"].includes(state)
        || groupedStatusPhases.has(phase)
        || /^(?:starting|preparing|processing|generating|running|checking|loading|reading|searching|retrying|repairing|gathering|analyzing|working|codex started)\b/i.test(message);
    if (latest && requestStopped && inProgress) return "cancelled";
    return running && latest && highlightActive && inProgress ? "active" : "completed";
}

function activityDescription(label, message) {
    const text = String(message || "");
    const prefix = `${label} `;
    return text.toLowerCase().startsWith(prefix.toLowerCase()) ? text.slice(prefix.length) : text;
}

function singleOperationMessage(operation) {
    if (operation.kind === "read") {
        if (operation.paths.length) return operation.paths.join(", ");
        return operation.state === "pending" ? "Workspace files…" : operation.entry.message.replace(/^Read\s*/i, "");
    }
    if (operation.kind === "search") {
        if (operation.query) return operation.state === "pending" ? `for “${operation.query}”…` : `“${operation.query}”`;
        return operation.state === "pending" ? "…" : operation.entry.message.replace(/^Searched\s*/i, "");
    }
    return operation.entry.message;
}

const AiCodingActivity = React.memo(function AiCodingActivity({entries = [], running = false, highlightActive = running, awaitingUser = false, requestStopped = false}) {
    const listRef = useRef(null);
    const [following, setFollowing] = useState(true);
    const followingRef = useRef(true);
    const firstEntryId = entries[0]?.id;

    useLayoutEffect(() => {
        followingRef.current = true;
        setFollowing(true);
    }, [firstEntryId]);

    useLayoutEffect(() => {
        const list = listRef.current;
        if (!list) return;
        const followLatest = () => {
            if (followingRef.current && list.clientHeight) list.scrollTop = list.scrollHeight;
        };
        followLatest();
        // Opening a collapsed activity list or resizing its window can make
        // the latest row move even when no new event has arrived.
        const Observer = list.ownerDocument.defaultView?.ResizeObserver;
        if (!Observer) return;
        const observer = new Observer(followLatest);
        observer.observe(list);
        return () => observer.disconnect();
    }, [entries]);

    const onScroll = ({currentTarget: list}) => {
        if (!list.clientHeight) return;
        const atLatest = list.scrollHeight - list.clientHeight - list.scrollTop <= 8;
        followingRef.current = atLatest;
        setFollowing(atLatest);
    };

    const jumpToLatest = () => {
        const list = listRef.current;
        followingRef.current = true;
        setFollowing(true);
        list.scrollTop = list.scrollHeight;
        list.focus({preventScroll: true});
    };

    if (!entries.length) return null;
    const rows = groupActivityEntries(entries);
    return <>
    <ol ref={listRef} className={styles.list} aria-label="Coding activity" aria-live="off" tabIndex={0} onScroll={onScroll}>
        {rows.map((row, rowIndex) => {
            const state = rowState(row, running, rowIndex === rows.length - 1, highlightActive, awaitingUser, requestStopped);
            const active = state === "active";
            const attention = state === "attention";
            const itemProps = {className: styles["activity-row"], "data-state": state, "data-active": active ? "true" : undefined};
            if (row.kind === "question") {
                const {id, message, answer} = row.entry;
                const heading = <ActivityRowHeading icon="help" attention={attention}>
                    <strong className={styles.primary}>Question</strong>{" "}
                    <span className={styles.description}>{message}</span>
                    {answer != null ? <span className={styles.viewAnswer}>View answer</span>
                        : !attention && <span className={styles.meta}>Unanswered</span>}
                </ActivityRowHeading>;
                return <li key={id} {...itemProps}>
                    {answer == null ? <div className={styles.heading}>{heading}</div> :
                        <details className={styles.group} onToggle={({currentTarget}) => {
                            if (currentTarget.open) currentTarget.scrollIntoView?.({block: "center", inline: "nearest"});
                        }}>
                            <summary className={styles.heading}>{heading}</summary>
                            <div className={styles.answer}><strong>Your answer</strong>{answer}</div>
                        </details>}
                </li>;
            }
            if (row.kind === "execution") {
                const op = row.entry.metadata.operation;
                let verb = state === "failed" ? "Failed" : state === "cancelled" ? "Cancelled" : op.state === "pending" ? "Pending" : "Ran";
                if (op.state === "running" && state !== "cancelled") verb = running ? (op.background ? "Background run" : "Running") : "Started";
                const icon = attention ? "warning-sign" : state === "failed" ? "error" : ["running", "pending"].includes(op.state) ? "cog" : state === "cancelled" ? "ban-circle" : "tick-circle";
                return <li key={op.id} {...itemProps}><details className={styles.group}>
                    <summary className={styles.heading}><ActivityRowHeading icon={icon} active={active} attention={attention}>
                        <strong className={styles.primary}>{verb}</strong> <span className={styles.description}>{op.label}</span>
                        {Number.isFinite(op.durationMs) && <span className={styles.meta}>{formatElapsedDuration(op.durationMs, {compact: true})} elapsed</span>}
                    </ActivityRowHeading></summary>
                    <div className={styles.executionDetails}>
                        {op.command && <pre className={styles.executionDetail}>{op.command}</pre>}
                        {op.output && <pre className={styles.executionDetail}>{op.output}</pre>}
                        {Number.isInteger(op.exitCode) && <span>Exit code {op.exitCode}</span>}
                        {!op.command && !op.output && !Number.isInteger(op.exitCode) && <span>{row.entry.message}</span>}
                    </div>
                </details></li>;
            }
            if (row.kind === "status-group") {
                const [icon] = activityKind(row.phase);
                const {label, count, elapsedMs} = statusGroupSummary(row.phase, row.entries);
                return <li key={`status:${row.phase}:${row.id}`} {...itemProps}>
                    <details className={styles.group} data-testid="ai-activity-group">
                        <summary className={styles.heading}><ActivityRowHeading icon={attention ? "warning-sign" : state === "failed" ? "error" : state === "cancelled" ? "ban-circle" : icon} active={active} attention={attention}>
                            <strong className={styles.primary}>{label}</strong>{" "}
                            <span className={styles.meta}>{count} updates{Number.isFinite(elapsedMs) && <> · <time aria-label={`${formatElapsedDuration(elapsedMs)} elapsed`}>{formatElapsedDuration(elapsedMs, {compact: true})} elapsed</time></>}</span>
                        </ActivityRowHeading></summary>
                        <ol className={styles["group-details"]}>
                            {row.entries.map(entry => <li key={entry.id} className={styles["group-detail"]}>{entry.message}</li>)}
                        </ol>
                    </details>
                </li>;
            }
            if (row.kind === "group") {
                const summary = operationSummary(row.operations);
                return <li key={`group:${row.id}`} {...itemProps}>
                    <details className={styles.group} data-testid="ai-activity-group">
                        <summary className={styles.heading}><ActivityRowHeading icon={attention ? "warning-sign" : state === "cancelled" ? "ban-circle" : "eye-open"} active={active} attention={attention}>
                            <strong className={styles.primary}>{summary}</strong>
                        </ActivityRowHeading></summary>
                        <ol className={styles["group-details"]}>
                            {row.operations.flatMap(operationDetails).map(detail => (
                                <li key={detail.id} className={styles["group-detail"]}>
                                    {detail.path ? <>{detail.message}<code>{detail.path}</code></> : detail.message}
                                </li>
                            ))}
                        </ol>
                    </details>
                </li>;
            }
            if (row.kind === "operation") {
                const {operation} = row;
                const pending = operation.state === "pending";
                const icon = operation.kind === "read" ? "eye-open" : "search";
                const label = operation.kind === "read" ? (pending ? "Reading" : "Read") : (pending ? "Searching" : "Search");
                const details = singleOperationMessage(operation);
                return <li key={operation.id} {...itemProps}>
                    <div className={styles.heading}><ActivityRowHeading icon={attention ? "warning-sign" : state === "cancelled" ? "ban-circle" : icon} active={active} attention={attention}>
                        <strong className={styles.primary}>{label}</strong> <span className={styles.description}>{details}</span>
                    </ActivityRowHeading></div>
                </li>;
            }
            const {id, message, metadata} = row.entry;
            const [icon, kindLabel] = activityKind(metadata?.phase, message, metadata);
            const label = state === "failed" ? "Failed" : state === "cancelled" ? "Cancelled"
                : state === "attention" && metadata?.phase === "guide-review" ? "Approval required" : kindLabel;
            const firstResponseElapsed = metadata?.phase === "first-content" && Number.isFinite(metadata.elapsedMs)
                ? formatElapsedDuration(metadata.elapsedMs)
                : "";
            return <li key={id} {...itemProps}>
                <div className={styles.heading}><ActivityRowHeading icon={attention ? "warning-sign" : state === "failed" ? "error" : state === "cancelled" ? "ban-circle" : icon} active={active} attention={attention}>
                    <strong className={styles.primary}>{label}</strong> <span className={styles.description}>{activityDescription(label, message)}</span>
                    {firstResponseElapsed && <time className={styles.elapsed} aria-label={`First response after ${firstResponseElapsed}`}>
                        {firstResponseElapsed} to first answer
                    </time>}
                    {metadata?.paths?.length > 0 && <ul className={styles.paths}>
                        {metadata.paths.map(path => <li key={path}><code>{path}</code></li>)}
                    </ul>}
                </ActivityRowHeading></div>
            </li>;
        })}
    </ol>
    {!following && <button type="button" className={styles.jump} onClick={jumpToLatest}>Jump to latest</button>}
    </>;
});

export default AiCodingActivity;
