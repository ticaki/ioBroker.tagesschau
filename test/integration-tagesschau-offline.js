'use strict';

/** Integration test against a local mock of the tagesschau API, see mock-server.js */
const path = require('node:path');
const { expect } = require('chai');
const { tests } = require('@iobroker/testing');
const { startMockServer } = require('./mock-server');

const NS = 'tagesschau.0';
const CONTROLS = 'news.inland.controls';
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

tests.integration(path.join(__dirname, '..'), {
    defineAdditionalTests({ suite }) {
        suite('tagesschau with mocked API', getHarness => {
            let harness;
            let server;

            const val = async id => (await harness.states.getStateAsync(`${NS}.${id}`))?.val;
            const ack = async id => (await harness.states.getStateAsync(`${NS}.${id}`))?.ack;
            const write = (id, value) => harness.states.setStateAsync(`${NS}.${id}`, { val: value, ack: false });
            const until = async (id, expected, timeout = 8000) => {
                const end = Date.now() + timeout;
                while (Date.now() < end && (await val(id)) !== expected) {
                    await wait(50);
                }
                expect(await val(id), id).to.equal(expected);
            };
            const start = async () => {
                await harness.startAdapterAndWait(false, { TAGESSCHAU_API_BASE: server.url });
                // the homepage is requested last
                await wait(15000);
            };

            before(async function () {
                this.timeout(120000);
                harness = getHarness();
                server = await startMockServer();
                await harness.changeAdapterConfig('tagesschau', {
                    native: { newsEnabled: true, videosEnabled: true, inland: true, ausland: true, L1: true, interval: 30, maxEntries: 110 },
                });
                await start();
            });
            after(() => server.close());

            it('writes news, also beyond entry 99', async () => {
                expect(await val('news.inland.news.00.title')).to.equal('inland 0');
                expect(await val('news.inland.news.99.title')).to.equal('inland 99');
                expect(await val('news.inland.news.100.title')).to.equal('inland 100');
                expect(await val('news.ausland.news.00.title')).to.equal('ausland 0');
            });

            it('counts a breaking news of several topics once', async () => {
                expect(await val('breakingNewsCount')).to.equal(2);
                expect(await val('breakingNewsHomepageCount')).to.equal(1);
            });

            it('keeps the livestream first and reads the video length', async () => {
                expect(await val('videos.channels.00.title')).to.equal('tagesschau24_im_Livestream');
                expect(await val('videos.channels.01.length')).to.equal(136);
            });

            it('scrolls forward and resets the button', async () => {
                await write(`${CONTROLS}.scrollForward`, true);
                await until(`${CONTROLS}.firstNewsAt`, 5);
                await until(`${CONTROLS}.scrollForward`, false);
                await until('news.inland.news.00.title', 'inland 5');
            }).timeout(20000);

            it('does not keep fields of the previous story', async () => {
                await wait(2000);
                expect(await val('news.inland.news.00.firstSentence')).to.equal('');
                expect(await val('news.inland.news.00.tags.02.tag')).to.equal('');
            }).timeout(20000);

            it('scrolls backward', async () => {
                await write(`${CONTROLS}.scrollBackward`, true);
                await until(`${CONTROLS}.firstNewsAt`, 0);
                await until('news.inland.news.00.firstSentence', 'only in story 0');
            }).timeout(20000);

            it('confirms a setting that is already set', async () => {
                await write(`${CONTROLS}.scrollStep`, 5);
                await wait(1000);
                expect(await ack(`${CONTROLS}.scrollStep`)).to.equal(true);
            }).timeout(10000);

            it('auto scrolls', async () => {
                await write(`${CONTROLS}.autoScrollInterval`, 2);
                await write(`${CONTROLS}.autoScrollEnabled`, true);
                await until(`${CONTROLS}.firstNewsAt`, 5, 10000);
                await write(`${CONTROLS}.autoScrollEnabled`, false);
                await wait(1000);
                expect(await ack(`${CONTROLS}.autoScrollEnabled`)).to.equal(true);
                expect(await val('news.inland.autoScrollEnabled')).to.equal(undefined);
            }).timeout(20000);
        });

        // A harness can start the adapter only once, so the states of a previous run are created before the start.
        for (const newsEnabled of [true, false]) {
            suite(`keeps the user settings, news ${newsEnabled ? 'enabled' : 'disabled'}`, getHarness => {
                const settings = { scrollStep: [7, 'number'], autoScrollInterval: [45, 'number'], autoScrollEnabled: [true, 'boolean'] };
                let harness;
                let server;
                before(async function () {
                    this.timeout(60000);
                    harness = getHarness();
                    server = await startMockServer();
                    for (const [key, [value, type]] of Object.entries(settings)) {
                        const id = `${NS}.${CONTROLS}.${key}`;
                        await harness.objects.setObjectAsync(id, {
                            type: 'state',
                            common: { name: key, type, role: 'state', read: true, write: true },
                            native: {},
                        });
                        // only states older than 60 s are cleaned up
                        await harness.states.setStateAsync(id, { val: value, ack: true, ts: Date.now() - 120000 });
                    }
                    await harness.changeAdapterConfig('tagesschau', {
                        native: { newsEnabled, videosEnabled: true, inland: true, L1: true, interval: 30, maxEntries: 20 },
                    });
                    await harness.startAdapterAndWait(false, { TAGESSCHAU_API_BASE: server.url });
                    await wait(8000);
                });
                after(() => server.close());

                for (const [key, [value]] of Object.entries(settings)) {
                    it(key, async () => {
                        const state = await harness.states.getStateAsync(`${NS}.${CONTROLS}.${key}`);
                        expect(state?.val).to.equal(value);
                    });
                }
            });
        }
    },
});
