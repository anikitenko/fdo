import {parse} from '@babel/parser';
import {createPluginTemplateFiles} from '../../../components/editor/utils/virtualTemplates';
import {PLUGIN_TEMPLATES} from './pluginTemplateCatalog';
import {validatePluginAcceptanceCriteria} from './pluginAcceptanceCriteria';

// Only propose metadata for a known starter. Never infer acceptance obligations
// from arbitrary workspace prose, extra tests or a modified starter suite.
export function starterGuideWithCriteria(guide, files) {
    const title = /^# (.+) development guide\r?\n/.exec(guide)?.[1];
    const template = PLUGIN_TEMPLATES.find(item => guide.includes(`This is the ${item.title} starter.`));
    if (!title || !template || guide.includes('<!-- fdo-acceptance -->')) return null;

    const starter = createPluginTemplateFiles({name: title, template: template.value});
    const normalize = text => text?.replace(/\r\n/g, '\n').trimEnd();
    if (normalize(guide) !== normalize(starter['/SKILL.md'])) return null;
    const criteria = [];
    for (const [testFile, source] of Object.entries(starter)) {
        if (!testFile.endsWith('.test.ts')) continue;
        if (normalize(files.find(file => file.path === testFile)?.content) !== normalize(source)) return null;
        const ast = parse(source, {sourceType: 'module', plugins: ['typescript']});
        for (const {expression} of ast.program.body) {
            if (expression?.type !== 'CallExpression' || expression.callee.name !== 'test') continue;
            const [name] = expression.arguments;
            if (name?.type !== 'StringLiteral') return null;
            criteria.push({id: `starter-${criteria.length + 1}`, description: name.value, testFile, testName: name.value});
        }
    }
    if (!criteria.length) return null;
    const content = `${guide.trimEnd()}\n\n<!-- fdo-acceptance -->\n~~~json\n${JSON.stringify(criteria, null, 2)}\n~~~\n`;
    const candidate = [{path: '/SKILL.md', content}, ...files.filter(file => file.path !== '/SKILL.md')];
    return validatePluginAcceptanceCriteria(candidate).length ? null : content;
}
