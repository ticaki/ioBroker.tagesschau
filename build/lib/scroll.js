"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var scroll_exports = {};
__export(scroll_exports, {
  scrollTo: () => scrollTo
});
module.exports = __toCommonJS(scroll_exports);
function scrollTo(list, position, max) {
  if (list.length === 0) {
    return { items: [], position: 0 };
  }
  const rounded = Math.round(position) % list.length;
  const first = rounded < 0 ? list.length + rounded : rounded;
  return { items: list.slice(first).concat(list.slice(0, first)).slice(0, max), position: first };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  scrollTo
});
//# sourceMappingURL=scroll.js.map
