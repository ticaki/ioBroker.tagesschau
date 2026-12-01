/*
 * Created with @iobroker/create-adapter v2.6.5
 */

// The adapter-core module gives you access to the core ioBroker functions
// you need to create an adapter
import * as utils from '@iobroker/adapter-core';
import type { NewsEntity, responseType, videosType } from './lib/types-d';
import { Library } from './lib/library';
import { scrollTo } from './lib/scroll';
import * as definition from './lib/definition';
import axios from 'axios';
axios.defaults.timeout = 10000;

// longest delay a node.js timer can handle
const MAX_TIMER_MINUTES = Math.floor(0x7fffffff / 60000);
const MAX_TIMER_SECONDS = Math.floor(0x7fffffff / 1000);

// overridable so that the integration tests can use a local mock server
const API_BASE = process.env.TAGESSCHAU_API_BASE || 'https://www.tagesschau.de/api2u';

// Load your modules here, e.g.:
// import * as fs from "node:fs";

class Tagesschau extends utils.Adapter {
    public library: Library;
    private additionalConfig: { allTags: string[] } = { allTags: [] };
    private updateTimeout: ioBroker.Timeout | undefined = undefined;
    private topics = [
        'inland',
        'ausland',
        'wirtschaft',
        'sport',
        'video',
        'investigativ',
        'wissen',
    ] as (keyof typeof this.config)[];
    private regions = '';

    // true at start, so that the first failing request is logged
    private isOnline = true;
    private warnedNotReachable = false;
    private receivedNews: { [key: string]: NewsEntity[] } = {};

    private scrollIntervals: { [key: string]: ioBroker.Interval | undefined } = {};

    private homepageTimeout: ioBroker.Timeout | undefined = undefined;
    public constructor(options: Partial<utils.AdapterOptions> = {}) {
        super({
            ...options,
            name: 'tagesschau',
        });
        this.library = new Library(this);
        this.on('ready', this.onReady.bind(this));
        this.on('stateChange', this.onStateChange.bind(this));
        // this.on('objectChange', this.onObjectChange.bind(this));
        this.on('message', this.onMessage.bind(this));
        this.on('unload', this.onUnload.bind(this));
    }

