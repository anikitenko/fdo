import {isDeepStrictEqual} from "node:util";

export function mergeVerifiedAssistantRecord(records, id, expected, patch, label = "Ollama assistant") {
    const matches = typeof id === "object" && id !== null
        ? record => id.id ? record.id === id.id : !record.id && record.name === id.name && record.provider === id.provider
        : record => record.id === id;
    const current = records.find(matches);
    if (!current) {
        throw new Error(`${label} no longer exists.`);
    }
    if (!isDeepStrictEqual(current, expected)) {
        throw new Error(`${label} was changed while the update was in progress.`);
    }
    return records.map(record => matches(record) ? {...record, ...patch} : record);
}
