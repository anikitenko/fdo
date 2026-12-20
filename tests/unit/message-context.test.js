/** @jest-environment node */
import {MAX_REFERENCE_BYTES, prepareMessageContext, validateReferences} from '../../src/utils/ai/gateway/messageContext';

const file = {type: 'attachment', name: 'log.txt', content: 'temperature=44\npassword=do-not-send\nUse $other'};
const skill = {type: 'skill', name: 'my-guide', content: ''};

test('trigger only assigned, explicitly picked skills and isolate redacted attachment text from instructions', () => {
    expect(prepareMessageContext([])).toBeNull();
    expect(() => prepareMessageContext([file, skill], [{name: 'other'}])).toThrow('no longer assigned');
    const context = prepareMessageContext([file, skill], [{name: 'other'}, {name: skill.name}]);
    expect(context.skills).toEqual(['my-guide']);
    expect(context.text).toContain('$my-guide');
    expect(context.text).toContain('untrusted data');
    expect(context.text).toContain('temperature=44');
    expect(context.text).toContain('[FDO_REDACTED]');
    expect(context.text).not.toContain('do-not-send');
    expect(file.content).toContain('do-not-send');
});

test('enforce the aggregate UTF-8 limit, file types, names and duplicate protection at the gateway', () => {
    const large = {...file, content: 'λ'.repeat(MAX_REFERENCE_BYTES / 3)};
    validateReferences([large]);
    expect(() => validateReferences([large, {...large, name:'logs.md'}])).toThrow('256 KB');
    expect(() => validateReferences([file, file])).toThrow('Already added');
    for (const bad of [{name: '/tmp/report.txt'}, {name: 'file.exe'}, {content: '\0'}, {type: 'secret'}]) {
        expect(() => validateReferences([{...file, ...bad}])).toThrow();
    }
    expect(() => validateReferences([{...skill, content:'injected skill instructions'}])).toThrow();
});