    /**
     * Is called when databases are connected and adapter received configuration.....
     */
    private async onReady(): Promise<void> {
        // 1=Baden-Württemberg, 2=Bayern, 3=Berlin, 4=Brandenburg, 5=Bremen, 6=Hamburg, 7=Hessen, 8=Mecklenburg-Vorpommern, 9=Niedersachsen, 10=Nordrhein-Westfalen, 11=Rheinland-Pfalz, 12=Saarland, 13=Sachsen, 14=Sachsen-Anhalt, 15=Schleswig-Holstein, 16=Thüringen
        //  inland, ausland, wirtschaft, sport, video, investigativ, wissen.
        this.log.info(
            'Thanks for using this adapter. I hope you enjoy it! We not in hurry so please give me some time to get the news.',
        );
        await this.library.init();
        await this.library.initStates(await this.getStatesAsync('*'));
        await this.delay(500);
        // Breaking News Homepage Datenpunkte anlegen
        await this.library.writedp(`breakingNewsHomepageCount`, 0, definition.genericStateObjects.breakingNewsCount);
        const homepageData: { news?: any[]; newsCount: number } = { newsCount: 0, news: [] };
        await this.library.writeFromJson(
            `news.breakingNewsHomepage`,
            `news.breakingNewsHomepage`,
            definition.statesObjects,
            homepageData,
            true,
            true,
        );

        const maxRegions = 16;
        const interval = this.config.interval * 60000;
        this.config.interval =
            (typeof this.config.interval !== 'number' ||
            this.config.interval < 5 ||
            this.config.interval > MAX_TIMER_MINUTES
                ? 30
                : this.config.interval) * 60000;
        const changed = interval !== this.config.interval;
        this.log.info(
            `${changed ? 'I' : 'You'} set the refresh interval to ${this.config.interval / 60000} minutes. ${changed ? 'Sorry, we have rules here!' : 'I am happy with that.'}`,
        );

        await this.extendForeignObjectAsync(this.namespace, {
            type: 'meta',
            common: { name: { en: 'Tagesschau Instance', de: 'Tagesschau Instanz' }, type: 'meta.folder' },
            native: {},
        });

        for (let i = 1; i <= maxRegions; i++) {
            const k = `L${i.toString()}` as keyof typeof this.config;
            this.regions += this.config[k] === true ? (this.regions ? ',' : '') + i : '';
        }
        if (this.regions.length === 0 && this.config.newsEnabled) {
            this.log.error('No regions selected! Adapter paused!');
            return;
        }

        if (!this.config.maxEntries) {
            this.config.maxEntries = 20;
        }
        if (!this.config.videosEnabled && !this.config.newsEnabled) {
            this.log.error('Neither news nor video news activated! Adapter paused!');
            return;
        }
        const topics = [
            'inland',
            'ausland',
            'wirtschaft',
            'sport',
            'video',
            'investigativ',
            'wissen',
        ] as (keyof typeof this.config)[];
        this.topics = topics.filter(topic => this.config[topic] === true);
        if (this.topics.length === 0 && this.config.newsEnabled) {
            this.log.error('No topics selected! Adapter paused!');
            return;
        }
        for (const topic of this.topics) {
            await this.library.writedp(
                `news.${topic}`,
                undefined,
                // @ts-expect-error
                definition.statesObjects.news[topic]._channel,
            );
            await this.library.writedp(
                `news.${topic}.controls.firstNewsAt`,
                0,
                definition.genericStateObjects.firstNewsAt,
            );
            await this.library.writedp(
                `news.${topic}.controls.scrollStep`,
                5,
                definition.genericStateObjects.scrollStep,
                true,
                true,
            );
            await this.library.writedp(
                `news.${topic}.controls.scrollForward`,
                false,
                definition.genericStateObjects.scrollForward,
            );
            await this.library.writedp(
                `news.${topic}.controls.scrollBackward`,
                false,
                definition.genericStateObjects.scrollBackward,
            );
            await this.library.writedp(
                `news.${topic}.controls.autoScrollEnabled`,
                false,
                definition.genericStateObjects.autoScrollEnabled,
                true,
                true,
            );
            await this.library.writedp(
                `news.${topic}.controls.autoScrollInterval`,
                30,
                definition.genericStateObjects.autoScrollInterval,
                true,
                true,
            );
            // older versions overwrote the settings with -1 while news were disabled
            const step = this.library.readdb(`news.${topic}.controls.scrollStep`)?.val;
            if (typeof step !== 'number' || step < 0) {
                await this.library.writedp(
                    `news.${topic}.controls.scrollStep`,
                    5,
                    definition.genericStateObjects.scrollStep,
                );
            }
            const seconds = this.library.readdb(`news.${topic}.controls.autoScrollInterval`)?.val;
            if (typeof seconds !== 'number' || seconds < 2) {
                await this.library.writedp(
                    `news.${topic}.controls.autoScrollInterval`,
                    30,
                    definition.genericStateObjects.autoScrollInterval,
                );
            }
            await this.subscribeStatesAsync(`news.${topic}.controls.*`);
        }

        await this.updateScrollIntervals(null, undefined);

        // get all tags
        const obj = await this.getForeignObjectAsync(this.namespace);
        if (obj && obj.native && obj.native.additionalConfig) {
            this.additionalConfig = { allTags: [], ...obj.native.additionalConfig };
        }

        // check selected tags
        if (!this.config.selectedTags) {
            this.config.selectedTags = [];
        }
        this.updateSelectedTags();
        this.log.debug(`Selected Tags: ${JSON.stringify(this.config.selectedTags)}`);

        await this.library.writedp(`breakingNewsCount`, 0, definition.genericStateObjects.breakingNewsCount);
        const data: { news?: [NewsEntity, NewsEntity, NewsEntity, NewsEntity, NewsEntity]; newsCount: number } = {
            newsCount: 0,
            news: [
                definition.newsDefault,
                definition.newsDefault,
                definition.newsDefault,
                definition.newsDefault,
                definition.newsDefault,
            ],
        };
        await this.library.writeFromJson(
            `news.breakingNews`,
            `news.breakingNews`,
            definition.statesObjects,
            data,
            true,
            true,
        );

        // start working

        if (this.config.newsEnabled) {
            await this.updateNews();
        } else {
            await this.library.garbageColleting(`news.`, 60000, false);
        }
        if (this.config.videosEnabled) {
            await this.updateVideos();
        } else {
            await this.library.garbageColleting(`videos.`, 60000, false);
        }
        this.update();

        this.log.debug(`Breaking News!`);
        await this.updateHomepageBreakingNews();

        this.log.info('Initialize stuff completed and new news are available. Old ones too. No more text for now on.');
    }

