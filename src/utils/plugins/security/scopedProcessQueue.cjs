class ScopedProcessQueue {
    constructor() { this.clear(); }
    push(packet) {
        if (packet.type === 'terminal') {this.terminal = packet; return;}
        this.data.push(packet);
        this.bytes += packet.data.length;
        while (this.bytes > 131072 || this.data.length > 256) {
            const lost = this.data.shift();
            this.bytes -= lost.data.length;
            const gap = this.gaps.get(lost.stream) || {
                type: 'gap', sessionId: lost.sessionId, stream: lost.stream,
                fromSequence: lost.sequence, toSequence: lost.sequence, droppedBytes: 0,
            };
            gap.toSequence = lost.sequence;
            gap.droppedBytes += lost.data.length;
            this.gaps.set(lost.stream, gap);
        }
    }
    shift() {
        const stream = this.gaps.keys().next().value;
        if (stream) {const gap = this.gaps.get(stream); this.gaps.delete(stream); return gap;}
        const packet = this.data.shift();
        if (packet) {
            this.bytes -= packet.data.length;
            const {data, ...metadata} = packet;
            return {...metadata, dataBase64: data.toString('base64')};
        }
        const terminal = this.terminal;
        this.terminal = undefined;
        return terminal;
    }
    clear() { this.data = []; this.gaps = new Map(); this.bytes = 0; this.terminal = undefined; }
}
module.exports = {ScopedProcessQueue};
