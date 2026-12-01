"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var utils = __toESM(require("@iobroker/adapter-core"));
var import_library = require("./lib/library");
var import_scroll = require("./lib/scroll");
var definition = __toESM(require("./lib/definition"));
var import_axios = __toESM(require("axios"));
import_axios.default.defaults.timeout = 1e4;
const MAX_TIMER_MINUTES = Math.floor(2147483647 / 6e4);
const MAX_TIMER_SECONDS = Math.floor(2147483647 / 1e3);
const API_BASE = process.env.TAGESSCHAU_API_BASE || "https://www.tagesschau.de/api2u";
class Tagesschau extends utils.Adapter {
  library;
  additionalConfig = { allTags: [] };
  updateTimeout = void 0;
  topics = [
    "inland",
    "ausland",
    "wirtschaft",
    "sport",
    "video",
    "investigativ",
    "wissen"
  ];
  regions = "";
  // true at start, so that the first failing request is logged
  isOnline = true;
  warnedNotReachable = false;
  receivedNews = {};
  scrollIntervals = {};
  homepageTimeout = void 0;
  constructor(options = {}) {
    super({
      ...options,
      name: "tagesschau"
    });
    this.library = new import_library.Library(this);
    this.on("ready", this.onReady.bind(this));
    this.on("stateChange", this.onStateChange.bind(this));
    this.on("message", this.onMessage.bind(this));
    this.on("unload", this.onUnload.bind(this));
  }
  /**
   * Is called when databases are connected and adapter received configuration.....
   */
  async onReady() {
    var _a, _b;
    this.log.info(
      "Thanks for using this adapter. I hope you enjoy it! We not in hurry so please give me some time to get the news."
    );
    await this.library.init();
    await this.library.initStates(await this.getStatesAsync("*"));
    await this.delay(500);
    await this.library.writedp(`breakingNewsHomepageCount`, 0, definition.genericStateObjects.breakingNewsCount);
    const homepageData = { newsCount: 0, news: [] };
    await this.library.writeFromJson(
      `news.breakingNewsHomepage`,
      `news.breakingNewsHomepage`,
      definition.statesObjects,
      homepageData,
      true,
      true
    );
    const maxRegions = 16;
    const interval = this.config.interval * 6e4;
    this.config.interval = (typeof this.config.interval !== "number" || this.config.interval < 5 || this.config.interval > MAX_TIMER_MINUTES ? 30 : this.config.interval) * 6e4;
    const changed = interval !== this.config.interval;
    this.log.info(
      `${changed ? "I" : "You"} set the refresh interval to ${this.config.interval / 6e4} minutes. ${changed ? "Sorry, we have rules here!" : "I am happy with that."}`
    );
    await this.extendForeignObjectAsync(this.namespace, {
      type: "meta",
      common: { name: { en: "Tagesschau Instance", de: "Tagesschau Instanz" }, type: "meta.folder" },
      native: {}
    });
    for (let i = 1; i <= maxRegions; i++) {
      const k = `L${i.toString()}`;
      this.regions += this.config[k] === true ? (this.regions ? "," : "") + i : "";
    }
    if (this.regions.length === 0 && this.config.newsEnabled) {
      this.log.error("No regions selected! Adapter paused!");
      return;
    }
    if (!this.config.maxEntries) {
      this.config.maxEntries = 20;
    }
    if (!this.config.videosEnabled && !this.config.newsEnabled) {
      this.log.error("Neither news nor video news activated! Adapter paused!");
      return;
    }
    const topics = [
      "inland",
      "ausland",
      "wirtschaft",
      "sport",
      "video",
      "investigativ",
      "wissen"
    ];
    this.topics = topics.filter((topic) => this.config[topic] === true);
    if (this.topics.length === 0 && this.config.newsEnabled) {
      this.log.error("No topics selected! Adapter paused!");
      return;
    }
    for (const topic of this.topics) {
      await this.library.writedp(
        `news.${topic}`,
        void 0,
        // @ts-expect-error
        definition.statesObjects.news[topic]._channel
      );
      await this.library.writedp(
        `news.${topic}.controls.firstNewsAt`,
        0,
        definition.genericStateObjects.firstNewsAt
      );
      await this.library.writedp(
        `news.${topic}.controls.scrollStep`,
        5,
        definition.genericStateObjects.scrollStep,
        true,
        true
      );
      await this.library.writedp(
        `news.${topic}.controls.scrollForward`,
        false,
        definition.genericStateObjects.scrollForward
      );
      await this.library.writedp(
        `news.${topic}.controls.scrollBackward`,
        false,
        definition.genericStateObjects.scrollBackward
      );
      await this.library.writedp(
        `news.${topic}.controls.autoScrollEnabled`,
        false,
        definition.genericStateObjects.autoScrollEnabled,
        true,
        true
      );
      await this.library.writedp(
        `news.${topic}.controls.autoScrollInterval`,
        30,
        definition.genericStateObjects.autoScrollInterval,
        true,
        true
      );
      const step = (_a = this.library.readdb(`news.${topic}.controls.scrollStep`)) == null ? void 0 : _a.val;
      if (typeof step !== "number" || step < 0) {
        await this.library.writedp(
          `news.${topic}.controls.scrollStep`,
          5,
          definition.genericStateObjects.scrollStep
        );
      }
      const seconds = (_b = this.library.readdb(`news.${topic}.controls.autoScrollInterval`)) == null ? void 0 : _b.val;
      if (typeof seconds !== "number" || seconds < 2) {
        await this.library.writedp(
          `news.${topic}.controls.autoScrollInterval`,
          30,
          definition.genericStateObjects.autoScrollInterval
        );
      }
      await this.subscribeStatesAsync(`news.${topic}.controls.*`);
    }
    await this.updateScrollIntervals(null, void 0);
    const obj = await this.getForeignObjectAsync(this.namespace);
    if (obj && obj.native && obj.native.additionalConfig) {
      this.additionalConfig = { allTags: [], ...obj.native.additionalConfig };
    }
    if (!this.config.selectedTags) {
      this.config.selectedTags = [];
    }
    this.updateSelectedTags();
    this.log.debug(`Selected Tags: ${JSON.stringify(this.config.selectedTags)}`);
    await this.library.writedp(`breakingNewsCount`, 0, definition.genericStateObjects.breakingNewsCount);
    const data = {
      newsCount: 0,
      news: [
        definition.newsDefault,
        definition.newsDefault,
        definition.newsDefault,
        definition.newsDefault,
        definition.newsDefault
      ]
    };
    await this.library.writeFromJson(
      `news.breakingNews`,
      `news.breakingNews`,
      definition.statesObjects,
      data,
      true,
      true
    );
    if (this.config.newsEnabled) {
      await this.updateNews();
    } else {
      await this.library.garbageColleting(`news.`, 6e4, false);
    }
    if (this.config.videosEnabled) {
      await this.updateVideos();
    } else {
      await this.library.garbageColleting(`videos.`, 6e4, false);
    }
    this.update();
    this.log.debug(`Breaking News!`);
    await this.updateHomepageBreakingNews();
    this.log.info("Initialize stuff completed and new news are available. Old ones too. No more text for now on.");
  }
  update() {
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
  async updateHomepageBreakingNews() {
    try {
      const url = `${API_BASE}/homepage`;
      const response = await import_axios.default.get(url, {
        headers: { "User-Agent": "ioBroker", accept: "application/json" }
      });
      if (response.status === 200 && response.data) {
        const homepage = response.data;
        let breakingNews = [];
        if (homepage.news) {
          breakingNews = breakingNews.concat(homepage.news.filter((n) => n.breakingNews === true));
        }
        if (homepage.regional) {
          breakingNews = breakingNews.concat(homepage.regional.filter((n) => n.breakingNews === true));
        }
        await this.library.writedp(
          `breakingNewsHomepageCount`,
          breakingNews.length,
          definition.genericStateObjects.breakingNewsCount,
          void 0,
          void 0,
          void 0,
          true
        );
        await this.library.writeFromJson(
          `news.breakingNewsHomepage`,
          `news.breakingNewsHomepage`,
          definition.statesObjects,
          { news: breakingNews, newsCount: breakingNews.length },
          true,
          true
        );
        await this.writeNews({ news: breakingNews }, "breakingNewsHomepage", breakingNews.length);
        if (this.warnedNotReachable) {
          this.log.info("Tagesschau homepage API reachable again.");
          this.warnedNotReachable = false;
        }
      }
    } catch (e) {
      if (this.warnedNotReachable === false) {
        this.log.warn(`Could not reach Tagesschau homepage API: ${e instanceof Error ? e.message : String(e)}`);
        this.warnedNotReachable = true;
      }
    }
    this.homepageTimeout = this.setTimeout(async () => this.updateHomepageBreakingNews(), 5 * 6e4);
  }
  updateSelectedTags() {
    const selectedUserTags = this.config.selectedUserTags || [];
    for (let index = 0; index < selectedUserTags.length; index++) {
      let tempTags = [];
      if (selectedUserTags[index].startsWith("*") || selectedUserTags[index].endsWith("*")) {
        if (selectedUserTags[index].endsWith("*") && selectedUserTags[index].startsWith("*")) {
          tempTags = this.additionalConfig.allTags.filter(
            (tag) => tag.includes(selectedUserTags[index].slice(1, -1))
          );
        } else if (selectedUserTags[index].startsWith("*")) {
          tempTags = this.additionalConfig.allTags.filter(
            (tag) => tag.endsWith(selectedUserTags[index].slice(1))
          );
        } else if (selectedUserTags[index].endsWith("*")) {
          tempTags = this.additionalConfig.allTags.filter(
            (tag) => tag.startsWith(selectedUserTags[index].slice(0, -1))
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
      (tag, index) => this.config.selectedTags.indexOf(tag) === index
    );
    this.config.selectedTags = this.config.selectedTags.filter((tag) => !tag.startsWith("*") && !tag.endsWith("*"));
  }
  /**
   * update news from tagesschau..
   */
  async updateNews() {
    var _a;
    const bnews = [];
    await this.library.writedp(
      `news`,
      void 0,
      definition.statesObjects[`news`]._channel
    );
    try {
      for (const topic of this.topics) {
        const url = `${API_BASE}/news/?regions=${this.regions}&ressort=${topic}`;
        this.log.debug(`News URL for ${topic}: ${url}`);
        const response = await import_axios.default.get(url, { headers: { accept: "application/json" } });
        const start = (/* @__PURE__ */ new Date()).getTime();
        this.log.debug(`Response status for ${topic}: ${response.status}`);
        if (response.status === 200 && response.data) {
          this.isOnline = true;
          const data = response.data;
          this.log.debug(`Received ${data.news ? data.news.length : 0} news items for ${topic}`);
          if (data.regional) {
            data.regional.forEach((news) => {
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
              if (news.breakingNews && !bnews.some((n) => n.sophoraId === news.sophoraId)) {
                news.jsDate = new Date(news.date).getTime();
                bnews.push(news);
              }
            }
            this.updateSelectedTags();
            if (this.config.selectedTags && this.config.selectedTags.length !== 0) {
              data.news = data.news.filter(
                (news) => news.tags && news.tags.some((tag) => this.config.selectedTags.includes(tag.tag))
              );
            }
            this.receivedNews[topic] = data.news;
            const position = Number((_a = this.library.readdb(`news.${topic}.controls.firstNewsAt`)) == null ? void 0 : _a.val) || 0;
            const total = data.news.length;
            const view = (0, import_scroll.scrollTo)(data.news, position, this.config.maxEntries);
            data.news = view.items;
            await this.writeNews(data, topic, total);
            if (view.position !== position) {
              await this.confirm(
                `news.${topic}.controls.firstNewsAt`,
                view.position,
                definition.genericStateObjects.firstNewsAt
              );
            }
          }
        } else {
          this.receivedNews[topic] = [];
          await this.library.garbageColleting(`news.${topic}.`, 6e4, false);
          this.log.warn(`Response status: ${response.status} response statusText: ${response.statusText}`);
        }
        this.log.debug(`Time to write ${topic}: ${(/* @__PURE__ */ new Date()).getTime() - start}`);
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
        definition.genericStateObjects.breakingNewsCount
      );
      await this.writeNews({ news: bnews }, "breakingNews", void 0);
    } catch (e) {
      if (this.isOnline) {
        this.log.error(`Error: ${e}`);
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
  async writeNews(data, topic, totalNews) {
    if (!data.news) {
      return;
    }
    data.news = data.news.slice(0, this.config.maxEntries);
    data.newsCount = data.news.length;
    for (const news of data.news) {
      for (const key of definition.filterPartOfNews) {
        const k = key;
        delete news[k];
      }
      if (news.date) {
        news.jsDate = new Date(news.date).getTime();
      }
    }
    const start = Date.now();
    await this.library.writeFromJson(`news.${topic}`, `news.${topic}`, definition.statesObjects, data, true);
    await this.library.writedp(`news.lastUpdate`, (/* @__PURE__ */ new Date()).getTime(), definition.genericStateObjects.lastUpdate);
    if (totalNews !== void 0) {
      await this.library.writedp(
        `news.${topic}.totalNewsCount`,
        totalNews,
        definition.genericStateObjects.totalNewsCount
      );
    }
    await this.library.garbageColleting(`news.${topic}.news.`, Date.now() - start + 10, false);
    for (let i = data.news.length; i < this.config.maxEntries; i++) {
      await this.library.writedp(
        `news.${topic}.news.${String(i).padStart(2, "0")}`,
        void 0,
        definition.newsChannel.news._array,
        void 0,
        void 0,
        true
      );
    }
  }
  /**
   * update videos from tagesschau..
   */
  async updateVideos() {
    await this.library.writedp(`videos`, void 0, definition.statesObjects.videos._channel);
    const url = `${API_BASE}/channels`;
    this.log.debug(`Videos URL: ${url}`);
    try {
      const response = await import_axios.default.get(url, { headers: { accept: "application/json" } });
      if (response.status === 200 && response.data) {
        this.isOnline = true;
        const data = response.data;
        const titlesSort = [
          {
            pti: "tagesschau24_im_Livestream"
          },
          {
            pti: "tagesschau_in_100_Sekunden"
          },
          {
            pti: "tagesschau"
          },
          {
            pti: "tagesschau"
          },
          {
            pti: "tagesthemen"
          },
          {
            pti: "tagesschau_in_Einfacher_Sprache"
          },
          {
            pti: "tagesschau_mit_Gebaerdensprache"
          },
          {
            pti: "tagesschau_vor_20_Jahren"
          }
        ];
        const newChannel = [];
        for (let i = 0; i < titlesSort.length; i++) {
          const index = data.channels.findIndex((c) => {
            const element = titlesSort[i];
            return c && c.tracking && c.tracking[0] && c.tracking[0].pti === element.pti;
          });
          if (index === -1) {
            newChannel[i] = void 0;
          } else {
            newChannel[i] = data.channels[index];
            data.channels[index] = void 0;
          }
        }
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
          "videos.lastUpdate",
          (/* @__PURE__ */ new Date()).getTime(),
          definition.genericStateObjects.lastUpdate
        );
      }
    } catch (e) {
      if (this.isOnline) {
        this.log.error(`Error: ${e}`);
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
  async updateScrollIntervals(topic, val) {
    var _a;
    if (topic !== null && val !== void 0) {
      await this.library.writedp(
        `news.${topic}.controls.autoScrollEnabled`,
        val,
        definition.genericStateObjects.autoScrollEnabled,
        true,
        false,
        false,
        true
      );
    }
    for (const t of this.topics) {
      if (topic !== null && t !== topic) {
        continue;
      }
      if (this.scrollIntervals[t]) {
        this.clearInterval(this.scrollIntervals[t]);
        this.scrollIntervals[t] = void 0;
      }
      if (this.config.newsEnabled && ((_a = this.library.readdb(`news.${t}.controls.autoScrollEnabled`)) == null ? void 0 : _a.val)) {
        this.scrollIntervals[t] = this.setInterval(
          async () => {
            await this.onStateChange(`${this.namespace}.news.${t}.controls.scrollForward`, {
              val: true,
              ack: false,
              ts: (/* @__PURE__ */ new Date()).getTime(),
              lc: (/* @__PURE__ */ new Date()).getTime(),
              from: this.namespace
            });
          },
          (this.library.readdb(`news.${t}.controls.autoScrollInterval`) || { val: 30 }).val * 1e3
        );
      }
    }
  }
  /**
   * Is called when adapter receives a message
   *
   * @param obj The message object
   */
  onMessage(obj) {
    if (typeof obj === "object" && obj.message) {
      if (obj.command === "selectNewsTags") {
        const json = this.additionalConfig.allTags.map((tag) => {
          const r = { value: "", label: "" };
          r.value = tag;
          r.label = tag;
          return r;
        });
        json.sort((a, b) => a.label > b.label ? 1 : -1);
        this.sendTo(obj.from, obj.command, json, obj.callback);
        return;
      }
      if (obj.callback) {
        this.sendTo(obj.from, obj.command, "Message received", obj.callback);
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
  async confirm(id, val, obj) {
    await this.library.writedp(id, val, obj, true, false, false, true);
  }
  async onStateChange(id, state) {
    if (!state || state.ack) {
      return;
    }
    const parts = id.split(".");
    if (parts.length !== 6) {
      return;
    }
    const topic = parts[3];
    const ownId = parts.slice(2).join(".");
    const ownPath = parts.slice(2, -1).join(".");
    switch (parts[5]) {
      case "scrollStep": {
        await this.confirm(
          ownId,
          Math.max(0, Number(state.val) || 0),
          definition.genericStateObjects.scrollStep
        );
        break;
      }
      case "scrollForward":
      case "scrollBackward": {
        if (parts[5] === "scrollForward") {
          await this.confirm(ownId, false, definition.genericStateObjects.scrollForward);
          state.val = ((this.library.readdb(`${ownPath}.firstNewsAt`) || {}).val || 0) + ((this.library.readdb(`${ownPath}.scrollStep`) || {}).val || 0);
        } else {
          await this.confirm(ownId, false, definition.genericStateObjects.scrollBackward);
          state.val = ((this.library.readdb(`${ownPath}.firstNewsAt`) || {}).val || 0) - ((this.library.readdb(`${ownPath}.scrollStep`) || {}).val || 0);
        }
      }
      // eslint-disable-next-line no-fallthrough
      case "firstNewsAt": {
        if (typeof state.val !== "number") {
          if (typeof state.val === "string") {
            try {
              state.val = parseInt(state.val);
              if (isNaN(state.val)) {
                throw new Error("Invalid number");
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
          news = this.library.cloneGenericObject(news);
          const view = (0, import_scroll.scrollTo)(news, state.val, this.config.maxEntries);
          state.val = view.position;
          news = view.items;
          await this.writeNews({ news, newsCount: news.length }, topic, void 0);
          await this.confirm(
            `news.${topic}.controls.firstNewsAt`,
            state.val,
            definition.genericStateObjects.firstNewsAt
          );
        }
        break;
      }
      case "autoScrollInterval": {
        await this.confirm(
          ownId,
          Math.min(Math.max(2, Number(state.val) || 0), MAX_TIMER_SECONDS),
          definition.genericStateObjects.autoScrollInterval
        );
        await this.updateScrollIntervals(topic, void 0);
        break;
      }
      case "autoScrollEnabled": {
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
  onUnload(callback) {
    try {
      this.log.info(
        "Thanks for using this adapter. I hope you enjoyed it. I will stop now and clean up my stuff."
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
  module.exports = (options) => new Tagesschau(options);
} else {
  (() => new Tagesschau())();
}
module.exports = Tagesschau;
//# sourceMappingURL=main.js.map