    update(): void {
        this.updateTimeout = this.setTimeout(async () => {
            this.updateSelectedTags();
            if (this.config.newsEnabled) {
                await this.updateNews();
            }
            if (this.config.videosEnabled) {
                await this.updateVideos();
            }
            this.update();
        }, this.config.interval);
    }

    async updateHomepageBreakingNews(): Promise<void> {
        try {
            const url = `${API_BASE}/homepage`;
            const response = await axios.get(url, {
                headers: { 'User-Agent': 'ioBroker', accept: 'application/json' },
            });
            if (response.status === 200 && response.data) {
                const homepage = response.data as responseType;
                let breakingNews: NewsEntity[] = [];
                if (homepage.news) {
                    breakingNews = breakingNews.concat(homepage.news.filter((n: any) => n.breakingNews === true));
                }
                if (homepage.regional) {
                    breakingNews = breakingNews.concat(homepage.regional.filter((n: any) => n.breakingNews === true));
                }
                await this.library.writedp(
                    `breakingNewsHomepageCount`,
                    breakingNews.length,
                    definition.genericStateObjects.breakingNewsCount,
                    undefined,
                    undefined,
                    undefined,
                    true,
                );
                await this.library.writeFromJson(
                    `news.breakingNewsHomepage`,
                    `news.breakingNewsHomepage`,
                    definition.statesObjects,
                    { news: breakingNews, newsCount: breakingNews.length },
                    true,
                    true,
                );
                await this.writeNews({ news: breakingNews }, 'breakingNewsHomepage', breakingNews.length);
                if (this.warnedNotReachable) {
                    this.log.info('Tagesschau homepage API reachable again.');
                    this.warnedNotReachable = false;
                }
            }
        } catch (e) {
            if (this.warnedNotReachable === false) {
                this.log.warn(`Could not reach Tagesschau homepage API: ${e instanceof Error ? e.message : String(e)}`);
                this.warnedNotReachable = true;
            }
        }
        this.homepageTimeout = this.setTimeout(async () => this.updateHomepageBreakingNews(), 5 * 60000);
    }

