import {MAX_REFERENCE_BYTES, sizeOf} from '../../../utils/ai/gateway/messageContext';

// Read just the document body, excluding embedded files, external references,
// macros, annotations and archive paths. Stop on expanded bytes, not ZIP sizes.
async function officeBody(file) {
    const {Unzip, UnzipInflate} = await import('fflate');
    const target = /\.docx$/i.test(file.name) ? 'word/document.xml' : 'content.xml';
    const max = 8 * 1024 * 1024;
    let length = 0, complete = false;
    const chunks = [];
    const zip = new Unzip(entry => {
        if (entry.name !== target) return;
        if (chunks.length || entry.originalSize > max) throw new Error('Document body is too large or ambiguous.');
        entry.ondata = (error, chunk, final) => {
            if (error) throw new Error('Cannot extract this document.');
            length += chunk.length;
            if (length > max) throw new Error('The expanded document exceeds 8 MB.');
            chunks.push(chunk);
            complete = final;
        };
        entry.start();
    });
    zip.register(UnzipInflate);
    const data = new Uint8Array(await file.arrayBuffer());
    for (let start = 0; start < data.length; start += 4096) {
        zip.push(data.subarray(start, start + 4096), start + 4096 >= data.length);
    }
    if (!complete) throw new Error('Cannot read this document. Export it as plain text.');
    const xml = await new Blob(chunks).text();
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Unsupported document declaration.');
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('Invalid document body.');
    const lines = Array.from(doc.getElementsByTagNameNS('*', 'p'), p => p.textContent);
    return lines.join('\n');
}

async function pdfContent(file, pageNumber) {
    const pdf = await import('pdfjs-dist/build/pdf.mjs');
    pdf.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).href;
    const loading = pdf.getDocument({data: new Uint8Array(await file.arrayBuffer()), useWorkerFetch: false,
        useWasm: false, isEvalSupported: false, maxImageSize: 16777216, disableFontFace: true});
    try {
        const document = await loading.promise;
        if (pageNumber) {
            if (pageNumber > document.numPages) throw new Error('Choose a page from 1 to ' + document.numPages + '.');
            const page = await document.getPage(pageNumber);
            const {width, height} = page.getViewport({scale: 1});
            const viewport = page.getViewport({scale: Math.min(2, 2048 / Math.max(width, height))});
            const canvas = window.document.createElement('canvas');
            canvas.width = Math.ceil(viewport.width);
            canvas.height = Math.ceil(viewport.height);
            await page.render({canvas, viewport}).promise;
            return {name: file.name + ' · Page ' + pageNumber, preview: canvas.toDataURL('image/png')};
        }
        const pages = [];
        let bytes = 0;
        for (let i = 1; i <= document.numPages; i++) {
            const page = await document.getPage(i);
            const {items} = await page.getTextContent();
            const text = items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join('').trim();
            page.cleanup();
            if (!text) throw new Error('Page ' + i + ' has no readable text. Choose a page image or provide a transcript.');
            const block = 'Page ' + i + '\n' + text;
            bytes += sizeOf(block);
            if (bytes > MAX_REFERENCE_BYTES) throw new Error('PDF text exceeds 256 KB. Choose an excerpt or page image.');
            pages.push(block);
        }
        return pages.join('\n\n');
    } finally { await loading.destroy(); }
}

export async function importDocument(file, pageNumber) {
    if (file.size > 16 * 1024 * 1024) throw new Error('Choose a document under 16 MB.');
    const content = /\.pdf$/i.test(file.name) ? await pdfContent(file, pageNumber) : await officeBody(file);
    if (typeof content !== 'string') return content;
    if (!content.trim()) throw new Error('No readable paragraphs. Export a text copy or choose a PDF page image.');
    return {type: 'attachment', name: file.name + '.txt', content};
}

function videoMediaType(file) {
    if (/\.webm$/i.test(file.name)) return 'video/webm';
    if (/\.mov$/i.test(file.name)) return 'video/quicktime';
    return 'video/mp4';
}

// Decode a developer-selected still locally. No file URL or audio crosses IPC.
export async function videoFrame(file, seconds) {
    const video = document.createElement('video');
    video.muted = true;
    // Mint the object URL from a typed media copy. The original File can carry
    // a non-video type, and Chromium will not decode a File assigned to srcObject.
    const src = URL.createObjectURL(new Blob([file], {type: videoMediaType(file)}));
    if (typeof src !== 'string' || !src.startsWith('blob:')) {
        URL.revokeObjectURL(src);
        throw new Error('Cannot decode this video. Attach a screenshot or transcript.');
    }
    const wait = type => new Promise((resolve, reject) => {
        const finish = error => {
            clearTimeout(timer);
            video.onerror = video['on' + type] = null;
            if (error) reject(new Error('Cannot decode this video. Attach a screenshot or transcript.'));
            else resolve();
        };
        const timer = setTimeout(() => finish(true), 15000);
        video.onerror = () => finish(true);
        video['on' + type] = () => finish(false);
    });
    try {
        const ready = wait('loadeddata');
        video.src = src;
        await ready;
        if (seconds >= video.duration) throw new Error('Choose a time within the video.');
        if (seconds > 0) {
            const seek = wait('seeked');
            video.currentTime = seconds;
            await seek;
        }
        const scale = Math.min(1, 2048 / Math.max(video.videoWidth, video.videoHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(video.videoWidth * scale);
        canvas.height = Math.ceil(video.videoHeight * scale);
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        return {name: file.name + ' · ' + seconds + 's', preview: canvas.toDataURL('image/png')};
    } finally {
        video.removeAttribute('src');
        video.load();
        URL.revokeObjectURL(src);
    }
}
