'use strict';

/**
 * Local mock of the tagesschau API. @iobroker/testing runs the adapter in a separate process, so mocking
 * axios inside the mocha process has no effect. The adapter is pointed to this server by TAGESSCHAU_API_BASE.
 */
const http = require('node:http');

const story = (topic, i) => ({
    sophoraId: `${topic}-${i}`,
    externalId: `${topic}-ext-${i}`,
    title: `${topic} ${i}`,
    date: new Date(Date.UTC(2026, 0, 1, 0, i % 60)).toISOString(),
    // the first story has more tags and a firstSentence, all others do not
    tags: (i === 0 ? ['a', 'b', 'c'] : ['a']).map(tag => ({ tag })),
    ...(i === 0 ? { firstSentence: 'only in story 0' } : {}),
    shareURL: `https://example.invalid/${topic}/${i}`,
    breakingNews: i === 0,
    ressort: topic,
    type: 'story',
});

const video = (pti, extra = {}) => ({
    sophoraId: pti,
    title: pti,
    // the length is not in the last tracking entry
    tracking: [{ pti }, { length: '136' }, { type: 'x' }],
    streams: { h264s: `https://example.invalid/${pti}` },
    type: 'video',
    ...extra,
});

const counts = { inland: 120, ausland: 3 };

function startMockServer() {
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://localhost');
        let body;
        if (url.pathname === '/news/') {
            const topic = url.searchParams.get('ressort');
            body = { news: Array.from({ length: counts[topic] || 0 }, (_, i) => story(topic, i)), type: 'news page' };
            if (topic === 'ausland') {
                // the same story is delivered for several topics
                body.news.push(story('inland', 0));
            }
        } else if (url.pathname === '/homepage') {
            body = { news: [story('homepage', 0), story('homepage', 1)], regional: [], type: 'news' };
        } else if (url.pathname === '/channels') {
            // the livestream is not the first one
            body = {
                channels: [video('tagesschau_in_100_Sekunden'), video('tagesschau24_im_Livestream')],
                type: 'channels',
            };
        } else {
            res.writeHead(404).end();
            return;
        }
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    });
    return new Promise(resolve =>
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = address && typeof address === 'object' ? address.port : 0;
            resolve({ url: `http://127.0.0.1:${port}`, close: () => server.close() });
        }),
    );
}

module.exports = { startMockServer };