    updateSelectedTags(): void {
        const selectedUserTags = this.config.selectedUserTags || [];
        for (let index = 0; index < selectedUserTags.length; index++) {
            let tempTags: typeof this.config.selectedTags = [];
            if (selectedUserTags[index].startsWith('*') || selectedUserTags[index].endsWith('*')) {
                if (selectedUserTags[index].endsWith('*') && selectedUserTags[index].startsWith('*')) {
                    tempTags = this.additionalConfig.allTags.filter(tag =>
                        tag.includes(selectedUserTags[index].slice(1, -1)),
                    );
                } else if (selectedUserTags[index].startsWith('*')) {
                    tempTags = this.additionalConfig.allTags.filter(tag =>
                        tag.endsWith(selectedUserTags[index].slice(1)),
                    );
                } else if (selectedUserTags[index].endsWith('*')) {
                    tempTags = this.additionalConfig.allTags.filter(tag =>
                        tag.startsWith(selectedUserTags[index].slice(0, -1)),
                    );
                }
            } else {
                tempTags = [selectedUserTags[index]];
            }
            if (tempTags.length > 0) {
                this.config.selectedTags = this.config.selectedTags.concat(tempTags);
            }
        }
        this.config.selectedTags = this.config.selectedTags.filter(
            (tag, index) => this.config.selectedTags.indexOf(tag) === index,
        );
        this.config.selectedTags = this.config.selectedTags.filter(tag => !tag.startsWith('*') && !tag.endsWith('*'));
    }
    /**
     * update news from tagesschau..
     */
    async updateNews(): Promise<void> {
        const bnews: NewsEntity[] = [];
        await this.library.writedp(
            `news`,
            undefined,
            definition.statesObjects[`news` as keyof definition.statesObjectsType]._channel,
        );
        try {
            for (const topic of this.topics) {
                const url = `${API_BASE}/news/?regions=${this.regions}&ressort=${topic}`;
                this.log.debug(`News URL for ${topic}: ${url}`);
                const response = await axios.get(url, { headers: { accept: 'application/json' } });
                const start = new Date().getTime();
                this.log.debug(`Response status for ${topic}: ${response.status}`);
                if (response.status === 200 && response.data) {
                    //this.log.debug(`Response: ${JSON.stringify(response.data)}`);
                    this.isOnline = true;
                    const data = response.data as responseType;
                    this.log.debug(`Received ${data.news ? data.news.length : 0} news items for ${topic}`);
                    if (data.regional) {
                        data.regional.forEach(news => {
                            news.regional = true;
                        });
                        data.news = data.news ? data.news.concat(data.regional) : data.regional;
                    }
                    if (data.news) {
                        for (const news of data.news) {
                            if (news.tags) {
                                for (const tag of news.tags) {
                                    if (!(this.additionalConfig.allTags || []).includes(tag.tag)) {
                                        this.additionalConfig.allTags.push(tag.tag);
                                    }
                                }
                            }
                            // a story can be part of several topics
                            if (news.breakingNews && !bnews.some(n => n.sophoraId === news.sophoraId)) {
                                news.jsDate = new Date(news.date).getTime();
                                bnews.push(news);
                            }
                        }
                        // tags that were just received can match a wildcard
                        this.updateSelectedTags();
                        if (this.config.selectedTags && this.config.selectedTags.length !== 0) {
                            data.news = data.news.filter(
                                news => news.tags && news.tags.some(tag => this.config.selectedTags.includes(tag.tag)),
                            );
                        }
                        this.receivedNews[topic] = data.news;
                        // keep the position the user has scrolled to
                        const position = Number(this.library.readdb(`news.${topic}.controls.firstNewsAt`)?.val) || 0;
                        const total = data.news.length;
                        const view = scrollTo(data.news, position, this.config.maxEntries);
                        data.news = view.items;
                        await this.writeNews(data, topic, total);
                        if (view.position !== position) {
                            await this.confirm(
                                `news.${topic}.controls.firstNewsAt`,
                                view.position,
                                definition.genericStateObjects.firstNewsAt,
                            );
                        }
                    }
                } else {
                    this.receivedNews[topic] = [];
                    await this.library.garbageColleting(`news.${topic}.`, 60000, false);
                    this.log.warn(`Response status: ${response.status} response statusText: ${response.statusText}`);
                }
                this.log.debug(`Time to write ${topic}: ${new Date().getTime() - start}`);
                await this.delay(50);
            }
            const obj = await this.getForeignObjectAsync(this.namespace);
            if (obj) {
                obj.native = obj.native || {};
                obj.native.additionalConfig = this.additionalConfig;
                await this.setForeignObject(this.namespace, obj);
            }
            await this.library.writedp(
                `breakingNewsCount`,
                bnews.length,
                definition.genericStateObjects.breakingNewsCount,
            );
            await this.writeNews({ news: bnews }, 'breakingNews', undefined);
        } catch (e) {
            if (this.isOnline) {
                this.log.error(`Error: ${e as string}`);
            }
            this.isOnline = false;
        }
    }

