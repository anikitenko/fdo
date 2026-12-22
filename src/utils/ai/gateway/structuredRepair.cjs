'use strict';
const { parse } = require('@babel/parser');

// Unwrap only an entire, closed JSON response. Never search prose for a
// plausible object, repair delimiters or pick one of several alternatives.
function structuredText(value) {
    if (typeof value !== 'string') return value;
    const match = /^\x60{3}(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n\x60{3}$/i.exec(value.trim());
    return match && !match[1].includes('\x60\x60\x60') && match[1].trimStart().startsWith('{')
        ? match[1].trim()
        : value;
}

// Contracts are built from trusted workspace ASTs, never from a model reply.
// Keep the keys in the error, but never copy an unknown identifier into feedback.
function validateBindings(value, choices) {
    const keys = Object.keys(choices);
    if (
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).length !== keys.length ||
        keys.some((key) => !Object.hasOwn(value, key) || typeof value[key] !== 'string')
    ) {
        return { kind: 'shape', keys };
    }
    const invalid = keys.filter((key) => !choices[key].includes(value[key]));
    return invalid.length ? { kind: 'identifier', keys: invalid } : null;
}

// Only direct runtime exports and declared string fields are valid for this
// binding protocol. Unsupported or ambiguous declarations fail closed.
function bindingChoices(client, model, typeName) {
    const declarations = (source) =>
        parse(source, { sourceType: 'module', plugins: ['typescript'] })
            .program.body.filter(
                (node) => node.type === 'ExportNamedDeclaration' && node.exportKind !== 'type' && node.declaration,
            )
            .map((node) => node.declaration);
    const operation = declarations(client)
        .filter((node) => node.type === 'FunctionDeclaration' && node.body)
        .map((node) => node.id.name);
    const types = parse(model, { sourceType: 'module', plugins: ['typescript'] })
        .program.body.filter((node) => node.type === 'ExportNamedDeclaration')
        .map((node) => node.declaration)
        .filter(
            (node) =>
                node?.id?.name === typeName &&
                ['TSTypeAliasDeclaration', 'TSInterfaceDeclaration'].includes(node.type),
        );
    const members = types.length === 1 && (types[0].typeAnnotation?.members || types[0].body?.body);
    const field = (members || [])
        .filter(
            (node) =>
                node.type === 'TSPropertySignature' &&
                !node.computed &&
                node.key.type === 'Identifier' &&
                node.typeAnnotation?.typeAnnotation.type === 'TSStringKeyword',
        )
        .map((node) => node.key.name);
    for (const names of [operation, field]) {
        if (!names.length || names.length !== new Set(names).size)
            throw Error('Missing or ambiguous declarations');
        names.sort();
    }
    return { operation, field };
}

module.exports = { structuredText, validateBindings, bindingChoices };
