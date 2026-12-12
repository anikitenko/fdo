import {extractCodexExecution, extractCodexJsonProgress, extractCodexJsonToolActivity, extractCodexJsonReasoningActivity, extractCodexJsonEventText, extractCodexJsonFileRead, extractCodexFailure, isCodexJsonTurnStarted} from "../../src/utils/ai/codex/codexCliJson.js";

describe("codex CLI JSON progress extraction", () => {
    test("uses friendly wording for turn start", () => {
        const message = extractCodexJsonProgress(JSON.stringify({
            type: "turn.started",
        }));

        expect(message).toBe("Codex is analyzing the request and workspace.");
    });

    test("summarizes internal assistant progress without exposing raw transport details", () => {
        const message = extractCodexJsonProgress(JSON.stringify({
            type: "item.completed",
            item: {
                type: "agentMessage",
                text: "internal planning",
            },
        }));

        expect(message).toBe("Codex is preparing the first answer.");
    });
});

test("reads current Codex snake_case assistant events", () => {
    expect(extractCodexJsonEventText(JSON.stringify({type: "item.completed", item: {type: "agent_message", text: "Generated plugin"}}))).toBe("Generated plugin");
});

test("prefers the actual failed-turn message over stdin notices", () => {
    expect(extractCodexFailure(JSON.stringify({type: "turn.failed", error: {message: "Model unavailable"}}), "Reading additional input from stdin..."))
        .toBe("Model unavailable");
    expect(extractCodexFailure("", "Reading additional input from stdin...\nAuthentication failed")).toBe("Authentication failed");
    expect(extractCodexFailure("", "Reading additional input from stdin...")).toBe("");
});

test('reports MCP tool execution without exposing arguments or result contents', () => {
    const item = {type: 'mcp_tool_call', server: 'docs', tool: 'search', arguments: {secret: 'private-argument'}, result: {content: 'private-result'}};
    expect(extractCodexJsonProgress(JSON.stringify({type: 'item.started', item}))).toBe('MCP: calling docs / search.');
    expect(extractCodexJsonProgress(JSON.stringify({type: 'item.completed', item}))).toBe('MCP: docs / search completed.');
    expect(extractCodexJsonProgress(JSON.stringify({type: 'item.completed', item: {...item, error: {message: 'private-error'}}}))).toBe('MCP: docs / search failed.');
});

test('tracks only identified MCP lifecycle events for tool-wait deadlines', () => {
    const item = {id: 'call-one', type: 'mcp_tool_call', server: 'docs', tool: 'search'};
    expect(extractCodexJsonToolActivity(JSON.stringify({type: 'item.started', item}))).toEqual({id: 'call-one', started: true});
    expect(extractCodexJsonToolActivity(JSON.stringify({type: 'item.completed', item}))).toEqual({id: 'call-one', started: false});
    expect(extractCodexJsonToolActivity(JSON.stringify({type: 'item.started', item: {...item, id: undefined}}))).toBeNull();
    expect(extractCodexJsonToolActivity(JSON.stringify({type: 'item.started', item: {...item, type: 'agent_message'}}))).toBeNull();
    expect(extractCodexJsonToolActivity('heartbeat')).toBeNull();
});

test('native reasoning activity is tracked without returning private reasoning text', () => {
    const item = {id: 'reasoning-one', type: 'reasoning', text: 'private reasoning content'};
    expect(extractCodexJsonReasoningActivity(JSON.stringify({type: 'item.started', item}))).toEqual({id: 'reasoning-one', started: true, completed: false});
    expect(extractCodexJsonReasoningActivity(JSON.stringify({type: 'item.completed', item}))).toEqual({id: 'reasoning-one', started: false, completed: true});
    expect(extractCodexJsonReasoningActivity(JSON.stringify({type: 'item.completed', item: {...item, type: 'agent_message'}}))).toBeNull();
    expect(extractCodexJsonReasoningActivity('heartbeat')).toBeNull();
});


test('recognizes native turn start without treating generic messages as generation activity',()=>{
    expect(isCodexJsonTurnStarted('{"type":"turn.started"}')).toBe(true);
    expect(isCodexJsonTurnStarted('{"type":"thread.started"}')).toBe(false);
    expect(isCodexJsonTurnStarted('heartbeat')).toBe(false);
});

test("reports literal source and skill paths without command output or unrelated arguments", () => {
    const event = (command, type = "item.started", exit_code) => JSON.stringify({
        type, item: {type: "command_execution", command, exit_code, aggregated_output: "private content"},
    });
    expect(extractCodexJsonFileRead(event("/bin/zsh -lc 'sed -n 1,30p skills/review/SKILL.md'")))
        .toEqual({paths: ["skills/review/SKILL.md"], started: true, failed: false});
    expect(extractCodexJsonFileRead(event("cat 'src/my file.ts' src/other.ts", "item.completed", 1)))
        .toEqual({paths: ["src/my file.ts", "src/other.ts"], started: false, failed: true});
    expect(extractCodexJsonFileRead(event("cat /private/path.ts"))).toBeNull();
    expect(extractCodexJsonFileRead(event("cat src/file.ts && echo secret"))).toBeNull();
    expect(extractCodexJsonFileRead(event("rg needle src/index.ts"))).toBeNull();
});

test('reports identified execution outcomes and redacts command and output previews', () => {
    const item = {id: 'cmd-1', type: 'command_execution', command: 'npm test --token private-example'};
    const parse = (type, fields = {}) => extractCodexExecution(JSON.stringify({type, item: {...item, ...fields}}));
    expect(parse('item.started')).toMatchObject({id: 'cmd-1', state: 'running', command: 'npm test --token [redacted]'});
    const failed = parse('item.completed', {exit_code: 1, aggregated_output: 'ACCESS_TOKEN=example-secret'});
    expect(failed).toMatchObject({state: 'failed', exitCode: 1});
    expect(JSON.stringify(failed)).not.toMatch(/private-example|example-secret/);
    const sensitive = parse('item.completed', {
        exit_code: 1,
        aggregated_output: '{"client_secret":"private-example"} AWS_SECRET_ACCESS_KEY=private-example'
    });
    expect(JSON.stringify(sensitive)).not.toMatch(/private-example/);
    expect(sensitive.output).toContain('"client_secret":"[redacted]"');
    expect(sensitive.output).toContain('AWS_SECRET_ACCESS_KEY=[redacted]');
    const sensitiveCommand = parse('item.started', {
        command: `curl --data '{"client_secret":"private-example"}' AWS_SECRET_ACCESS_KEY=private-example`
    });
    expect(JSON.stringify(sensitiveCommand.command)).not.toMatch(/private-example/);
    expect(parse('item.completed', {exit_code: 0})).toMatchObject({state: 'completed'});
    expect(parse('item.delta')).toBeNull();
    expect(parse('item.completed', {type: 'reasoning'})).toBeNull();
});

test('only the final assistant message supplies source when Codex emits phased messages', () => {
    const message = phase => JSON.stringify({type: 'item.completed', item: {type: 'agent_message', phase, text: 'sample'}});
    expect(extractCodexJsonEventText(message('commentary'))).toBe('');
    expect(extractCodexJsonEventText(message('final_answer'))).toBe('sample');
});