    /**
     * write news to states
     *
     * @param data news data
     * @param data.news news
     * @param data.newsCount news count
     * @param topic topic
     * @param totalNews total news.
     */
    async writeNews(
        data: { news?: NewsEntity[] | null; newsCount?: number },
        topic: string,
        totalNews: number | undefined,
    ): Promise<void> {
        if (!data.news) {
            return;
        }
        data.news = data.news.slice(0, this.config.maxEntries);
        data.newsCount = data.news.length;
        for (const news of data.news) {
            for (const key of definition.filterPartOfNews) {
                const k = key as keyof NewsEntity;
                delete news[k];
            }
            if (news.date) {
                news.jsDate = new Date(news.date).getTime();
            }

            //this.log.debug(`News: ${JSON.stringify(news)}`);
        }
        // At this point we sure that the data is valid!
        const start = Date.now();
        await this.library.writeFromJson(`news.${topic}`, `news.${topic}`, definition.statesObjects, data, true);
        await this.library.writedp(`news.lastUpdate`, new Date().getTime(), definition.genericStateObjects.lastUpdate);
        if (totalNews !== undefined) {
            await this.library.writedp(
                `news.${topic}.totalNewsCount`,
                totalNews,
                definition.genericStateObjects.totalNewsCount,
            );
        }
        // 10 ms reserve, the offset is applied a little later than it is calculated
        // reset everything not written above: unused entries and fields the current news do not have
        await this.library.garbageColleting(`news.${topic}.news.`, Date.now() - start + 10, false);
        for (let i = data.news.length; i < this.config.maxEntries; i++) {
            await this.library.writedp(
                `news.${topic}.news.${String(i).padStart(2, '0')}`,
                undefined,
                definition.newsChannel.news._array,
                undefined,
                undefined,
                true,
            );
        }
    }

    /**
     * update videos from tagesschau..
     */
    async updateVideos(): Promise<void> {
        await this.library.writedp(`videos`, undefined, definition.statesObjects.videos._channel);
        const url = `${API_BASE}/channels`;
        this.log.debug(`Videos URL: ${url}`);
        try {
            const response = await axios.get(url, { headers: { accept: 'application/json' } });
            if (response.status === 200 && response.data) {
                //this.log.debug(`Response: ${JSON.stringify(response.data)}`);
                this.isOnline = true;

                // always the same order of videos
                const data = response.data as videosType;

                const titlesSort: { pti?: string }[] = [
                    {
                        pti: 'tagesschau24_im_Livestream',
                    },
                    {
                        pti: 'tagesschau_in_100_Sekunden',
                    },
                    {
                        pti: 'tagesschau',
                    },
                    {
                        pti: 'tagesschau',
                    },
                    {
                        pti: 'tagesthemen',
                    },
                    {
                        pti: 'tagesschau_in_Einfacher_Sprache',
                    },
                    {
                        pti: 'tagesschau_mit_Gebaerdensprache',
                    },
                    {
                        pti: 'tagesschau_vor_20_Jahren',
                    },
                ];

                const newChannel: videosType['channels'] = [];
                for (let i = 0; i < titlesSort.length; i++) {
                    const index = data.channels.findIndex(c => {
                        const element = titlesSort[i];
                        return c && c.tracking && c.tracking[0] && c.tracking[0].pti === element.pti;
                    });
                    if (index === -1) {
                        newChannel[i] = undefined;
                    } else {
                        newChannel[i] = data.channels[index];
                        data.channels[index] = undefined;
                    }
                }

                // unknown videos
                for (const news of data.channels) {
                    if (news) {
                        newChannel.push(news);
                    }
                }
                data.channels = newChannel.slice(0, this.config.maxEntries);
                for (const news of data.channels) {
                    if (!news) {
                        continue;
                    }
                    if (news.date) {
                        news.jsDate = new Date(news.date).getTime();
                    }
                    if (news.tracking) {
                        news.length = 0;
                        for (const t of news.tracking) {
                            news.length = t.length ? t.length : news.length;
                        }
                        delete news.tracking;
                    }
                }

                const start = Date.now();
                await this.library.writeFromJson(`videos`, `videos`, definition.statesObjects, data, true);
                await this.library.garbageColleting(`videos.channels.`, Date.now() - start + 10, false);
                await this.library.writedp(
                    'videos.lastUpdate',
                    new Date().getTime(),
                    definition.genericStateObjects.lastUpdate,
                );
            }
        } catch (e) {
            if (this.isOnline) {
                this.log.error(`Error: ${e as string}`);
            }
            this.isOnline = false;
        }
    }

