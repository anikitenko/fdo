const {parentPort, workerData} = require('node:worker_threads');
const {openCodingMemoryDatabase} = require('./codingMemoryDatabase.cjs');

try {
    const database = openCodingMemoryDatabase(workerData.filename);
    const timer = setInterval(() => {
        try { database.execute('prune'); } catch { /* Retry on the next access. */ }
    }, 3600000);
    parentPort.on('message', ({id, operation, value}) => {
        try {
            if (operation === 'close') {
                clearInterval(timer);
                database.close();
                parentPort.postMessage({id, result: true});
                parentPort.close();
            } else parentPort.postMessage({id, result: database.execute(operation, value)});
        } catch {
            parentPort.postMessage({id, error: 'Coding memory storage unavailable'});
        }
    });
} catch {
    parentPort.postMessage({fatal: true, error: 'Coding memory storage unavailable'});
    parentPort.close();
}
