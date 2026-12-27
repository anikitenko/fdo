import {diagnosticText} from "../../desktop/notificationContent";
import shellQuote from "shell-quote";

function stripAnsi(text = "") {
    return String(text || "").replace(/\x1B\[[0-9;]*[A-Za-z]/g, "");
}

function isObject(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function collectText(node, out = []) {
    if (!node) return out;
    if (typeof node === "string") {
        const value = node.trim();
        if (value) out.push(value);
        return out;
    }
    if (Array.isArray(node)) {
        node.forEach((item) => collectText(item, out));
        return out;
    }
    if (typeof node === "object") {
        if (typeof node.text === "string") collectText(node.text, out);
        if (typeof node.content === "string") collectText(node.content, out);
        if (typeof node.delta === "string") collectText(node.delta, out);
        if (node.message) collectText(node.message, out);
        if (node.content && typeof node.content !== "string") collectText(node.content, out);
        if (node.delta && typeof node.delta !== "string") collectText(node.delta, out);
    }
    return out;
}

function extractAssistantItemText(parsed) {
    if (!isObject(parsed)) return "";
    const type = String(parsed.type || "").toLowerCase();
    if (parsed.phase === "commentary" || parsed.item?.phase === "commentary") return "";
    if (type === "item.completed" || type === "item.delta") {
        const item = parsed.item;
        if (!isObject(item)) return "";
        const itemType = String(item.type || "").toLowerCase().replace(/_/g, "");
        if (itemType === "agentmessage" || itemType === "assistantmessage") {
            return collectText(item.text || item.content || item.delta).join("\n").trim();
        }
        return "";
    }
    if (type === "content" || type === "message" || type === "assistant.message") {
        return collectText(parsed.content || parsed.message || parsed.delta || parsed.text).join("\n").trim();
    }
    return "";
}

function summarizeCommand(command = "") {
    const normalized = String(command || "").trim();
    if (!normalized) return "";

    if (/rg .*fdo-sdk|@anikitenko\/fdo-sdk|domtable|dominput|fdointerface/i.test(normalized)) {
        return "Inspecting bundled FDO SDK files and examples.";
    }
    if (/rg --files .*dev\/fdo|sed -n .*package\.json|package-lock\.json/i.test(normalized)) {
        return "Inspecting current workspace files and package metadata.";
    }
    if (/sed -n .*examples\//i.test(normalized)) {
        return "Reading bundled SDK example plugins.";
    }
    if (/rg .*todo|readme|changelog|plan\.md|spec\.md/i.test(normalized)) {
        return "Inspecting referenced workspace task files.";
    }
    return "Inspecting workspace context.";
}

export function isCodexJsonTurnStarted(line = '') {
    try {return JSON.parse(stripAnsi(line).trim()).type === 'turn.started';}
    catch {return false;}
}

export function extractCodexJsonReasoningActivity(line = '') {
    try {
        const event = JSON.parse(stripAnsi(line).trim());
        if (!['item.started', 'item.completed', 'item.delta'].includes(event.type) || event.item?.type !== 'reasoning') return null;
        return {id: typeof event.item.id === 'string' ? event.item.id : '', started: event.type === 'item.started', completed: event.type === 'item.completed'};
    } catch {return null;}
}

export function extractCodexJsonToolActivity(line = '') {
    try {
        const event = JSON.parse(stripAnsi(line).trim());
        const item = event.item;
        if (!['item.started', 'item.completed'].includes(event.type) || String(item?.type || '').toLowerCase().replace(/_/g, '') !== 'mcptoolcall'
            || typeof item.id !== 'string' || !item.id || item.id.length > 256) return null;
        return {id: item.id, started: event.type === 'item.started'};
    } catch {return null;}
}

function commandDetail(value) {
    const credentialName = /(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth(?:entication|orization)?|client[_-]?secret)/i;
    const redactNamedAssignment = (text) => text
        .replace(/(^|[\s,{;])([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s;,&]+)/gim, (match, prefix, name) =>
            credentialName.test(name) ? `${prefix}${name}=[redacted]` : match)
        .replace(/((?:["']?)([A-Za-z_][A-Za-z0-9_.-]*)(?:["']?)\s*:\s*)(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s,}\]]+)/gim, (match, prefix, name) =>
            credentialName.test(name) ? `${prefix}"[redacted]"` : match)
        .replace(/(--[A-Za-z0-9_-]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|credential|auth(?:entication|orization)?|client[_-]?secret)[A-Za-z0-9_-]*\s+)(?:"[^"]*"|'[^']*'|\S+)/gi,
            '$1[redacted]');
    const redacted = diagnosticText(stripAnsi(value))
        .replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*/g, '[private key removed]')
        .replace(/(\b[A-Z_]*(?:TOKEN|SECRET|PASSWORD|API_KEY)\s*=\s*)(?:"[^"]*"|'[^']*'|[^\s;]+)/gi, '$1[redacted]')
        .replace(/(\b(?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]+/gi, '$1[redacted]')
        .replace(/(--(?:password|token|secret|api-key)\s+)(?:"[^"]*"|'[^']*'|\S+)/gi, '$1[redacted]')
        .replace(/\b(?:sk-|ghp_|github_pat_)[a-zA-Z0-9_-]+/g, '[redacted]');
    return redactNamedAssignment(redacted).slice(0, 2400);
}

export function extractCodexExecution(line) {
    let event;
    try { event = JSON.parse(line); } catch { return null; }
    const item = event?.item;
    if (!['item.started', 'item.completed'].includes(event?.type) || typeof item?.id !== 'string' || !item.id || item.id.length > 256) return null;
    const type = String(item.type).replace(/_/g, '').toLowerCase();
    if (!['commandexecution', 'mcptoolcall'].includes(type)) return null;
    const command = type === 'commandexecution' ? commandDetail(item.command || '') : '';
    const exitCode = Number.isInteger(item.exit_code) ? item.exit_code : undefined;
    const failed = item.status === 'failed' || item.error || item.result?.isError || (exitCode !== undefined && exitCode !== 0);
    const state = event.type === 'item.started' ? 'running' : failed ? 'failed' : 'completed';
    const label = type === 'mcptoolcall'
        ? [item.server, item.tool].filter(Boolean).join(' / ').slice(0, 160) || 'MCP tool'
        : command.split(/\r?\n/)[0].slice(0, 100) || 'command';
    return {id: item.id, label, state, command, exitCode, background: item.background === true,
        output: type === 'commandexecution' ? commandDetail(item.aggregated_output || '') : ''};
}

export function extractCodexJsonFileRead(line = "") {
    try {
        const event = JSON.parse(stripAnsi(line).trim());
        const item = event.item;
        if (!["item.started", "item.completed"].includes(event.type)
            || String(item?.type || "").replace(/_/g, "").toLowerCase() !== "commandexecution"
            || typeof item.command !== "string" || item.command.length > 8192 || /[$`\n\r]/.test(item.command)) return null;

        let [reader, ...args] = shellQuote.parse(item.command);
        if (typeof reader === "string" && /(?:^|\/)(?:sh|bash|zsh)$/.test(reader)
            && args.length === 2 && ["-c", "-lc"].includes(args[0]) && typeof args[1] === "string") {
            [reader, ...args] = shellQuote.parse(args[1]);
        }
        if (!args.length || args.some(arg => typeof arg !== "string")) return null;
        if (reader === "sed" && args[0] === "-n" && /^\d+(?:,\d+)?p$/.test(args[1])) args = args.slice(2);
        else if (["head", "tail"].includes(reader) && args[0] === "-n" && /^\d+$/.test(args[1])) args = args.slice(2);
        else if (reader === "nl" && args[0] === "-ba") args = args.slice(1);
        else if (!["cat", "head", "tail", "nl"].includes(reader)) return null;

        if (args[0] === "--") args = args.slice(1);
        if (!args.length || !args.every(arg => /^[\w.][\w./ -]{0,239}\.[\w-]+$/.test(arg)
            && !arg.split("/").includes(".."))) return null;
        const paths = [...new Set(args)];
        return {paths, started: event.type === "item.started",
            failed: item.status === "failed" || (typeof item.exit_code === "number" && item.exit_code !== 0)};
    } catch {
        return null;
    }
}

export function extractCodexJsonProgress(line = "") {
    const raw = stripAnsi(line).trim();
    if (!raw || !raw.startsWith("{")) {
        return "";
    }

    try {
        const parsed = JSON.parse(raw);
        const type = String(parsed?.type || "").toLowerCase();
        if (type === "thread.started") {
            return "Codex session started.";
        }
        if (type === "turn.started") {
            return "Codex is analyzing the request and workspace.";
        }
        if (type === "item.started" || type === "item.completed") {
            const item = parsed?.item;
            const itemType = String(item?.type || "").toLowerCase().replace(/_/g, "");
            if (itemType === 'mcptoolcall') {
                const server = String(item?.server || 'MCP server').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 128);
                const tool = String(item?.tool || 'tool').replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 128);
                if (type === 'item.started') return `MCP: calling ${server} / ${tool}.`;
                return item?.error || item?.status === 'failed' || item?.result?.isError
                    ? `MCP: ${server} / ${tool} failed.` : `MCP: ${server} / ${tool} completed.`;
            }
            if (itemType === "commandexecution") {
                const summary = summarizeCommand(item?.command || "");
                return type === "item.started"
                    ? summary
                    : "";
            }
            if (itemType === "agentmessage" && typeof item?.text === "string" && item.text.trim()) {
                return "Codex is preparing the first answer.";
            }
        }
        return "";
    } catch {
        return "";
    }
}

export function extractCodexJsonEventText(line = "") {
    const raw = stripAnsi(line).trim();
    if (!raw || !raw.startsWith("{")) {
        return "";
    }

    try {
        const parsed = JSON.parse(raw);
        return extractAssistantItemText(parsed);
    } catch {
        return "";
    }
}

// A completed Codex item contains the full message, including any preceding
// deltas. Only promote a stable item once. Raw text transports have no IDs.
export function createCodexAnswerReader() {
    const completed = new Map();
    const pending = new Set();
    let conflict = false;
    return {
        read(line) {
            let frame;
            try { frame = JSON.parse(stripAnsi(line)); } catch { return ''; }
            const text = extractAssistantItemText(frame);
            const id = frame?.item?.id;
            if (!text || !id) return text;
            if (frame.type === 'item.delta') {
                if (!completed.has(id)) pending.add(id);
                return '';
            }
            if (frame.type !== 'item.completed') return text;
            if (completed.has(id)) {
                if (completed.get(id) !== text) conflict = true;
                return '';
            }
            pending.delete(id);
            completed.set(id, text);
            return text;
        },
        complete() {
            return !conflict && pending.size === 0;
        },
    };
}

export function isLikelyCodexJsonEventStream(text = "") {
    const lines = stripAnsi(text)
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    if (lines.length === 0) return false;
    const jsonLikeCount = lines.filter((line) => line.startsWith("{") && line.endsWith("}")).length;
    return jsonLikeCount >= Math.max(2, Math.ceil(lines.length / 2));
}

export function extractCodexFailure(stdout = "", stderr = "") {
    const failures = [];
    for (const line of String(stdout).split(/\r?\n/)) {
        try {
            const event = JSON.parse(line);
            if (event.type === "turn.failed" || event.type === "error") {
                const message = typeof event.error === "string" ? event.error : event.error?.message || event.message;
                if (typeof message === "string" && message.trim()) failures.push(message.trim());
            }
        } catch (_) { /* Non-JSON output is handled as stderr below. */ }
    }
    if (failures.length) return failures[failures.length - 1];
    return stripAnsi(stderr).split(/\r?\n/)
        .filter(line => !/^Reading (?:additional input|prompt) from stdin\.{3}\s*$/i.test(line.trim()))
        .join("\n").trim();
}

// A CLI process can contain multiple service calls. Only terminal turn
// telemetry belongs to its usage receipt. Never sum repeated snapshots.
export function createCodexTurnReceipt() {
    const usage = {};
    const conflicts = new Set();
    let failed = false;
    return {
        read(line) {
            let event;
            try { event = JSON.parse(stripAnsi(line)); } catch { return; }
            if (!['turn.completed', 'turn.failed'].includes(event?.type)) return;
            failed ||= event.type === 'turn.failed';
            for (const field of ['input_tokens', 'output_tokens', 'total_tokens', 'cached_input_tokens', 'reasoning_tokens', 'cache_write_tokens']) {
                const count = event.usage?.[field];
                if (!Number.isSafeInteger(count) || count < 0 || conflicts.has(field)) continue;
                if (usage[field] != null && usage[field] !== count) {
                    conflicts.add(field);
                    delete usage[field];
                } else usage[field] = count;
            }
        },
        get failed() { return failed; },
        get usage() { return {...usage}; },
    };
}