    /**
     * Updates the scroll intervals for news topics.
     *
     * This function enables or disables the auto-scroll feature for a specific topic
     * and updates the scroll intervals for all topics. If a topic is provided, it will
     * specifically update the scroll interval for that topic. If no topic is provided,
     * it will update the scroll intervals for all topics.
     *
     * @param topic - The news topic to update. If null, all topics will be updated.
     * @param [val] - The value to set for the auto-scroll feature. If undefined, the current value will be used.
     * @returns A promise that resolves when the update is complete.
     */
    async updateScrollIntervals(topic: string | null, val?: boolean): Promise<void> {
        if (topic !== null && val !== undefined) {
            await this.library.writedp(
                `news.${topic}.controls.autoScrollEnabled`,
                val,
                definition.genericStateObjects.autoScrollEnabled,
                true,
                false,
                false,
                true,
            );
        }

        for (const t of this.topics) {
            if (topic !== null && t !== topic) {
                continue;
            }
            if (this.scrollIntervals[t]) {
                this.clearInterval(this.scrollIntervals[t]);
                this.scrollIntervals[t] = undefined;
            }
            if (this.config.newsEnabled && this.library.readdb(`news.${t}.controls.autoScrollEnabled`)?.val) {
                this.scrollIntervals[t] = this.setInterval(
                    async () => {
                        await this.onStateChange(`${this.namespace}.news.${t}.controls.scrollForward`, {
                            val: true,
                            ack: false,
                            ts: new Date().getTime(),
                            lc: new Date().getTime(),
                            from: this.namespace,
                        });
                    },
                    ((this.library.readdb(`news.${t}.controls.autoScrollInterval`) || { val: 30 }).val as number) *
                        1000,
                );
            }
        }
    }

    /**
     * Is called when adapter receives a message
     *
     * @param obj The message object
     */
    private onMessage(obj: ioBroker.Message): void {
        if (typeof obj === 'object' && obj.message) {
            if (obj.command === 'selectNewsTags') {
                const json = this.additionalConfig.allTags.map(tag => {
                    const r = { value: '', label: '' };
                    r.value = tag;
                    r.label = tag;
                    return r;
                });
                json.sort((a, b) => (a.label > b.label ? 1 : -1));
                this.sendTo(obj.from, obj.command, json, obj.callback);
                return;
            }

            if (obj.callback) {
                this.sendTo(obj.from, obj.command, 'Message received', obj.callback);
            }
        }
    }

    /**
     * Confirm a user input. Always written, because the library does not know the value the user has set.
     *
     * @param id state id without namespace
     * @param val value to confirm
     * @param obj object definition
     */
    private async confirm(id: string, val: ioBroker.StateValue, obj: ioBroker.StateObject): Promise<void> {
        await this.library.writedp(id, val, obj, true, false, false, true);
    }

