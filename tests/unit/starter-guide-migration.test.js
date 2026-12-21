/** @jest-environment node */
import {createPluginTemplateFiles} from '../../src/components/editor/utils/virtualTemplates';
import {PLUGIN_TEMPLATES} from '../../src/utils/plugins/authoring/pluginTemplateCatalog';
import {starterGuideWithCriteria} from '../../src/utils/plugins/authoring/starterGuideMigration';
import {readPluginAcceptanceCriteria, validatePluginAcceptanceCriteria} from '../../src/utils/plugins/authoring/pluginAcceptanceCriteria';

const asFiles = source => Object.entries(source).map(([path, content]) => ({path, content}));

test.each(PLUGIN_TEMPLATES)('$title maps only the original executable starter tests', ({value}) => {
    const files = createPluginTemplateFiles({name: 'example', displayName: 'Team "A" <Tools>', template: value});
    files['/extra.test.ts'] = "test('unrelated', () => {});";
    const content = starterGuideWithCriteria(files['/SKILL.md'], asFiles(files));
    const criteria = readPluginAcceptanceCriteria(content);
    const suite = files['/starter.test.ts'] || files['/render.test.ts'];
    expect(criteria.map(item => item.testName)).toEqual([...suite.matchAll(/^test\(['"](.+?)['"],/gm)].map(m => m[1]));
    expect(criteria.length).toBeGreaterThanOrEqual(2);
    expect(validatePluginAcceptanceCriteria(asFiles({...files, '/SKILL.md': content}))).toEqual([]);
    expect(starterGuideWithCriteria(content, asFiles(files))).toBeNull();
});

test('custom guides, changed or missing tests and malformed blocks require editable review', () => {
    const files = createPluginTemplateFiles({name: 'rose', template: 'utility'});
    const guide = files['/SKILL.md'];
    expect(starterGuideWithCriteria(guide + '\nCustom instructions', asFiles(files))).toBeNull();
    expect(starterGuideWithCriteria(guide + '\n<!-- fdo-acceptance -->', asFiles(files))).toBeNull();
    expect(starterGuideWithCriteria(guide, [])).toBeNull();
    files['/starter.test.ts'] = files['/starter.test.ts'].replace('test(', 'test.skip(');
    expect(starterGuideWithCriteria(guide, asFiles(files))).toBeNull();
});
