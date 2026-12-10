import {isDeepStrictEqual} from "node:util";

export function mergeVerifiedAssistantRecord(records, id, expected, patch) {
    const current = records.find(record => record.id === id);
    if (!current) {
        throw new Error("Ollama assistant no longer exists.");
    }
    if (!isDeepStrictEqual(current, expected)) {
        throw new Error("Ollama assistant was changed while the update was in progress.");
    }
    return records.map(record => record.id === id ? {...record, ...patch} : record);
}