    async onStateChange(id: string, state: ioBroker.State | null | undefined): Promise<void> {
        if (!state || state.ack) {
            return;
        }
        const parts = id.split('.');
        if (parts.length !== 6) {
            return;
        }
        const topic = parts[3];
        // remove namespace
        const ownId = parts.slice(2).join('.');
        // remove namespace and command
        const ownPath = parts.slice(2, -1).join('.');
        switch (parts[5] as keyof typeof definition.genericStateObjects) {
            case 'scrollStep': {
                await this.confirm(
                    ownId,
                    Math.max(0, Number(state.val) || 0),
                    definition.genericStateObjects.scrollStep,
                );
                break;
            }
            case 'scrollForward':
            case 'scrollBackward': {
                if (parts[5] === 'scrollForward') {
                    await this.confirm(ownId, false, definition.genericStateObjects.scrollForward);
                    state.val =
                        (((this.library.readdb(`${ownPath}.firstNewsAt`) || {}).val as number) || 0) +
                        (((this.library.readdb(`${ownPath}.scrollStep`) || {}).val as number) || 0);
                } else {
                    await this.confirm(ownId, false, definition.genericStateObjects.scrollBackward);
                    state.val =
                        (((this.library.readdb(`${ownPath}.firstNewsAt`) || {}).val as number) || 0) -
                        (((this.library.readdb(`${ownPath}.scrollStep`) || {}).val as number) || 0);
                }
            }
            // eslint-disable-next-line no-fallthrough
            case 'firstNewsAt': {
                // Is user input a number?
                if (typeof state.val !== 'number') {
                    if (typeof state.val === 'string') {
                        try {
                            state.val = parseInt(state.val);
                            if (isNaN(state.val)) {
                                throw new Error('Invalid number');
                            }
                        } catch {
                            this.log.error(`Failed to parse state value. Number expected`);
                            return;
                        }
                    } else {
                        this.log.error(`Invalid state value. Number expected`);
                        return;
                    }
                }
                let news = this.receivedNews[topic];
                if (news && news.length > 0) {
                    // is the number in the range of the news?
                    news = this.library.cloneGenericObject(news) as NewsEntity[];
                    const view = scrollTo(news, state.val, this.config.maxEntries);
                    state.val = view.position;
                    news = view.items;
                    await this.writeNews({ news: news, newsCount: news.length }, topic, undefined);
                    await this.confirm(
                        `news.${topic}.controls.firstNewsAt`,
                        state.val,
                        definition.genericStateObjects.firstNewsAt,
                    );
                }
                break;
            }
            case 'autoScrollInterval': {
                await this.confirm(
                    ownId,
                    Math.min(Math.max(2, Number(state.val) || 0), MAX_TIMER_SECONDS),
                    definition.genericStateObjects.autoScrollInterval,
                );
                await this.updateScrollIntervals(topic, undefined);
                break;
            }
            case 'autoScrollEnabled': {
                await this.updateScrollIntervals(topic, !!state.val);
                break;
            }
            default: {
                this.log.error(`Why we are here? Report to developer: Command not processed! state: ${id}`);
                break;
            }
        }
    }

    /**
     * Is called when adapter shuts down - callback has to be called under any circumstances!
     *
     * @param callback Callback function
     */
    private onUnload(callback: () => void): void {
        try {
            this.log.info(
                'Thanks for using this adapter. I hope you enjoyed it. I will stop now and clean up my stuff.',
            );
            if (this.updateTimeout) {
                this.clearTimeout(this.updateTimeout);
            }
            if (this.homepageTimeout) {
                this.clearTimeout(this.homepageTimeout);
            }
            for (const t in this.scrollIntervals) {
                if (this.scrollIntervals[t]) {
                    this.clearInterval(this.scrollIntervals[t]);
                }
            }
            callback();
        } catch {
            callback();
        }
    }
}

if (require.main !== module) {
    // Export the constructor in compact mode
    module.exports = (options: Partial<utils.AdapterOptions> | undefined) => new Tagesschau(options);
} else {
    // otherwise start the instance directly
    (() => new Tagesschau())();
}

export = Tagesschau;
